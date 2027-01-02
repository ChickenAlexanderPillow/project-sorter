//! Downsampled, cached waveform matching for camera sync.
//! Each file is decoded once to 8 kHz mono. Correlation then runs on that
//! cached waveform, inside a timestamp window when both clips have start times.
//! A weak coarse peak returns immediately so a hopeless pair skips the fine match.
//! Periodic matches with a strong long overlap are scored up to the keep
//! threshold. Short, weakly correlated peaks are scored back below 5.

use super::{
    decode_mono, file_name, locate_finder, locate_tool, CliFinder, MatchWindow, OffsetFinder,
    OffsetMatch,
};
use rustfft::{num_complex::Complex, FftPlanner};
use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock},
    time::SystemTime,
};

pub(super) const MATCH_RATE: u32 = 8_000;
const CLOCK_SKEW_SECS: f64 = 45.0;
const EARLY_REJECT: f64 = 2.0;
const KEEP_SCORE: f64 = 5.0;
const STRONG_PEARSON: f64 = 0.85;
const KEEP_PEARSON: f64 = 0.30;
const SHORT_OVERLAP_SECS: f64 = 0.75;
const SHORT_MATCH_PEARSON: f64 = 0.65;
const MIN_BOOST_OVERLAP_SECS: f64 = 1.0;

#[derive(Clone, Debug, Eq, Hash, PartialEq)]
struct CacheKey {
    path: PathBuf,
    modified_ms: u128,
    len: u64,
}

struct CachedWaveform {
    samples: Arc<Vec<f32>>,
}

static WAVEFORMS: OnceLock<Mutex<HashMap<CacheKey, CachedWaveform>>> = OnceLock::new();
static DECODE_COUNT: OnceLock<Mutex<u64>> = OnceLock::new();

pub(super) struct CachedFinder {
    cli: Option<CliFinder>,
}

impl CachedFinder {
    pub(super) fn production() -> Self {
        Self {
            cli: locate_finder().ok().map(|program| CliFinder { program }),
        }
    }

    #[cfg(test)]
    pub(super) fn with_cli(program: PathBuf) -> Self {
        Self {
            cli: Some(CliFinder { program }),
        }
    }
}

impl OffsetFinder for CachedFinder {
    fn find_offset(&self, camera: &Path, recorder: &Path) -> Result<OffsetMatch, String> {
        self.find_offset_windowed(camera, recorder, MatchWindow::default())
    }

    fn find_offset_windowed(
        &self,
        camera: &Path,
        recorder: &Path,
        window: MatchWindow,
    ) -> Result<OffsetMatch, String> {
        match_cached(self.cli.as_ref(), camera, recorder, window)
    }
}

fn match_cached(
    cli: Option<&CliFinder>,
    left: &Path,
    right: &Path,
    window: MatchWindow,
) -> Result<OffsetMatch, String> {
    let left_wave = cached_waveform(left)?;
    let right_wave = cached_waveform(right)?;
    match_waveforms(cli, &left_wave.samples, &right_wave.samples, window, true)
}

fn match_waveforms(
    cli: Option<&CliFinder>,
    left: &[f32],
    right: &[f32],
    window: MatchWindow,
    confirm: bool,
) -> Result<OffsetMatch, String> {
    let slice = correlation_slice(left, right, window);
    let windowed = match_slice(cli, &slice, confirm)?;
    if slice.windowed && windowed.standard_score < KEEP_SCORE {
        let full = CorrelationSlice {
            left: left.to_vec(),
            right: right.to_vec(),
            time_shift: 0.0,
            windowed: false,
        };
        let recovered = match_slice(cli, &full, confirm)?;
        if recovered.standard_score > windowed.standard_score {
            return Ok(recovered);
        }
    }
    Ok(windowed)
}

fn match_slice(
    cli: Option<&CliFinder>,
    slice: &CorrelationSlice,
    confirm: bool,
) -> Result<OffsetMatch, String> {
    let coarse = correlate_samples(&slice.left, &slice.right)?;
    if coarse.standard_score < EARLY_REJECT {
        return Ok(OffsetMatch {
            time_offset: coarse.time_offset + slice.time_shift,
            standard_score: coarse.standard_score,
        });
    }
    if confirm {
        if let Some(cli) = cli {
            if let Ok(found) = confirm_with_cli(cli, &slice.left, &slice.right) {
                let refined = refine_cli_match(&slice.left, &slice.right, found, &coarse);
                return Ok(OffsetMatch {
                    time_offset: refined.time_offset + slice.time_shift,
                    standard_score: refined.standard_score,
                });
            }
        }
    }
    Ok(OffsetMatch {
        time_offset: coarse.time_offset + slice.time_shift,
        standard_score: coarse.standard_score,
    })
}

