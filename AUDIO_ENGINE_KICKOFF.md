# Standalone audio engine kickoff

Open a Codex session in `C:\Coding\resemble-enhance` and paste the prompt below. It covers phases 0 and 1 of the [delivery plan](AUDIO_CLEANUP_PLAN.md).

---

Implement and verify phases 0 and 1 of `C:\Coding\project-sorter\AUDIO_CLEANUP_PLAN.md` in `C:\Coding\resemble-enhance`. Read the plan first. Deliver working code, tests and benchmark evidence in the audio repository. Stop after the standalone denoiser is proven or a specific unresolved issue is documented. Do not change Pepper, switch the production worker, install anything system-wide, publish, commit or push.

## Protect the current workflow

Inspect repository instructions, Git status and existing changes first. This checkout has local modifications and untracked installer and updater work. Preserve them and the ignored model assets. Use the existing virtual environment, local trusted weights and isolated temporary input/output folders. Do not use client recordings, production folders or the NAS. Do not fetch replacement weights. Keep the baseline runnable throughout.

## Trace and measure first

1. Read `desktop_gui/MainWindow.xaml.cs`, `desktop_gui/enhancer_worker.py`, `enhancer_gui.py`, `resemble_enhance/enhancer/inference.py`, `resemble_enhance/denoiser/inference.py`, `resemble_enhance/inference.py` and the existing tests. Confirm the actual call path and effective settings. The desktop app already keeps a worker alive between batches.
2. Run relevant existing tests and record pre-existing failures. Build a repeatable benchmark that submits JSONL jobs to the current source worker in an isolated working directory. Use deterministic WAV fixtures including 3 s, 82 s, silence, and cases around the actual chunk and overlap boundaries. Ensure completed-file detection cannot turn timed runs into skips.
3. Record fresh-process and warm timings, first-use overhead, GPU memory and output metadata. Use at least three runs per timed comparison. Synchronise CUDA for stage measurements, separate diagnostic instrumentation from normal end-to-end timings and report raw values and medians. Record machine, software versions, effective precision, chunking and checkpoint identity.

## Build the candidate

4. Create a repeatable offline export command for the exact trained denoiser embedded in the loaded full enhancer. Export its effective configuration, weights and a versioned manifest with integrity hashes. Never assume a newly constructed denoiser has the trained weights. Keep large generated files out of Git.
5. Implement a small headless Python API for preparation, optional warm-up, denoise, progress, cancellation between safe units of work and release. Reuse one loaded model across calls. Keep it independent of WPF, Tk, Pepper and the legacy GUI module. Fail clearly on missing CUDA or invalid artifacts. Do not silently load the full model, download files or fall back to CPU.
6. Provide a runnable CLI or test harness for the isolated candidate. Prove it starts with only the exported artifact and required runtime dependencies. Do not rename or remove the original checkpoint to prove isolation. Confirm the full enhancer is never constructed or loaded by the candidate.

## Prove equivalence and report

7. Compare the reference and candidate in separate fresh processes under identical settings. Use a test-only adapter if needed to run both loaders through the same file pipeline. Preserve preprocessing, precision, batching, overlap, alignment, postprocessing and encoding. Keep any legacy imports confined to the reference or comparison harness. Leave batching optimisation for a later phase.
8. Compare inference tensors and decoded output samples, sample rate, channel count, length, finite values, seams and tail. Report exact equality and maximum absolute error. If results differ, repeat the reference to check nondeterminism, investigate and document the difference. Do not loosen tolerances to claim parity.
9. Test artifact corruption, version mismatch, missing GPU, repeated preparation, warm reuse, cancellation, recovery and release. Verify original input hashes are unchanged and failed work cannot appear complete. Separate CPU-only tests from GPU checks. Report skipped and blocked checks explicitly.
10. Write a short Markdown report and reproducible commands in the audio repository. Include the benchmark data location, baseline versus candidate results, startup breakdown, model-only versus peak GPU memory, known limitations and rollback. Keep synthetic evidence distinct from real speech, GUI, packaged and Premiere validation.

Finish with a concise recommendation on whether phase 2 is ready, files changed, tests run and remaining risks. Do not start the GUI migration, change production defaults or move on to Pepper.
