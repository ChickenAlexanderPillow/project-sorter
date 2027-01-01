#!/usr/bin/env python3
"""Denoise one WAV with the bundled Resemble denoiser ONNX graph."""
from __future__ import annotations

import argparse
import os
import sys
import wave
from pathlib import Path

HERE = Path(__file__).resolve().parent
for extra in (HERE, HERE / "site-packages"):
    if extra.is_dir() and str(extra) not in sys.path:
        sys.path.insert(0, str(extra))

import numpy as np

SR = 44100
HOP = 420
N_FFT = 4 * HOP


def hann(n: int) -> np.ndarray:
    return (0.5 - 0.5 * np.cos(2.0 * np.pi * np.arange(n) / n)).astype(np.float32)


def stft(x: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    window = hann(N_FFT)
    pad = N_FFT // 2
    xp = np.pad(x.astype(np.float32), (pad, pad), mode="reflect")
    n_frames = 1 + (len(xp) - N_FFT) // HOP
    frames = np.lib.stride_tricks.as_strided(
        xp,
        shape=(n_frames, N_FFT),
        strides=(xp.strides[0] * HOP, xp.strides[0]),
        writeable=False,
    )
    spec = np.fft.rfft(frames * window, n=N_FFT, axis=1).T
    spec = spec[..., :-1]
    mag = np.abs(spec).astype(np.float32)
    phi = np.angle(spec)
    return mag, np.cos(phi).astype(np.float32), np.sin(phi).astype(np.float32)


def istft(mag: np.ndarray, cos: np.ndarray, sin: np.ndarray, length: int) -> np.ndarray:
    window = hann(N_FFT)
    spec = (mag * cos + 1j * mag * sin).astype(np.complex64)
    spec = np.pad(spec, ((0, 0), (0, 1)), mode="edge")
    frames = np.fft.irfft(spec.T, n=N_FFT, axis=1).real.astype(np.float32)
    frames *= window
    n_frames = frames.shape[0]
    out_len = N_FFT + HOP * (n_frames - 1)
    out = np.zeros(out_len, dtype=np.float32)
    win_sum = np.zeros(out_len, dtype=np.float32)
    for i in range(n_frames):
        start = i * HOP
        out[start : start + N_FFT] += frames[i]
        win_sum[start : start + N_FFT] += window * window
    nz = win_sum > 1e-8
    out[nz] /= win_sum[nz]
    pad = N_FFT // 2
    trimmed = out[pad : pad + length]
    if trimmed.shape[0] < length:
        trimmed = np.pad(trimmed, (0, length - trimmed.shape[0]))
    return trimmed


def providers() -> list:
    forced = os.environ.get("PEPPER_DENOISE_DEVICE", "").strip().lower()
    try:
        import onnxruntime as ort

        available = set(ort.get_available_providers())
    except Exception:
        available = {"CPUExecutionProvider"}
    order: list = []
    if forced in {"", "auto", "cuda"} and "CUDAExecutionProvider" in available:
        order.append("CUDAExecutionProvider")
    if forced in {"", "auto", "metal", "coreml", "mps"} and "CoreMLExecutionProvider" in available:
        order.append("CoreMLExecutionProvider")
    if forced == "cpu":
        return ["CPUExecutionProvider"]
    order.append("CPUExecutionProvider")
    seen = set()
    chosen = []
    for item in order:
        if item not in seen:
            chosen.append(item)
            seen.add(item)
    return chosen


def load_session(model: Path):
    import onnxruntime as ort

    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 4
    last_error = None
    for provider in providers():
        session_providers = (
            ["CPUExecutionProvider"]
            if provider == "CPUExecutionProvider"
            else [provider, "CPUExecutionProvider"]
        )
        try:
            return ort.InferenceSession(str(model), opts, providers=session_providers)
        except Exception as error:
            last_error = error
    raise RuntimeError(f"ONNX Runtime could not load the denoiser: {last_error}")


def resample_linear(wav: np.ndarray, src_sr: int, dst_sr: int) -> np.ndarray:
    if src_sr == dst_sr:
        return wav.astype(np.float32)
    duration = wav.shape[0] / float(src_sr)
    n = max(1, int(round(duration * dst_sr)))
    t_src = np.linspace(0.0, duration, wav.shape[0], endpoint=False)
    t_dst = np.linspace(0.0, duration, n, endpoint=False)
    return np.interp(t_dst, t_src, wav.astype(np.float32)).astype(np.float32)


def read_wav(path: Path) -> tuple[np.ndarray, int]:
    with wave.open(str(path), "rb") as handle:
        channels = handle.getnchannels()
        width = handle.getsampwidth()
        sr = handle.getframerate()
        frames = handle.readframes(handle.getnframes())
    if width == 2:
        data = np.frombuffer(frames, dtype="<i2").astype(np.float32) / 32768.0
    elif width == 4:
        data = np.frombuffer(frames, dtype="<i4").astype(np.float32) / 2147483648.0
    else:
        raise RuntimeError(f"Unsupported WAV sample width {width}")
    if channels > 1:
        data = data.reshape(-1, channels).mean(axis=1)
    return data, sr


def write_wav(path: Path, wav: np.ndarray, sr: int) -> None:
    clipped = np.clip(wav, -1.0, 1.0)
    pcm = (clipped * 32767.0).astype("<i2")
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(sr)
        handle.writeframes(pcm.tobytes())


def denoise_chunk(session, wav: np.ndarray) -> np.ndarray:
    peak = max(float(np.max(np.abs(wav))), 1e-7)
    padded = np.pad(wav / peak, (0, 441))
    mag, cos, sin = stft(padded)
    time = mag.shape[-1]
    pad = (16 - time % 16) % 16
    if pad:
        mag = np.pad(mag, ((0, 0), (0, pad)))
        cos = np.pad(cos, ((0, 0), (0, pad)))
        sin = np.pad(sin, ((0, 0), (0, pad)))
    inputs = {
        "mag": mag[None, ...],
        "cos": cos[None, ...],
        "sin": sin[None, ...],
    }
    sep_mag, sep_cos, sep_sin = session.run(None, inputs)
    sep_mag = sep_mag[0, :, :time]
    sep_cos = sep_cos[0, :, :time]
    sep_sin = sep_sin[0, :, :time]
    out = istft(sep_mag, sep_cos, sep_sin, padded.shape[0])
    out = np.nan_to_num(out, nan=0.0)
    return out[: wav.shape[0]] * peak


def denoise_wav(session, wav: np.ndarray, sr: int) -> tuple[np.ndarray, int]:
    wav = resample_linear(wav, sr, SR)
    chunk = 30 * SR
    hop = 29 * SR
    if wav.shape[0] <= chunk:
        return denoise_chunk(session, wav), SR
    out = np.zeros(wav.shape[0], dtype=np.float32)
    weight = np.zeros(wav.shape[0], dtype=np.float32)
    overlap = chunk - hop
    start = 0
    while start < wav.shape[0]:
        piece = wav[start : start + chunk]
        cleaned = denoise_chunk(session, piece)
        window = np.ones(cleaned.shape[0], dtype=np.float32)
        if start > 0:
            fade = min(overlap, cleaned.shape[0])
            window[:fade] = np.linspace(0.0, 1.0, fade, dtype=np.float32)
        if start + chunk < wav.shape[0] and cleaned.shape[0] > hop:
            fade = cleaned.shape[0] - hop
            window[hop:] = np.linspace(1.0, 0.0, fade, dtype=np.float32)
        out[start : start + cleaned.shape[0]] += cleaned * window
        weight[start : start + cleaned.shape[0]] += window
        if start + chunk >= wav.shape[0]:
            break
        start += hop
    nz = weight > 1e-8
    out[nz] /= weight[nz]
    return out, SR


def default_model() -> Path:
    env = os.environ.get("PEPPER_DENOISER_MODEL")
    if env:
        return Path(env)
    here = Path(__file__).resolve().parent
    for candidate in (here / "denoiser.onnx", here / "models" / "denoiser.onnx"):
        if candidate.is_file():
            return candidate
    raise RuntimeError("Bundled denoiser.onnx is missing. Repair audio in Settings.")


def denoise_file(src: Path, dst: Path, model: Path | None = None) -> None:
    session = load_session(model or default_model())
    wav, sr = read_wav(src)
    cleaned, out_sr = denoise_wav(session, wav, sr)
    write_wav(dst, cleaned, out_sr)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("input")
    parser.add_argument("output")
    parser.add_argument("--model")
    args = parser.parse_args()
    denoise_file(Path(args.input), Path(args.output), Path(args.model) if args.model else None)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:
        sys.stderr.write(str(error) + "\n")
        raise