fn confirm_with_cli(cli: &CliFinder, left: &[f32], right: &[f32]) -> Result<OffsetMatch, String> {
    let dir = tempfile::tempdir().map_err(|error| error.to_string())?;
    let left_path = dir.path().join("left.wav");
    let right_path = dir.path().join("right.wav");
    write_wav(&left_path, left)?;
    write_wav(&right_path, right)?;
    cli.find_offset(&left_path, &right_path)
}

struct CorrelationSlice {
    left: Vec<f32>,
    right: Vec<f32>,
    time_shift: f64,
    windowed: bool,
}

fn correlation_slice(left: &[f32], right: &[f32], window: MatchWindow) -> CorrelationSlice {
    let full = CorrelationSlice {
        left: left.to_vec(),
        right: right.to_vec(),
        time_shift: 0.0,
        windowed: false,
    };
    let (Some(left_start), Some(right_start)) = (window.left_start_ns, window.right_start_ns)
    else {
        return full;
    };
    if window.left_duration_secs <= 0.0 || window.right_duration_secs <= 0.0 {
        return full;
    }
    let left_start_s = left_start as f64 / 1_000_000_000.0;
    let right_start_s = right_start as f64 / 1_000_000_000.0;
    let left_end = left_start_s + window.left_duration_secs;
    let right_end = right_start_s + window.right_duration_secs;
    let overlap_start = left_start_s.max(right_start_s);
    let overlap_end = left_end.min(right_end);
    let gap = if overlap_end > overlap_start {
        0.0
    } else {
        overlap_start - overlap_end
    };
    if gap > CLOCK_SKEW_SECS {
        return full;
    }
    let margin = CLOCK_SKEW_SECS;
    let wall_start = (overlap_start - margin).max(left_start_s.min(right_start_s));
    let wall_end = (overlap_end + margin).min(left_end.max(right_end));
    let left_from = (wall_start - left_start_s).clamp(0.0, window.left_duration_secs);
    let left_to = (wall_end - left_start_s).clamp(0.0, window.left_duration_secs);
    let right_from = (wall_start - right_start_s).clamp(0.0, window.right_duration_secs);
    let right_to = (wall_end - right_start_s).clamp(0.0, window.right_duration_secs);
    let left_slice = slice_seconds(left, left_from, left_to);
    let right_slice = slice_seconds(right, right_from, right_to);
    if left_slice.len() < MATCH_RATE as usize / 2 || right_slice.len() < MATCH_RATE as usize / 2 {
        return full;
    }
    let windowed = left_slice.len() != left.len() || right_slice.len() != right.len();
    CorrelationSlice {
        left: left_slice,
        right: right_slice,
        time_shift: right_from - left_from,
        windowed,
    }
}

fn slice_seconds(samples: &[f32], from_secs: f64, to_secs: f64) -> Vec<f32> {
    let start = ((from_secs * MATCH_RATE as f64).round() as usize).min(samples.len());
    let end = ((to_secs * MATCH_RATE as f64).round() as usize).min(samples.len());
    if end <= start {
        Vec::new()
    } else {
        samples[start..end].to_vec()
    }
}

fn cached_waveform(path: &Path) -> Result<CachedWaveform, String> {
    let key = cache_key(path)?;
    let cache = WAVEFORMS.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(guard) = cache.lock() {
        if let Some(found) = guard.get(&key) {
            return Ok(CachedWaveform {
                samples: Arc::clone(&found.samples),
            });
        }
    }
    let ffmpeg = locate_tool("ffmpeg")?;
    let samples = decode_mono(&ffmpeg, path, MATCH_RATE)?;
    if let Ok(mut count) = DECODE_COUNT.get_or_init(|| Mutex::new(0)).lock() {
        *count += 1;
    }
    let samples = Arc::new(samples);
    if let Ok(mut guard) = cache.lock() {
        guard.insert(
            key,
            CachedWaveform {
                samples: Arc::clone(&samples),
            },
        );
    }
    Ok(CachedWaveform { samples })
}

fn cached_waveform_if_present(path: &Path) -> Result<Option<CachedWaveform>, String> {
    let key = cache_key(path)?;
    let cache = WAVEFORMS.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(guard) = cache.lock() {
        if let Some(found) = guard.get(&key) {
            return Ok(Some(CachedWaveform {
                samples: Arc::clone(&found.samples),
            }));
        }
    }
    Ok(None)
}

pub(super) fn ensure_cached_waveform(path: &Path) -> Result<(), String> {
    cached_waveform(path).map(|_| ())
}

pub(super) fn waveform_cached(path: &Path) -> Result<bool, String> {
    Ok(cached_waveform_if_present(path)?.is_some())
}

/// Correlate two files from the 8 kHz cache only. Missing waveforms return
/// `Ok(None)` and never decode.
pub(super) fn match_cached_only(
    left: &Path,
    right: &Path,
    window: MatchWindow,
) -> Result<Option<OffsetMatch>, String> {
    let Some(left_wave) = cached_waveform_if_present(left)? else {
        return Ok(None);
    };
    let Some(right_wave) = cached_waveform_if_present(right)? else {
        return Ok(None);
    };
    let found = match_waveforms(None, &left_wave.samples, &right_wave.samples, window, false)?;
    Ok(Some(found))
}

fn cache_key(path: &Path) -> Result<CacheKey, String> {
    let meta = fs::metadata(path)
        .map_err(|error| format!("Could not read {}: {error}", file_name(path)))?;
    let modified_ms = meta
        .modified()
        .ok()
        .and_then(|time| time.duration_since(SystemTime::UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    Ok(CacheKey {
        path: path.to_path_buf(),
        modified_ms,
        len: meta.len(),
    })
}

fn correlate_samples(left: &[f32], right: &[f32]) -> Result<OffsetMatch, String> {
    let min_overlap = MATCH_RATE as usize / 4;
    if left.len() < min_overlap || right.len() < min_overlap {
        return Err("Camera sync could not finish.".into());
    }
    let left_norm = standardize(left);
    let right_norm = standardize(right);
    let curve = cross_correlate(&left_norm, &right_norm);
    let min_lag = min_overlap as isize - left_norm.len() as isize;
    let max_lag = right_norm.len() as isize - min_overlap as isize;
    let mut best_lag = 0isize;
    let mut best = f32::NEG_INFINITY;
    let mut values = Vec::new();
    for lag in min_lag..=max_lag {
        let overlap = overlap_frames(lag, left_norm.len(), right_norm.len());
        if overlap < min_overlap {
            continue;
        }
        let value = curve_at(&curve, lag, left_norm.len(), right_norm.len());
        values.push(value);
        if value > best {
            best = value;
            best_lag = lag;
        }
    }
    if values.len() < 3 {
        return Err("Camera sync could not finish.".into());
    }
    let mean = values.iter().sum::<f32>() / values.len() as f32;
    let variance = values
        .iter()
        .map(|value| {
            let delta = *value - mean;
            delta * delta
        })
        .sum::<f32>()
        / values.len() as f32;
    let std = variance.sqrt();
    let mut standard_score = if std < 1.0e-6 {
        0.0
    } else {
        ((best - mean) / std) as f64
    };
    let quality = overlap_quality(left, right, best_lag);
    standard_score = adjust_match_score(standard_score, quality);
    Ok(OffsetMatch {
        time_offset: best_lag as f64 / MATCH_RATE as f64,
        standard_score,
    })
}

#[derive(Clone, Copy, Debug)]
struct OverlapQuality {
    pearson: f64,
    overlap_secs: f64,
}

fn overlap_quality(left: &[f32], right: &[f32], lag: isize) -> OverlapQuality {
    let overlap = overlap_frames(lag, left.len(), right.len());
    if overlap == 0 {
        return OverlapQuality {
            pearson: 0.0,
            overlap_secs: 0.0,
        };
    }
    let (left_slice, right_slice) = if lag >= 0 {
        let start = lag as usize;
        (
            &left[..overlap.min(left.len())],
            &right[start..start.saturating_add(overlap).min(right.len())],
        )
    } else {
        let start = (-lag) as usize;
        (
            &left[start..start.saturating_add(overlap).min(left.len())],
            &right[..overlap.min(right.len())],
        )
    };
    OverlapQuality {
        pearson: pearson(left_slice, right_slice),
        overlap_secs: overlap as f64 / MATCH_RATE as f64,
    }
}

fn pearson(left: &[f32], right: &[f32]) -> f64 {
    let n = left.len().min(right.len());
    if n < 2 {
        return 0.0;
    }
    let mut left_sum = 0.0;
    let mut right_sum = 0.0;
    for index in 0..n {
        left_sum += left[index] as f64;
        right_sum += right[index] as f64;
    }
    let left_mean = left_sum / n as f64;
    let right_mean = right_sum / n as f64;
    let mut cov = 0.0;
    let mut left_var = 0.0;
    let mut right_var = 0.0;
    for index in 0..n {
        let left_delta = left[index] as f64 - left_mean;
        let right_delta = right[index] as f64 - right_mean;
        cov += left_delta * right_delta;
        left_var += left_delta * left_delta;
        right_var += right_delta * right_delta;
    }
    let denom = (left_var * right_var).sqrt();
    if denom < 1.0e-12 {
        0.0
    } else {
        (cov / denom).clamp(-1.0, 1.0)
    }
}

fn adjust_match_score(standard_score: f64, quality: OverlapQuality) -> f64 {
    let mut score = standard_score;
    if quality.overlap_secs >= MIN_BOOST_OVERLAP_SECS && quality.pearson >= STRONG_PEARSON {
        // Periodic audio repeats the same peak, which inflates the curve spread
        // and pushes a true match under the keep threshold. A long, tightly
        // correlated overlap is still a genuine match.
        score = score.max(KEEP_SCORE + 15.0 * quality.pearson);
    }
    if quality.overlap_secs < SHORT_OVERLAP_SECS && quality.pearson < SHORT_MATCH_PEARSON {
        // Short unrelated tails can luck into a peak just over 5. Those windows
        // do not carry enough shared waveform to keep.
        score = score.min(KEEP_SCORE - 0.01);
    }
    if quality.pearson < KEEP_PEARSON {
        // A z-score just over 5 is not enough when the overlapping waveforms
        // barely agree. Different microphones can still land near 0.57.
        score = score.min(KEEP_SCORE - 0.01);
    }
    score
}

fn refine_cli_match(
    left: &[f32],
    right: &[f32],
    found: OffsetMatch,
    coarse: &OffsetMatch,
) -> OffsetMatch {
    let lag = (found.time_offset * MATCH_RATE as f64).round() as isize;
    let quality = overlap_quality(left, right, lag);
    let mut score = found.standard_score;
    if quality.overlap_secs >= 0.25 {
        score = adjust_match_score(found.standard_score, quality);
    }
    if score < KEEP_SCORE
        && coarse.standard_score >= KEEP_SCORE
        && (found.time_offset - coarse.time_offset).abs() <= 0.05
    {
        score = coarse.standard_score;
    }
    OffsetMatch {
        time_offset: found.time_offset,
        standard_score: score,
    }
}

fn standardize(values: &[f32]) -> Vec<f32> {
    if values.is_empty() {
        return Vec::new();
    }
    let mean = values.iter().sum::<f32>() / values.len() as f32;
    let variance = values
        .iter()
        .map(|value| {
            let delta = *value - mean;
            delta * delta
        })
        .sum::<f32>()
        / values.len() as f32;
    let std = variance.sqrt().max(1.0e-6);
    values.iter().map(|value| (*value - mean) / std).collect()
}

fn cross_correlate(left: &[f32], right: &[f32]) -> Vec<f32> {
    let n = (left.len() + right.len()).next_power_of_two();
    let mut planner = FftPlanner::<f32>::new();
    let fft = planner.plan_fft_forward(n);
    let ifft = planner.plan_fft_inverse(n);
    let mut left_fft = vec![Complex::new(0.0, 0.0); n];
    let mut right_fft = vec![Complex::new(0.0, 0.0); n];
    for (index, value) in left.iter().enumerate() {
        left_fft[index].re = *value;
    }
    for (index, value) in right.iter().enumerate() {
        right_fft[index].re = *value;
    }
    fft.process(&mut left_fft);
    fft.process(&mut right_fft);
    for index in 0..n {
        let product = left_fft[index].conj() * right_fft[index];
        left_fft[index] = product;
    }
    ifft.process(&mut left_fft);
    left_fft
        .into_iter()
        .map(|value| value.re / n as f32)
        .collect()
}

fn overlap_frames(lag: isize, left_len: usize, right_len: usize) -> usize {
    if lag >= 0 {
        left_len.min(right_len.saturating_sub(lag as usize))
    } else {
        right_len.min(left_len.saturating_sub((-lag) as usize))
    }
}

fn curve_at(curve: &[f32], lag: isize, left_len: usize, right_len: usize) -> f32 {
    let index = if lag >= 0 {
        lag as usize
    } else {
        curve.len().saturating_sub((-lag) as usize)
    };
    let overlap = overlap_frames(lag, left_len, right_len);
    if overlap == 0 || index >= curve.len() {
        0.0
    } else {
        curve[index] / overlap as f32
    }
}

fn write_wav(path: &Path, samples: &[f32]) -> Result<(), String> {
    let mut file = fs::File::create(path).map_err(|error| error.to_string())?;
    let data_len = (samples.len() * 2) as u32;
    let riff_len = 36 + data_len;
    file.write_all(b"RIFF").map_err(|error| error.to_string())?;
    file.write_all(&riff_len.to_le_bytes())
        .map_err(|error| error.to_string())?;
    file.write_all(b"WAVEfmt ")
        .map_err(|error| error.to_string())?;
    file.write_all(&16u32.to_le_bytes())
        .map_err(|error| error.to_string())?;
    file.write_all(&1u16.to_le_bytes())
        .map_err(|error| error.to_string())?;
    file.write_all(&1u16.to_le_bytes())
        .map_err(|error| error.to_string())?;
    file.write_all(&MATCH_RATE.to_le_bytes())
        .map_err(|error| error.to_string())?;
    file.write_all(&(MATCH_RATE * 2).to_le_bytes())
        .map_err(|error| error.to_string())?;
    file.write_all(&2u16.to_le_bytes())
        .map_err(|error| error.to_string())?;
    file.write_all(&16u16.to_le_bytes())
        .map_err(|error| error.to_string())?;
    file.write_all(b"data").map_err(|error| error.to_string())?;
    file.write_all(&data_len.to_le_bytes())
        .map_err(|error| error.to_string())?;
    for sample in samples {
        let clipped = sample.clamp(-1.0, 1.0);
        let value = (clipped * 32767.0) as i16;
        file.write_all(&value.to_le_bytes())
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
pub(super) static CACHE_TEST: Mutex<()> = Mutex::new(());

#[cfg(test)]
pub(super) fn decode_count() -> u64 {
    DECODE_COUNT
        .get_or_init(|| Mutex::new(0))
        .lock()
        .map(|count| *count)
        .unwrap_or(0)
}

#[cfg(test)]
pub(super) fn clear_waveform_cache() {
    if let Some(cache) = WAVEFORMS.get() {
        if let Ok(mut guard) = cache.lock() {
            guard.clear();
        }
    }
    if let Some(count) = DECODE_COUNT.get() {
        if let Ok(mut guard) = count.lock() {
            *guard = 0;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    fn write_noise(path: &Path, duration: &str) {
        let ffmpeg = locate_tool("ffmpeg").expect("ffmpeg");
        let status = Command::new(ffmpeg)
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                &format!("anoisesrc=color=pink:duration={duration}:sample_rate=16000"),
                "-ac",
                "1",
            ])
            .arg(path)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
    }

    fn write_delayed(source: &Path, dest: &Path, delay_ms: u32) {
        let ffmpeg = locate_tool("ffmpeg").expect("ffmpeg");
        let status = Command::new(ffmpeg)
            .args(["-y", "-i"])
            .arg(source)
            .args(["-af", &format!("adelay={delay_ms},apad=pad_dur=1")])
            .arg(dest)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
    }

    #[test]
    fn periodic_audio_keeps_the_true_offset_instead_of_a_wrap_peak() {
        let mut left = vec![0.0f32; 8_000 * 3];
        for (index, sample) in left.iter_mut().enumerate() {
            let t = index as f32 / 8_000.0;
            *sample = (t * 440.0 * 2.0 * std::f32::consts::PI).sin()
                * (0.5 + 0.5 * (t * 3.0 * 2.0 * std::f32::consts::PI).sin());
        }
        let delay = 8_000 + 8_000 / 2;
        let mut right = vec![0.0f32; delay];
        right.extend_from_slice(&left);
        right.extend(std::iter::repeat(0.0).take(8_000));
        let found = correlate_samples(&left, &right).unwrap();
        assert!(
            (found.time_offset - 1.5).abs() < 0.05,
            "periodic offset {}",
            found.time_offset
        );
        assert!(
            found.standard_score > 5.0,
            "periodic score {}",
            found.standard_score
        );
    }

    #[test]
    fn cached_match_recovers_a_known_offset_from_downsampled_audio() {
        if locate_tool("ffmpeg").is_err() {
            return;
        }
        let _guard = super::CACHE_TEST
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        clear_waveform_cache();
        let temp = tempfile::tempdir().unwrap();
        let left = temp.path().join("left.wav");
        let right = temp.path().join("right.wav");
        write_noise(&left, "3");
        write_delayed(&left, &right, 1500);
        let finder = CachedFinder { cli: None };
        let found = finder.find_offset(&left, &right).unwrap();
        assert!(
            (found.time_offset - 1.5).abs() < 0.05,
            "offset {}",
            found.time_offset
        );
        assert!(found.standard_score > 5.0, "score {}", found.standard_score);
        let first = decode_count();
        let again = finder.find_offset(&left, &right).unwrap();
        assert!((again.time_offset - found.time_offset).abs() < 1.0e-9);
        assert_eq!(decode_count(), first);
    }

    fn write_seeded_noise(path: &Path, seed: u32, duration: &str) {
        let ffmpeg = locate_tool("ffmpeg").expect("ffmpeg");
        let status = Command::new(ffmpeg)
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                &format!("anoisesrc=color=pink:duration={duration}:sample_rate=16000:seed={seed}"),
                "-ac",
                "1",
            ])
            .arg(path)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
    }

    #[test]
    fn unrelated_audio_exits_before_a_confident_match() {
        if locate_tool("ffmpeg").is_err() {
            return;
        }
        let _guard = super::CACHE_TEST
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        clear_waveform_cache();
        let temp = tempfile::tempdir().unwrap();
        let left = temp.path().join("left.wav");
        let right = temp.path().join("right.wav");
        write_noise(&left, "3");
        write_noise(&right, "3");
        let found = CachedFinder { cli: None }
            .find_offset(&left, &right)
            .unwrap();
        assert!(
            found.standard_score < 5.0,
            "unrelated score {}",
            found.standard_score
        );
    }

    #[test]
    fn timestamp_window_keeps_the_known_offset() {
        if locate_tool("ffmpeg").is_err() {
            return;
        }
        let _guard = super::CACHE_TEST
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        clear_waveform_cache();
        let temp = tempfile::tempdir().unwrap();
        let left = temp.path().join("left.wav");
        let right = temp.path().join("right.wav");
        write_noise(&left, "4");
        write_delayed(&left, &right, 800);
        let found = CachedFinder { cli: None }
            .find_offset_windowed(
                &left,
                &right,
                MatchWindow {
                    left_start_ns: Some(0),
                    right_start_ns: Some(800_000_000),
                    left_duration_secs: 4.0,
                    right_duration_secs: 5.0,
                },
            )
            .unwrap();
        assert!(
            (found.time_offset - 0.8).abs() < 0.05,
            "windowed offset {}",
            found.time_offset
        );
        assert!(found.standard_score > 5.0, "score {}", found.standard_score);
    }

    #[test]
    fn cache_only_match_does_not_decode_again() {
        if locate_tool("ffmpeg").is_err() {
            return;
        }
        let _guard = super::CACHE_TEST
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        clear_waveform_cache();
        let temp = tempfile::tempdir().unwrap();
        let left = temp.path().join("left.wav");
        let right = temp.path().join("right.wav");
        write_noise(&left, "3");
        write_delayed(&left, &right, 1500);
        assert!(match_cached_only(&left, &right, MatchWindow::default())
            .unwrap()
            .is_none());
        ensure_cached_waveform(&left).unwrap();
        ensure_cached_waveform(&right).unwrap();
        let first = decode_count();
        let found = match_cached_only(&left, &right, MatchWindow::default())
            .unwrap()
            .expect("cached pair");
        assert!(
            (found.time_offset - 1.5).abs() < 0.05,
            "cached offset {}",
            found.time_offset
        );
        assert!(
            found.standard_score > 5.0,
            "cached score {}",
            found.standard_score
        );
        assert_eq!(decode_count(), first);
        assert!(waveform_cached(&left).unwrap());
    }

    fn periodic_samples(duration_secs: f32) -> Vec<f32> {
        let count = (MATCH_RATE as f32 * duration_secs) as usize;
        (0..count)
            .map(|index| {
                let t = index as f32 / MATCH_RATE as f32;
                (t * 440.0 * 2.0 * std::f32::consts::PI).sin()
                    * (0.5 + 0.5 * (t * 3.0 * 2.0 * std::f32::consts::PI).sin())
            })
            .collect()
    }

    fn write_spy_cli(dir: &Path, marker: &Path) -> PathBuf {
        let script = dir.join("spy-finder");
        let body = format!(
            "#!/usr/bin/env python3\nmarker = {:?}\nwith open(marker, 'a', encoding='utf-8') as handle:\n    handle.write('invoked\\n')\nprint('{{\"time_offset\": 9.9, \"standard_score\": 99.0}}')\n",
            marker.display().to_string()
        );
        fs::write(&script, body).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut permissions = fs::metadata(&script).unwrap().permissions();
            permissions.set_mode(0o755);
            fs::set_permissions(&script, permissions).unwrap();
        }
        script
    }

    #[test]
    fn periodic_wav_files_keep_the_true_offset_instead_of_a_wrap_peak() {
        if locate_tool("ffmpeg").is_err() {
            return;
        }
        let _guard = super::CACHE_TEST
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        clear_waveform_cache();
        let temp = tempfile::tempdir().unwrap();
        let left_samples = periodic_samples(3.0);
        let delay = MATCH_RATE as usize + MATCH_RATE as usize / 2;
        let mut right_samples = vec![0.0f32; delay];
        right_samples.extend_from_slice(&left_samples);
        right_samples.extend(std::iter::repeat(0.0).take(MATCH_RATE as usize));
        let left = temp.path().join("left.wav");
        let right = temp.path().join("right.wav");
        write_wav(&left, &left_samples).unwrap();
        write_wav(&right, &right_samples).unwrap();
        let found = CachedFinder { cli: None }
            .find_offset(&left, &right)
            .unwrap();
        assert!(
            (found.time_offset - 1.5).abs() < 0.05,
            "periodic file offset {}",
            found.time_offset
        );
        assert!(
            found.time_offset.abs() > 0.4,
            "wrap-around peak was kept at {}",
            found.time_offset
        );
        assert!(
            found.standard_score > 5.0,
            "periodic file score {}",
            found.standard_score
        );
    }

    #[test]
    fn short_unrelated_noise_is_rejected_even_when_the_peak_would_pass() {
        if locate_tool("ffmpeg").is_err() {
            return;
        }
        let _guard = super::CACHE_TEST
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        clear_waveform_cache();
        let temp = tempfile::tempdir().unwrap();
        let left = temp.path().join("left.wav");
        let right = temp.path().join("right.wav");
        write_seeded_noise(&left, 11, "3");
        write_seeded_noise(&right, 28, "3");
        let found = CachedFinder { cli: None }
            .find_offset(&left, &right)
            .unwrap();
        assert!(
            found.standard_score < 5.0,
            "short unrelated score {}",
            found.standard_score
        );
    }

    #[test]
    fn short_genuine_overlap_is_kept() {
        if locate_tool("ffmpeg").is_err() {
            return;
        }
        let _guard = super::CACHE_TEST
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        clear_waveform_cache();
        let temp = tempfile::tempdir().unwrap();
        let source = temp.path().join("source.wav");
        write_seeded_noise(&source, 11, "3");
        ensure_cached_waveform(&source).unwrap();
        let left = cached_waveform(&source).unwrap();
        let delay = (MATCH_RATE as f64 * 2.6).round() as usize;
        let mut right_samples = left.samples[delay..].to_vec();
        right_samples.extend(std::iter::repeat(0.0).take(delay));
        let right = temp.path().join("right.wav");
        write_wav(&right, &right_samples).unwrap();
        let found = CachedFinder { cli: None }
            .find_offset(&source, &right)
            .unwrap();
        assert!(
            (found.time_offset + 2.6).abs() < 0.05,
            "short overlap offset {}",
            found.time_offset
        );
        assert!(
            found.standard_score > 5.0,
            "short genuine score {}",
            found.standard_score
        );
    }

    #[test]
    fn weak_peak_returns_before_cli_confirmation() {
        if locate_tool("ffmpeg").is_err() {
            return;
        }
        let _guard = super::CACHE_TEST
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        clear_waveform_cache();
        let temp = tempfile::tempdir().unwrap();
        let left = temp.path().join("left.wav");
        let related = temp.path().join("related.wav");
        let unrelated = temp.path().join("unrelated.wav");
        write_noise(&left, "3");
        write_delayed(&left, &related, 400);
        let ffmpeg = locate_tool("ffmpeg").unwrap();
        let status = Command::new(ffmpeg)
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                "anullsrc=r=16000:cl=mono:d=3",
                "-ac",
                "1",
            ])
            .arg(&unrelated)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
        let related_marker = temp.path().join("related-cli");
        let related_found = CachedFinder::with_cli(write_spy_cli(temp.path(), &related_marker))
            .find_offset(&left, &related)
            .unwrap();
        assert!(
            related_marker.is_file(),
            "confident match should still confirm with the helper"
        );
        assert!(
            (related_found.time_offset - 9.9).abs() < 1.0e-9,
            "helper confirmation offset {}",
            related_found.time_offset
        );

        let weak_marker = temp.path().join("weak-cli");
        let spy = temp.path().join("spy-weak");
        fs::create_dir_all(&spy).unwrap();
        let weak = CachedFinder::with_cli(write_spy_cli(&spy, &weak_marker))
            .find_offset(&left, &unrelated)
            .unwrap();
        assert!(
            weak.standard_score < EARLY_REJECT,
            "unrelated score {} should be below the early-exit threshold",
            weak.standard_score
        );
        assert!(
            !weak_marker.is_file(),
            "weak peak should skip helper confirmation"
        );
        assert!(
            (weak.time_offset - 9.9).abs() > 1.0,
            "weak peak used the helper offset {}",
            weak.time_offset
        );
    }

    #[test]
    fn timestamped_and_untimestamped_files_recover_the_same_offset() {
        if locate_tool("ffmpeg").is_err() {
            return;
        }
        let _guard = super::CACHE_TEST
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        clear_waveform_cache();
        let temp = tempfile::tempdir().unwrap();
        let left = temp.path().join("left.wav");
        let right = temp.path().join("right.wav");
        write_noise(&left, "4");
        write_delayed(&left, &right, 800);
        let finder = CachedFinder { cli: None };
        let plain = finder.find_offset(&left, &right).unwrap();
        let windowed = finder
            .find_offset_windowed(
                &left,
                &right,
                MatchWindow {
                    left_start_ns: Some(0),
                    right_start_ns: Some(800_000_000),
                    left_duration_secs: 4.0,
                    right_duration_secs: 5.0,
                },
            )
            .unwrap();
        assert!(
            (plain.time_offset - 0.8).abs() < 0.05,
            "untimestamped offset {}",
            plain.time_offset
        );
        assert!(
            (windowed.time_offset - 0.8).abs() < 0.05,
            "timestamped offset {}",
            windowed.time_offset
        );
        assert!(
            plain.standard_score > 5.0,
            "untimestamped score {}",
            plain.standard_score
        );
        assert!(
            windowed.standard_score > 5.0,
            "timestamped score {}",
            windowed.standard_score
        );
    }

    #[test]
    fn low_pearson_peak_is_not_kept() {
        if locate_tool("ffmpeg").is_err() {
            return;
        }
        let _guard = super::CACHE_TEST
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        clear_waveform_cache();
        let temp = tempfile::tempdir().unwrap();
        let left = temp.path().join("left.wav");
        let right = temp.path().join("right.wav");
        write_seeded_noise(&left, 11, "6");
        write_seeded_noise(&right, 28, "6");
        let found = CachedFinder { cli: None }
            .find_offset(&left, &right)
            .unwrap();
        assert!(
            found.standard_score < 5.0,
            "low Pearson score {}",
            found.standard_score
        );
    }

    #[test]
    fn bad_timestamp_window_falls_back_to_the_real_overlap() {
        if locate_tool("ffmpeg").is_err() {
            return;
        }
        let _guard = super::CACHE_TEST
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        clear_waveform_cache();
        let temp = tempfile::tempdir().unwrap();
        let source = temp.path().join("source.wav");
        let prefix = temp.path().join("prefix.wav");
        write_seeded_noise(&source, 11, "8");
        write_seeded_noise(&prefix, 28, "14");
        ensure_cached_waveform(&source).unwrap();
        ensure_cached_waveform(&prefix).unwrap();
        let source_wave = cached_waveform(&source).unwrap();
        let prefix_wave = cached_waveform(&prefix).unwrap();
        let mut left_samples = prefix_wave.samples.to_vec();
        left_samples.extend_from_slice(&source_wave.samples);
        let left = temp.path().join("left.wav");
        let right = temp.path().join("right.wav");
        write_wav(&left, &left_samples).unwrap();
        write_wav(&right, &source_wave.samples).unwrap();
        let found = CachedFinder { cli: None }
            .find_offset_windowed(
                &left,
                &right,
                MatchWindow {
                    left_start_ns: Some(42_000_000_000),
                    right_start_ns: Some(0),
                    left_duration_secs: 22.0,
                    right_duration_secs: 8.0,
                },
            )
            .unwrap();
        assert!(
            (found.time_offset + 14.0).abs() < 0.05,
            "recovered offset {}",
            found.time_offset
        );
        assert!(
            found.standard_score > 5.0,
            "recovered score {}",
            found.standard_score
        );
    }
}
