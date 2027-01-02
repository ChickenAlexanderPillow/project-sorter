//! Camera-to-recorder sync for the Editing stage.
//! Timestamp overlap only suggests pairs. Waveform matching confirms them.
//! Matching downsamples once, reuses cached waveforms, windows the search when
//! timestamps exist, and returns early when the coarse peak is already weak.
//! Every Sync action uses this matcher. Kept tracks are written to OTIO.

#[path = "camera_sync_match.rs"]
mod matcher;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    env, fs,
    io::Write,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

const SCORE_REJECT: f64 = 5.0;
const SCORE_WARN: f64 = 10.0;
const DEFAULT_RATE: f64 = 25.0;
const DEFAULT_SAMPLE_RATE: u32 = 48_000;
const ONSET_WINDOW_SECS: f64 = 0.02;
const FINDER_TIMEOUT: Duration = Duration::from_secs(180);
const DECODE_TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Clone, Debug, Serialize)]
pub struct CameraSyncWarning {
    pub track: String,
    pub reference: String,
    pub samples: i64,
    pub estimated_samples: i64,
}

#[derive(Clone, Debug, Serialize)]
pub struct CameraSyncPair {
    pub camera: String,
    pub recorder: String,
    pub reference_track: String,
    pub time_offset: f64,
    pub sample_offset: i64,
    pub sample_rate: u32,
    pub standard_score: f64,
    pub confidence: String,
    pub suggested_by_timestamp: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct CameraSyncRejection {
    pub camera: String,
    pub recorder: String,
    pub standard_score: Option<f64>,
    pub reason: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct CameraSyncTake {
    pub name: String,
    pub reference_track: String,
    pub onset_seconds: f64,
    pub cameras: Vec<String>,
    pub recorders: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct CameraSyncTrack {
    pub path: String,
    pub kind: String,
    pub time_offset: f64,
    pub standard_score: Option<f64>,
    pub confidence: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct CameraSyncReport {
    pub otio_path: Option<String>,
    pub edit_folder: String,
    pub pairs: Vec<CameraSyncPair>,
    pub rejected: Vec<CameraSyncRejection>,
    pub warnings: Vec<CameraSyncWarning>,
    pub takes: Vec<CameraSyncTake>,
    pub unpaired_cameras: Vec<String>,
    pub unpaired_recorders: Vec<String>,
    pub anchor_path: Option<String>,
    pub tracks: Vec<CameraSyncTrack>,
}

#[derive(Clone, Debug)]
struct MediaClip {
    path: PathBuf,
    #[allow(dead_code)]
    kind: ClipKind,
    start_ns: Option<i128>,
    duration_secs: f64,
    sample_rate: u32,
    frame_rate: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ClipKind {
    Camera,
    Recorder,
}

#[derive(Clone, Debug)]
struct OffsetMatch {
    time_offset: f64,
    standard_score: f64,
}

#[derive(Clone, Copy, Debug, Default)]
struct MatchWindow {
    left_start_ns: Option<i128>,
    right_start_ns: Option<i128>,
    left_duration_secs: f64,
    right_duration_secs: f64,
}

impl MatchWindow {
    fn from_clips(left: &MediaClip, right: &MediaClip) -> Self {
        Self {
            left_start_ns: left.start_ns,
            right_start_ns: right.start_ns,
            left_duration_secs: left.duration_secs,
            right_duration_secs: right.duration_secs,
        }
    }
}

trait OffsetFinder {
    fn find_offset(&self, camera: &Path, recorder: &Path) -> Result<OffsetMatch, String>;

    fn find_offset_windowed(
        &self,
        camera: &Path,
        recorder: &Path,
        _window: MatchWindow,
    ) -> Result<OffsetMatch, String> {
        self.find_offset(camera, recorder)
    }
}

struct CliFinder {
    program: PathBuf,
}

impl OffsetFinder for CliFinder {
    fn find_offset(&self, camera: &Path, recorder: &Path) -> Result<OffsetMatch, String> {
        let mut command = Command::new(&self.program);
        command
            .arg("--find-offset-of")
            .arg(camera)
            .arg("--within")
            .arg(recorder)
            .arg("--json")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        hide_window(&mut command);
        prepare_runtime();
        command.env("PYTHONDONTWRITEBYTECODE", "1");
        command.env("MPLBACKEND", "Agg");
        let output = run_command(command, FINDER_TIMEOUT).map_err(|error| {
            format!(
                "Could not compare {} with {}: {error}",
                file_name(camera),
                file_name(recorder)
            )
        })?;
        if !output.status.success() {
            return Err(format!(
                "Could not compare {} with {}.",
                file_name(camera),
                file_name(recorder)
            ));
        }
        parse_finder_json(&String::from_utf8_lossy(&output.stdout))
    }
}

#[tauri::command]
pub async fn sync_camera_recordings(
    project_root: String,
    client_path: String,
    anchor_path: Option<String>,
) -> Result<CameraSyncReport, String> {
    crate::background::run(move || {
        prepare_runtime();
        let finder = matcher::CachedFinder::production();
        match anchor_path {
            Some(anchor) if !anchor.trim().is_empty() => sync_client_to_anchor(
                &native_path(&project_root),
                &native_path(&client_path),
                &native_path(&anchor),
                &finder,
            ),
            _ => sync_client(
                &native_path(&project_root),
                &native_path(&client_path),
                &finder,
            ),
        }
        .map_err(public_sync_failure)
    })
    .await?
}

#[tauri::command]
pub async fn load_client_sync_timeline(
    project_root: String,
    client_path: String,
) -> Result<Option<CameraSyncReport>, String> {
    crate::background::run(move || {
        load_sync_timeline(&native_path(&project_root), &native_path(&client_path))
    })
    .await?
}

#[derive(Clone, Debug, Deserialize)]
pub struct AnchorScoreFile {
    pub path: String,
    pub start_ns: Option<String>,
    pub duration_secs: Option<f64>,
}

#[derive(Clone, Debug, Serialize)]
pub struct CachedWaveformFill {
    pub cached: usize,
    pub failed: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct AnchorPairScore {
    pub left: String,
    pub right: String,
    pub standard_score: f64,
    pub time_offset: f64,
}

#[derive(Clone, Debug, Serialize)]
pub struct AnchorScoreReport {
    pub client_path: String,
    pub pairs: Vec<AnchorPairScore>,
    pub missing_waveforms: Vec<String>,
}

#[tauri::command]
pub async fn cache_camera_sync_waveforms(
    project_root: String,
    client_path: String,
    paths: Vec<String>,
) -> Result<CachedWaveformFill, String> {
    crate::background::run(move || {
        prepare_runtime();
        fill_client_waveforms(
            &native_path(&project_root),
            &native_path(&client_path),
            &paths,
        )
    })
    .await?
}

#[tauri::command]
pub async fn score_camera_sync_anchors(
    project_root: String,
    client_path: String,
    files: Vec<AnchorScoreFile>,
) -> Result<AnchorScoreReport, String> {
    crate::background::run(move || {
        score_client_anchors(
            &native_path(&project_root),
            &native_path(&client_path),
            &files,
        )
    })
    .await?
}

fn fill_client_waveforms(
    project: &Path,
    client: &Path,
    paths: &[String],
) -> Result<CachedWaveformFill, String> {
    let (_root, real) = validate_client(project, client)?;
    let mut cached = 0usize;
    let mut failed = Vec::new();
    for path in paths {
        let media = native_path(path);
        if !path_inside_client(&real, &media) {
            return Err("Batch work stays inside one client.".into());
        }
        match matcher::ensure_cached_waveform(&media) {
            Ok(()) => cached += 1,
            Err(_) => failed.push(path.clone()),
        }
    }
    Ok(CachedWaveformFill { cached, failed })
}

fn score_client_anchors(
    project: &Path,
    client: &Path,
    files: &[AnchorScoreFile],
) -> Result<AnchorScoreReport, String> {
    let (_root, real) = validate_client(project, client)?;
    let mut clips = Vec::new();
    for file in files {
        let media = native_path(&file.path);
        if !path_inside_client(&real, &media) {
            return Err("Batch work stays inside one client.".into());
        }
        clips.push(MediaClip {
            path: media,
            kind: ClipKind::Camera,
            start_ns: parse_ns(file.start_ns.as_deref()),
            duration_secs: file.duration_secs.unwrap_or(0.0),
            sample_rate: 8_000,
            frame_rate: DEFAULT_RATE,
        });
    }
    let mut pairs = Vec::new();
    let mut missing = Vec::new();
    for clip in &clips {
        if !matcher::waveform_cached(&clip.path).unwrap_or(false) {
            missing.push(path_string(&clip.path));
        }
    }
    for left in 0..clips.len() {
        for right in (left + 1)..clips.len() {
            match matcher::match_cached_only(
                &clips[left].path,
                &clips[right].path,
                MatchWindow::from_clips(&clips[left], &clips[right]),
            ) {
                Ok(Some(found)) => pairs.push(AnchorPairScore {
                    left: path_string(&clips[left].path),
                    right: path_string(&clips[right].path),
                    standard_score: found.standard_score,
                    time_offset: found.time_offset,
                }),
                Ok(None) => {}
                Err(_) => {}
            }
        }
    }
    Ok(AnchorScoreReport {
        client_path: path_string(&real),
        pairs,
        missing_waveforms: missing,
    })
}

fn path_inside_client(client: &Path, path: &Path) -> bool {
    let Ok(real) = path.canonicalize() else {
        return path.starts_with(client);
    };
    real.starts_with(client) && real != client
}

fn sync_client(
    project: &Path,
    client: &Path,
    finder: &dyn OffsetFinder,
) -> Result<CameraSyncReport, String> {
    sync_client_inner(project, client, finder, None)
}

fn sync_client_to_anchor(
    project: &Path,
    client: &Path,
    anchor: &Path,
    finder: &dyn OffsetFinder,
) -> Result<CameraSyncReport, String> {
    sync_client_inner(project, client, finder, Some(anchor))
}

fn sync_client_inner(
    project: &Path,
    client: &Path,
    finder: &dyn OffsetFinder,
    anchor: Option<&Path>,
) -> Result<CameraSyncReport, String> {
    let (root, real) = validate_client(project, client)?;
    let video_dir = media_folder(&real, "video_raw", "01_MEDIA/020_VIDEO_RAW")?;
    let edit_rel = crate::workspace::destination_for_client(&real, "edit")?
        .unwrap_or_else(|| "02_EDIT".into());
    let edit_dir = real.join(&edit_rel);
    crate::ensure_client_destination_dir(&real, &edit_dir)?;

    let mut cameras = collect_media(&video_dir, ClipKind::Camera)?;
    let mut recorders = collect_recorders(&real)?;
    let resolved_anchor = if let Some(anchor) = anchor {
        let (path, kind) = resolve_anchor(&real, anchor)?;
        let path = if kind == ClipKind::Recorder {
            prefer_clean_anchor(&real, &path)
        } else {
            path
        };
        match kind {
            ClipKind::Camera => ensure_clip(&mut cameras, &path, ClipKind::Camera),
            ClipKind::Recorder => ensure_clip(&mut recorders, &path, ClipKind::Recorder),
        }
        Some((path, kind))
    } else {
        None
    };
    if cameras.is_empty() && resolved_anchor.is_none() {
        return Err("No camera files were found in the raw video folder.".into());
    }
    if recorders.is_empty() && resolved_anchor.is_none() {
        return Err("No recorder files were found in the raw audio folder.".into());
    }
    if resolved_anchor.is_some() && cameras.len() + recorders.len() < 2 {
        return Err("Choose another media file to sync to this one.".into());
    }

    let cameras = attach_timing(&root, cameras)?;
    let recorders = attach_timing(&root, recorders)?;
    if let Some((anchor_path, _)) = resolved_anchor.as_ref() {
        return sync_against_anchor(
            &real,
            &edit_dir,
            &cameras,
            &recorders,
            anchor_path,
            finder,
        );
    }
    if cameras.is_empty() {
        return Err("No camera files were found in the raw video folder.".into());
    }
    if recorders.is_empty() {
        return Err("No recorder files were found in the raw audio folder.".into());
    }
    let suggestions = suggest_pairs(&cameras, &recorders);

    let mut confirmed = Vec::new();
    let mut rejected = Vec::new();
    let mut warnings = Vec::new();
    for (camera_idx, recorder_idx, suggested) in suggestions {
        let camera = &cameras[camera_idx];
        let recorder = &recorders[recorder_idx];
        match finder.find_offset_windowed(
            &camera.path,
            &recorder.path,
            MatchWindow::from_clips(camera, recorder),
        ) {
            Ok(found) => {
                if found.standard_score < SCORE_REJECT {
                    rejected.push(CameraSyncRejection {
                        camera: path_string(&camera.path),
                        recorder: path_string(&recorder.path),
                        standard_score: Some(found.standard_score),
                        reason: format!(
                            "Waveform match scored {:.2}, below 5, so the timestamp suggestion was rejected.",
                            found.standard_score
                        ),
                    });
                    continue;
                }
                let sample_rate = recorder.sample_rate.max(1);
                let sample_offset = (found.time_offset * sample_rate as f64).round() as i64;
                let estimated_samples = timestamp_estimate(camera, recorder, sample_rate);
                let confidence = if found.standard_score > SCORE_WARN {
                    "likely"
                } else {
                    "low"
                };
                if confidence == "low" {
                    warnings.push(CameraSyncWarning {
                        track: path_string(&camera.path),
                        reference: path_string(&recorder.path),
                        samples: sample_offset,
                        estimated_samples,
                    });
                }
                confirmed.push((
                    camera_idx,
                    recorder_idx,
                    CameraSyncPair {
                        camera: path_string(&camera.path),
                        recorder: path_string(&recorder.path),
                        reference_track: path_string(&recorder.path),
                        time_offset: found.time_offset,
                        sample_offset,
                        sample_rate,
                        standard_score: found.standard_score,
                        confidence: confidence.into(),
                        suggested_by_timestamp: suggested,
                    },
                ));
            }
            Err(error) => rejected.push(CameraSyncRejection {
                camera: path_string(&camera.path),
                recorder: path_string(&recorder.path),
                standard_score: None,
                reason: public_sync_failure(error),
            }),
        }
    }

    let kept = kept_pairs(&confirmed);
    let takes = build_takes(&cameras, &recorders, &kept, finder)?;
    let otio_path = if takes.is_empty() {
        None
    } else {
        Some(write_otio(&real, &edit_dir, &cameras, &recorders, &takes)?)
    };

    let paired_cameras: HashSet<_> = kept.iter().map(|(camera, _, _)| *camera).collect();
    let paired_recorders: HashSet<_> = kept.iter().map(|(_, recorder, _)| *recorder).collect();
    Ok(CameraSyncReport {
        otio_path,
        edit_folder: path_string(&edit_dir),
        pairs: kept.iter().map(|(_, _, pair)| pair.clone()).collect(),
        rejected,
        warnings,
        takes: takes
            .iter()
            .map(|take| CameraSyncTake {
                name: take.name.clone(),
                reference_track: path_string(&recorders[take.reference].path),
                onset_seconds: take.onset_seconds,
                cameras: take
                    .cameras
                    .iter()
                    .map(|idx| path_string(&cameras[*idx].path))
                    .collect(),
                recorders: take
                    .recorders
                    .iter()
                    .map(|idx| path_string(&recorders[*idx].path))
                    .collect(),
            })
            .collect(),
        unpaired_cameras: cameras
            .iter()
            .enumerate()
            .filter(|(idx, _)| !paired_cameras.contains(idx))
            .map(|(_, clip)| path_string(&clip.path))
            .collect(),
        unpaired_recorders: recorders
            .iter()
            .enumerate()
            .filter(|(idx, _)| !paired_recorders.contains(idx))
            .map(|(_, clip)| path_string(&clip.path))
            .collect(),
        anchor_path: None,
        tracks: tracks_from_pairs(&cameras, &recorders, &kept),
    })
}

fn resolve_anchor(client: &Path, anchor: &Path) -> Result<(PathBuf, ClipKind), String> {
    if !anchor.is_absolute() {
        return Err("Choose a video or audio file in this client.".into());
    }
    let real = anchor
        .canonicalize()
        .map_err(|_| "That media file is unavailable.".to_string())?;
    if !real.starts_with(client) || real == client {
        return Err("Choose a video or audio file in this client.".into());
    }
    if crate::is_link_or_reparse(&fs::symlink_metadata(&real).map_err(|error| error.to_string())?) {
        return Err("Choose a video or audio file in this client.".into());
    }
    match crate::media_browser::media_kind(&real) {
        Some("video") => Ok((real, ClipKind::Camera)),
        Some("audio") => Ok((real, ClipKind::Recorder)),
        _ => Err("Choose a video or audio file to sync to.".into()),
    }
}

fn ensure_clip(clips: &mut Vec<MediaClip>, path: &Path, kind: ClipKind) {
    if clips.iter().any(|clip| clip.path == path) {
        return;
    }
    clips.push(MediaClip {
        path: path.to_path_buf(),
        kind,
        start_ns: None,
        duration_secs: 0.0,
        sample_rate: DEFAULT_SAMPLE_RATE,
        frame_rate: DEFAULT_RATE,
    });
    clips.sort_by(|a, b| a.path.cmp(&b.path));
}

fn same_path(left: &Path, right: &Path) -> bool {
    left == right
        || left
            .canonicalize()
            .ok()
            .zip(right.canonicalize().ok())
            .is_some_and(|(a, b)| a == b)
}

fn sync_against_anchor(
    client: &Path,
    edit_dir: &Path,
    cameras: &[MediaClip],
    recorders: &[MediaClip],
    anchor: &Path,
    finder: &dyn OffsetFinder,
) -> Result<CameraSyncReport, String> {
    let mut pairs = Vec::new();
    let mut rejected = Vec::new();
    let mut warnings = Vec::new();
    let mut tracks = vec![CameraSyncTrack {
        path: path_string(anchor),
        kind: if cameras.iter().any(|clip| same_path(&clip.path, anchor)) {
            "video".into()
        } else {
            "audio".into()
        },
        time_offset: 0.0,
        standard_score: None,
        confidence: "anchor".into(),
    }];
    let mut camera_offsets = HashMap::new();
    let mut recorder_offsets = HashMap::new();
    let mut matched_cameras = Vec::new();
    let mut matched_recorders = Vec::new();

    let anchor_camera = cameras.iter().position(|clip| same_path(&clip.path, anchor));
    let anchor_recorder = recorders.iter().position(|clip| same_path(&clip.path, anchor));
    if let Some(idx) = anchor_camera {
        camera_offsets.insert(idx, 0.0);
        matched_cameras.push(idx);
    }
    if let Some(idx) = anchor_recorder {
        recorder_offsets.insert(idx, 0.0);
        matched_recorders.push(idx);
    }

    for (idx, camera) in cameras.iter().enumerate() {
        if same_path(&camera.path, anchor) {
            continue;
        }
        match confirm_against_anchor(
            finder,
            camera,
            clip_for_anchor(cameras, recorders, anchor),
            "video",
        ) {
            Ok(track) => {
                if track.confidence == "low" {
                    warnings.push(CameraSyncWarning {
                        track: track.path.clone(),
                        reference: path_string(anchor),
                        samples: (track.time_offset * camera.sample_rate.max(1) as f64).round() as i64,
                        estimated_samples: timestamp_estimate(
                            camera,
                            clip_for_anchor(cameras, recorders, anchor),
                            camera.sample_rate.max(1),
                        ),
                    });
                }
                if let Some(recorder_idx) = anchor_recorder {
                    pairs.push(CameraSyncPair {
                        camera: path_string(&camera.path),
                        recorder: path_string(anchor),
                        reference_track: path_string(anchor),
                        time_offset: track.time_offset,
                        sample_offset: (track.time_offset * camera.sample_rate.max(1) as f64).round()
                            as i64,
                        sample_rate: camera.sample_rate.max(1),
                        standard_score: track.standard_score.unwrap_or(0.0),
                        confidence: track.confidence.clone(),
                        suggested_by_timestamp: intervals_overlap(
                            camera,
                            &recorders[recorder_idx],
                        ),
                    });
                }
                camera_offsets.insert(idx, track.time_offset);
                matched_cameras.push(idx);
                tracks.push(track);
            }
            Err(rejection) => rejected.push(rejection),
        }
    }

    for (idx, recorder) in recorders.iter().enumerate() {
        if same_path(&recorder.path, anchor) {
            continue;
        }
        match confirm_against_anchor(
            finder,
            recorder,
            clip_for_anchor(cameras, recorders, anchor),
            "audio",
        ) {
            Ok(track) => {
                if track.confidence == "low" {
                    warnings.push(CameraSyncWarning {
                        track: track.path.clone(),
                        reference: path_string(anchor),
                        samples: (track.time_offset * recorder.sample_rate.max(1) as f64).round()
                            as i64,
                        estimated_samples: timestamp_estimate(
                            recorder,
                            clip_for_anchor(cameras, recorders, anchor),
                            recorder.sample_rate.max(1),
                        ),
                    });
                }
                recorder_offsets.insert(idx, track.time_offset);
                matched_recorders.push(idx);
                tracks.push(track);
            }
            Err(rejection) => rejected.push(rejection),
        }
    }

    tracks.sort_by(|a, b| a.path.cmp(&b.path));
    matched_cameras.sort_unstable();
    matched_recorders.sort_unstable();

    let takes = if tracks.len() >= 2 {
        let reference = matched_recorders
            .iter()
            .copied()
            .max_by(|a, b| {
                recorders[*a]
                    .duration_secs
                    .partial_cmp(&recorders[*b].duration_secs)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
            .unwrap_or(0);
        let onset_seconds = if matched_recorders.is_empty() {
            0.0
        } else {
            recorder_onset(&recorders[reference].path).unwrap_or(0.0)
        };
        let frame_rate = matched_cameras
            .iter()
            .map(|idx| cameras[*idx].frame_rate)
            .find(|rate| *rate > 1.0)
            .unwrap_or(DEFAULT_RATE);
        vec![BuiltTake {
            name: "Take 1".into(),
            reference,
            onset_seconds,
            cameras: matched_cameras.clone(),
            recorders: matched_recorders.clone(),
            camera_offsets,
            recorder_offsets,
            frame_rate,
        }]
    } else {
        Vec::new()
    };
    let otio_path = if takes.is_empty() {
        None
    } else {
        Some(write_otio(client, edit_dir, cameras, recorders, &takes)?)
    };

    let paired_cameras: HashSet<_> = matched_cameras.iter().copied().collect();
    let paired_recorders: HashSet<_> = matched_recorders.iter().copied().collect();
    Ok(CameraSyncReport {
        otio_path,
        edit_folder: path_string(edit_dir),
        pairs,
        rejected,
        warnings,
        takes: takes
            .iter()
            .map(|take| CameraSyncTake {
                name: take.name.clone(),
                reference_track: take_reference_track(take, cameras, recorders, anchor),
                onset_seconds: take.onset_seconds,
                cameras: take
                    .cameras
                    .iter()
                    .map(|idx| path_string(&cameras[*idx].path))
                    .collect(),
                recorders: take
                    .recorders
                    .iter()
                    .map(|idx| path_string(&recorders[*idx].path))
                    .collect(),
            })
            .collect(),
        unpaired_cameras: cameras
            .iter()
            .enumerate()
            .filter(|(idx, _)| !paired_cameras.contains(idx))
            .map(|(_, clip)| path_string(&clip.path))
            .collect(),
        unpaired_recorders: recorders
            .iter()
            .enumerate()
            .filter(|(idx, _)| !paired_recorders.contains(idx))
            .map(|(_, clip)| path_string(&clip.path))
            .collect(),
        anchor_path: Some(path_string(anchor)),
        tracks,
    })
}

fn take_reference_track(
    take: &BuiltTake,
    cameras: &[MediaClip],
    recorders: &[MediaClip],
    anchor: &Path,
) -> String {
    if take.recorders.contains(&take.reference) {
        return path_string(&recorders[take.reference].path);
    }
    if let Some(idx) = take.recorders.first() {
        return path_string(&recorders[*idx].path);
    }
    take.cameras
        .first()
        .map(|idx| path_string(&cameras[*idx].path))
        .unwrap_or_else(|| path_string(anchor))
}

fn clip_for_anchor<'a>(
    cameras: &'a [MediaClip],
    recorders: &'a [MediaClip],
    anchor: &Path,
) -> &'a MediaClip {
    cameras
        .iter()
        .chain(recorders.iter())
        .find(|clip| same_path(&clip.path, anchor))
        .or_else(|| cameras.first())
        .or_else(|| recorders.first())
        .expect("anchor clip")
}

fn confirm_against_anchor(
    finder: &dyn OffsetFinder,
    clip: &MediaClip,
    anchor: &MediaClip,
    kind: &str,
) -> Result<CameraSyncTrack, CameraSyncRejection> {
    match finder.find_offset_windowed(
        &clip.path,
        &anchor.path,
        MatchWindow::from_clips(clip, anchor),
    ) {
        Ok(found) if found.standard_score < SCORE_REJECT => Err(CameraSyncRejection {
            camera: path_string(&clip.path),
            recorder: path_string(&anchor.path),
            standard_score: Some(found.standard_score),
            reason: format!(
                "Waveform match scored {:.2}, below 5, so the match was rejected.",
                found.standard_score
            ),
        }),
        Ok(found) => Ok(CameraSyncTrack {
            path: path_string(&clip.path),
            kind: kind.into(),
            time_offset: found.time_offset,
            standard_score: Some(found.standard_score),
            confidence: if found.standard_score > SCORE_WARN {
                "likely".into()
            } else {
                "low".into()
            },
        }),
        Err(error) => Err(CameraSyncRejection {
            camera: path_string(&clip.path),
            recorder: path_string(&anchor.path),
            standard_score: None,
            reason: public_sync_failure(error),
        }),
    }
}

fn tracks_from_pairs(
    cameras: &[MediaClip],
    recorders: &[MediaClip],
    kept: &[(usize, usize, CameraSyncPair)],
) -> Vec<CameraSyncTrack> {
    let (camera_offsets, recorder_offsets) = propagate_offsets(kept);
    let mut tracks = Vec::new();
    let mut seen = HashSet::new();
    for (camera, recorder, pair) in kept {
        if seen.insert(pair.camera.clone()) {
            tracks.push(CameraSyncTrack {
                path: path_string(&cameras[*camera].path),
                kind: "video".into(),
                time_offset: *camera_offsets.get(camera).unwrap_or(&pair.time_offset),
                standard_score: Some(pair.standard_score),
                confidence: pair.confidence.clone(),
            });
        }
        if seen.insert(pair.recorder.clone()) {
            tracks.push(CameraSyncTrack {
                path: path_string(&recorders[*recorder].path),
                kind: "audio".into(),
                time_offset: *recorder_offsets.get(recorder).unwrap_or(&0.0),
                standard_score: Some(pair.standard_score),
                confidence: pair.confidence.clone(),
            });
        }
    }
    tracks
}

fn validate_client(project: &Path, client: &Path) -> Result<(PathBuf, PathBuf), String> {
    if !project.is_absolute() || !client.is_absolute() || !client.is_dir() {
        return Err("Choose an existing client in this project.".into());
    }
    let root = project
        .canonicalize()
        .map_err(|error| format!("This project is unavailable: {error}"))?;
    let real = client
        .canonicalize()
        .map_err(|error| format!("This client is unavailable: {error}"))?;
    if !real.starts_with(&root) || real == root {
        return Err("Choose a client in the selected project.".into());
    }
    if crate::is_link_or_reparse(&fs::symlink_metadata(client).map_err(|error| error.to_string())?) {
        return Err("The client folder cannot be a link.".into());
    }
    Ok((root, real))
}

fn media_folder(client: &Path, purpose: &str, legacy: &str) -> Result<PathBuf, String> {
    let relative = crate::workspace::destination_for_client(client, purpose)?
        .unwrap_or_else(|| legacy.to_string());
    Ok(client.join(relative))
}

fn collect_recorders(client: &Path) -> Result<Vec<MediaClip>, String> {
    let audio_dir = media_folder(client, "audio_raw", "01_MEDIA/040_AUDIO_RAW")?;
    let clean_dir = media_folder(client, "audio_clean", "01_MEDIA/030_AUDIO_CLEAN")?;
    let raw = collect_media(&audio_dir, ClipKind::Recorder)?;
    let clean = collect_media(&clean_dir, ClipKind::Recorder)?;
    Ok(prefer_clean_audio(raw, clean))
}

fn media_stem(path: &Path) -> String {
    let name = file_name(path);
    let stem = Path::new(&name)
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or(&name);
    stem.strip_prefix("CLEAN_")
        .or_else(|| stem.strip_prefix("clean_"))
        .unwrap_or(stem)
        .to_ascii_lowercase()
}

fn prefer_clean_audio(raw: Vec<MediaClip>, clean: Vec<MediaClip>) -> Vec<MediaClip> {
    let clean_stems: HashSet<_> = clean.iter().map(|clip| media_stem(&clip.path)).collect();
    let mut clips: Vec<_> = raw
        .into_iter()
        .filter(|clip| !clean_stems.contains(&media_stem(&clip.path)))
        .collect();
    clips.extend(clean);
    clips.sort_by(|a, b| a.path.cmp(&b.path));
    clips
}

fn prefer_clean_anchor(client: &Path, anchor: &Path) -> PathBuf {
    let Ok(clean_dir) = media_folder(client, "audio_clean", "01_MEDIA/030_AUDIO_CLEAN") else {
        return anchor.to_path_buf();
    };
    let Ok(clean) = collect_media(&clean_dir, ClipKind::Recorder) else {
        return anchor.to_path_buf();
    };
    let stem = media_stem(anchor);
    clean
        .into_iter()
        .find(|clip| media_stem(&clip.path) == stem)
        .map(|clip| clip.path.canonicalize().unwrap_or(clip.path))
        .unwrap_or_else(|| anchor.to_path_buf())
}

fn collect_media(folder: &Path, kind: ClipKind) -> Result<Vec<MediaClip>, String> {
    if !folder.is_dir() {
        return Ok(Vec::new());
    }
    let mut clips = Vec::new();
    for entry in walkdir::WalkDir::new(folder).follow_links(false) {
        let entry = entry.map_err(|error| format!("Could not read {}: {error}", folder.display()))?;
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        let media = crate::media_browser::media_kind(path);
        let wanted = match kind {
            ClipKind::Camera => media == Some("video"),
            ClipKind::Recorder => media == Some("audio"),
        };
        if !wanted {
            continue;
        }
        clips.push(MediaClip {
            path: path.to_path_buf(),
            kind,
            start_ns: None,
            duration_secs: 0.0,
            sample_rate: DEFAULT_SAMPLE_RATE,
            frame_rate: DEFAULT_RATE,
        });
    }
    clips.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(clips)
}

fn attach_timing(project: &Path, mut clips: Vec<MediaClip>) -> Result<Vec<MediaClip>, String> {
    let paths: Vec<_> = clips.iter().map(|clip| clip.path.clone()).collect();
    let metadata = crate::ingest::client_recording_metadata(project, &paths);
    let by_path: HashMap<_, _> = metadata.into_iter().collect();
    let probe = locate_tool("ffprobe").ok();
    for clip in &mut clips {
        if let Some(Some(meta)) = by_path.get(&path_string(&clip.path)) {
            clip.start_ns = parse_ns(meta.start_ns.as_deref());
            if let Some(duration) = parse_ns(meta.duration_ns.as_deref()) {
                clip.duration_secs = duration as f64 / 1_000_000_000.0;
            }
        }
        if let Some(probe) = probe.as_ref() {
            if let Ok(info) = probe_media(probe, &clip.path) {
                if clip.duration_secs <= 0.0 {
                    clip.duration_secs = info.duration_secs;
                }
                if clip.start_ns.is_none() {
                    clip.start_ns = info.start_ns;
                }
                clip.sample_rate = info.sample_rate.unwrap_or(clip.sample_rate);
                clip.frame_rate = info.frame_rate.unwrap_or(clip.frame_rate);
            }
        }
        if clip.duration_secs <= 0.0 {
            return Err(format!(
                "Could not read the duration of {}.",
                file_name(&clip.path)
            ));
        }
    }
    Ok(clips)
}

fn suggest_pairs(cameras: &[MediaClip], recorders: &[MediaClip]) -> Vec<(usize, usize, bool)> {
    let mut pairs = Vec::new();
    for (camera_idx, camera) in cameras.iter().enumerate() {
        let mut matched = false;
        for (recorder_idx, recorder) in recorders.iter().enumerate() {
            if intervals_overlap(camera, recorder) {
                pairs.push((camera_idx, recorder_idx, true));
                matched = true;
            }
        }
        if !matched {
            for recorder_idx in 0..recorders.len() {
                pairs.push((camera_idx, recorder_idx, false));
            }
        }
    }
    pairs
}

fn intervals_overlap(left: &MediaClip, right: &MediaClip) -> bool {
    match (interval(left), interval(right)) {
        (Some((a0, a1)), Some((b0, b1))) => a0 < b1 && b0 < a1,
        _ => false,
    }
}

fn interval(clip: &MediaClip) -> Option<(i128, i128)> {
    let start = clip.start_ns?;
    if clip.duration_secs <= 0.0 {
        return None;
    }
    let duration = (clip.duration_secs * 1_000_000_000.0).round() as i128;
    Some((start, start + duration))
}

fn timestamp_estimate(camera: &MediaClip, recorder: &MediaClip, sample_rate: u32) -> i64 {
    match (camera.start_ns, recorder.start_ns) {
        (Some(camera_start), Some(recorder_start)) => {
            (((camera_start - recorder_start) as f64 / 1_000_000_000.0) * sample_rate as f64).round()
                as i64
        }
        _ => 0,
    }
}

fn kept_pairs(
    confirmed: &[(usize, usize, CameraSyncPair)],
) -> Vec<(usize, usize, CameraSyncPair)> {
    let mut rows = confirmed.to_vec();
    rows.sort_by(|a, b| {
        a.2.camera
            .cmp(&b.2.camera)
            .then(a.2.recorder.cmp(&b.2.recorder))
    });
    rows
}

fn propagate_offsets(
    pairs: &[(usize, usize, CameraSyncPair)],
) -> (HashMap<usize, f64>, HashMap<usize, f64>) {
    let Some((_, reference, _)) = pairs.iter().max_by(|left, right| {
        left.2
            .standard_score
            .partial_cmp(&right.2.standard_score)
            .unwrap_or(std::cmp::Ordering::Equal)
    }) else {
        return (HashMap::new(), HashMap::new());
    };
    propagate_offsets_from(pairs, *reference)
}

fn propagate_offsets_from(
    pairs: &[(usize, usize, CameraSyncPair)],
    reference: usize,
) -> (HashMap<usize, f64>, HashMap<usize, f64>) {
    let mut camera_offsets = HashMap::new();
    let mut recorder_offsets = HashMap::new();
    recorder_offsets.insert(reference, 0.0);
    let mut changed = true;
    while changed {
        changed = false;
        for (camera, recorder, pair) in pairs {
            match (
                camera_offsets.get(camera).copied(),
                recorder_offsets.get(recorder).copied(),
            ) {
                (None, Some(recorder_offset)) => {
                    camera_offsets.insert(*camera, recorder_offset + pair.time_offset);
                    changed = true;
                }
                (Some(camera_offset), None) => {
                    recorder_offsets.insert(*recorder, camera_offset - pair.time_offset);
                    changed = true;
                }
                _ => {}
            }
        }
    }
    (camera_offsets, recorder_offsets)
}

struct BuiltTake {
    name: String,
    reference: usize,
    onset_seconds: f64,
    cameras: Vec<usize>,
    recorders: Vec<usize>,
    camera_offsets: HashMap<usize, f64>,
    recorder_offsets: HashMap<usize, f64>,
    frame_rate: f64,
}

fn build_takes(
    cameras: &[MediaClip],
    recorders: &[MediaClip],
    best: &[(usize, usize, CameraSyncPair)],
    finder: &dyn OffsetFinder,
) -> Result<Vec<BuiltTake>, String> {
    if best.is_empty() {
        return Ok(Vec::new());
    }
    let mut parent: HashMap<String, String> = HashMap::new();
    let key_c = |idx: usize| format!("c{idx}");
    let key_r = |idx: usize| format!("r{idx}");
    for (camera, recorder, _) in best {
        union(&mut parent, &key_c(*camera), &key_r(*recorder));
    }
    let mut groups: HashMap<String, (Vec<usize>, Vec<usize>, Vec<(usize, usize, CameraSyncPair)>)> =
        HashMap::new();
    for (camera, recorder, pair) in best {
        let root = find(&mut parent, &key_c(*camera));
        let group = groups.entry(root).or_default();
        if !group.0.contains(camera) {
            group.0.push(*camera);
        }
        if !group.1.contains(recorder) {
            group.1.push(*recorder);
        }
        group.2.push((*camera, *recorder, pair.clone()));
    }
    let mut takes = Vec::new();
    let mut groups: Vec<_> = groups.into_values().collect();
    groups.sort_by_key(|group| {
        group
            .0
            .iter()
            .map(|idx| cameras[*idx].path.clone())
            .min()
            .unwrap_or_default()
    });
    for (index, (mut camera_ids, mut recorder_ids, pairs)) in groups.into_iter().enumerate() {
        camera_ids.sort_unstable();
        recorder_ids.sort_unstable();
        let reference = *recorder_ids
            .iter()
            .max_by(|a, b| {
                recorders[**a]
                    .duration_secs
                    .partial_cmp(&recorders[**b].duration_secs)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
            .unwrap();
        let (mut camera_offsets, mut recorder_offsets) = propagate_offsets_from(&pairs, reference);
        for recorder in &recorder_ids {
            if recorder_offsets.contains_key(recorder) {
                continue;
            }
            let found = finder.find_offset_windowed(
                &recorders[*recorder].path,
                &recorders[reference].path,
                MatchWindow::from_clips(&recorders[*recorder], &recorders[reference]),
            )?;
            if found.standard_score < SCORE_REJECT {
                return Err(format!(
                    "Could not align recorder {} to reference {}.",
                    file_name(&recorders[*recorder].path),
                    file_name(&recorders[reference].path)
                ));
            }
            recorder_offsets.insert(*recorder, found.time_offset);
        }
        for camera in &camera_ids {
            if camera_offsets.contains_key(camera) {
                continue;
            }
            if let Some((_, recorder, pair)) = pairs.iter().find(|(item, _, _)| item == camera) {
                let recorder_shift = *recorder_offsets.get(recorder).unwrap_or(&0.0);
                camera_offsets.insert(*camera, pair.time_offset + recorder_shift);
            }
        }
        let onset_seconds = recorder_onset(&recorders[reference].path)?;
        let frame_rate = camera_ids
            .iter()
            .map(|idx| cameras[*idx].frame_rate)
            .find(|rate| *rate > 1.0)
            .unwrap_or(DEFAULT_RATE);
        takes.push(BuiltTake {
            name: format!("Take {}", index + 1),
            reference,
            onset_seconds,
            cameras: camera_ids,
            recorders: recorder_ids,
            camera_offsets,
            recorder_offsets,
            frame_rate,
        });
    }
    Ok(takes)
}

fn write_otio(
    client: &Path,
    edit_dir: &Path,
    cameras: &[MediaClip],
    recorders: &[MediaClip],
    takes: &[BuiltTake],
) -> Result<String, String> {
    let name = client
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("Client");
    let dest = unique_otio_path(edit_dir, name);
    let timeline = build_timeline(name, cameras, recorders, takes);
    let bytes = serde_json::to_vec_pretty(&timeline).map_err(|error| error.to_string())?;
    let mut temp = tempfile::NamedTempFile::new_in(edit_dir).map_err(|error| error.to_string())?;
    temp.write_all(&bytes).map_err(|error| error.to_string())?;
    temp.as_file()
        .sync_all()
        .map_err(|error| error.to_string())?;
    temp.persist(&dest)
        .map_err(|error| format!("Could not write {}: {}", dest.display(), error.error))?;
    Ok(path_string(&dest))
}

fn load_sync_timeline(project: &Path, client: &Path) -> Result<Option<CameraSyncReport>, String> {
    let (root, real) = validate_client(project, client)?;
    let edit_rel = crate::workspace::destination_for_client(&real, "edit")?
        .unwrap_or_else(|| "02_EDIT".into());
    let edit_dir = real.join(&edit_rel);
    if !edit_dir.is_dir() {
        return Ok(None);
    }
    let name = real
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("Client");
    let Some(path) = latest_sync_otio(&edit_dir, name) else {
        return Ok(None);
    };
    let Ok(mut report) = report_from_otio(&path, &edit_dir) else {
        return Ok(None);
    };
    revalidate_loaded_tracks(&root, &real, &mut report, &matcher::CachedFinder::production());
    if report.tracks.len() < 2 {
        return Ok(None);
    }
    Ok(Some(report))
}

fn clip_from_track(path: &Path, kind: &str) -> MediaClip {
    MediaClip {
        path: path.to_path_buf(),
        kind: if kind == "audio" {
            ClipKind::Recorder
        } else {
            ClipKind::Camera
        },
        start_ns: None,
        duration_secs: 0.0,
        sample_rate: DEFAULT_SAMPLE_RATE,
        frame_rate: DEFAULT_RATE,
    }
}

fn revalidate_loaded_tracks(
    project: &Path,
    client: &Path,
    report: &mut CameraSyncReport,
    finder: &dyn OffsetFinder,
) {
    let Some(anchor_path) = report.anchor_path.clone() else {
        return;
    };
    let anchor_kind = report
        .tracks
        .iter()
        .find(|track| same_path(Path::new(&track.path), Path::new(&anchor_path)))
        .map(|track| track.kind.clone())
        .unwrap_or_else(|| "video".into());
    let mut clips = vec![clip_from_track(Path::new(&anchor_path), &anchor_kind)];
    for track in &report.tracks {
        if !same_path(Path::new(&track.path), Path::new(&anchor_path)) {
            clips.push(clip_from_track(Path::new(&track.path), &track.kind));
        }
    }
    let clips = attach_timing(project, clips.clone()).unwrap_or(clips);
    let Some(anchor) = clips
        .iter()
        .find(|clip| same_path(&clip.path, Path::new(&anchor_path)))
        .cloned()
    else {
        return;
    };
    let mut kept = Vec::new();
    let mut rejected = Vec::new();
    for track in report.tracks.drain(..) {
        let path = Path::new(&track.path);
        if same_path(path, &anchor.path) {
            kept.push(track);
            continue;
        }
        let in_client = path
            .canonicalize()
            .ok()
            .is_some_and(|real_path| real_path.starts_with(client));
        if !path.is_file() || !in_client {
            rejected.push(CameraSyncRejection {
                camera: track.path.clone(),
                recorder: anchor_path.clone(),
                standard_score: None,
                reason: "This recording is no longer in the client.".into(),
            });
            continue;
        }
        let Some(clip) = clips.iter().find(|clip| same_path(&clip.path, path)) else {
            kept.push(track);
            continue;
        };
        match finder.find_offset_windowed(path, &anchor.path, MatchWindow::from_clips(clip, &anchor))
        {
            Ok(found) if found.standard_score < SCORE_REJECT => {
                rejected.push(CameraSyncRejection {
                    camera: track.path.clone(),
                    recorder: anchor_path.clone(),
                    standard_score: Some(found.standard_score),
                    reason: format!(
                        "Waveform match scored {:.2}, below 5, so the match was rejected.",
                        found.standard_score
                    ),
                });
            }
            Ok(found) => {
                let mut kept_track = track;
                kept_track.standard_score = Some(found.standard_score);
                kept.push(kept_track);
            }
            Err(_) => kept.push(track),
        }
    }
    report.tracks = kept;
    report.rejected = rejected;
    if let Some(anchor_track) = report
        .tracks
        .iter()
        .find(|track| same_path(Path::new(&track.path), Path::new(&anchor_path)))
    {
        report.anchor_path = Some(anchor_track.path.clone());
    }
}

fn latest_sync_otio(edit_dir: &Path, client_name: &str) -> Option<PathBuf> {
    let stem = format!("{client_name}_synced");
    let mut best: Option<(std::time::SystemTime, PathBuf)> = None;
    for entry in fs::read_dir(edit_dir).ok()? {
        let entry = entry.ok()?;
        let path = entry.path();
        let name = path.file_name()?.to_str()?;
        if !name.to_ascii_lowercase().ends_with(".otio") {
            continue;
        }
        let file_stem = &name[..name.len() - 5];
        if file_stem != stem && !file_stem.starts_with(&format!("{stem}__")) {
            continue;
        }
        let modified = entry.metadata().ok()?.modified().ok()?;
        if best
            .as_ref()
            .map(|(current, _)| modified > *current)
            .unwrap_or(true)
        {
            best = Some((modified, path));
        }
    }
    best.map(|(_, path)| path)
}

fn report_from_otio(path: &Path, edit_dir: &Path) -> Result<CameraSyncReport, String> {
    let written: Value =
        serde_json::from_slice(&fs::read(path).map_err(|error| error.to_string())?)
            .map_err(|error| error.to_string())?;
    let parts = written["metadata"]["pepper"]["parts"]
        .as_array()
        .ok_or_else(|| "The sync timeline is missing its track list.".to_string())?;
    let mut tracks = Vec::new();
    for part in parts {
        let Some(track_path) = part["path"].as_str() else {
            continue;
        };
        tracks.push(CameraSyncTrack {
            path: track_path.to_string(),
            kind: part["kind"].as_str().unwrap_or("video").to_string(),
            time_offset: part["time_offset"].as_f64().unwrap_or(0.0),
            standard_score: None,
            confidence: "timeline".into(),
        });
    }
    if tracks.len() < 2 {
        return Err("The sync timeline does not have enough tracks.".into());
    }
    let anchor_path = tracks
        .iter()
        .find(|track| track.time_offset == 0.0)
        .or_else(|| tracks.first())
        .map(|track| track.path.clone());
    Ok(CameraSyncReport {
        otio_path: Some(path_string(path)),
        edit_folder: path_string(edit_dir),
        pairs: Vec::new(),
        rejected: Vec::new(),
        warnings: Vec::new(),
        takes: Vec::new(),
        unpaired_cameras: Vec::new(),
        unpaired_recorders: Vec::new(),
        anchor_path,
        tracks,
    })
}

fn unique_otio_path(edit_dir: &Path, client_name: &str) -> PathBuf {
    let stem = format!("{client_name}_synced");
    let first = edit_dir.join(format!("{stem}.otio"));
    if !first.exists() {
        return first;
    }
    for index in 2..1000 {
        let candidate = edit_dir.join(format!("{stem}__{index}.otio"));
        if !candidate.exists() {
            return candidate;
        }
    }
    edit_dir.join(format!("{stem}__{}.otio", uuid::Uuid::new_v4()))
}

fn build_timeline(
    name: &str,
    cameras: &[MediaClip],
    recorders: &[MediaClip],
    takes: &[BuiltTake],
) -> Value {
    let rate = takes
        .first()
        .map(|take| take.frame_rate)
        .unwrap_or(DEFAULT_RATE);
    let camera_count = takes
        .iter()
        .map(|take| take.cameras.len())
        .max()
        .unwrap_or(0);
    let recorder_count = takes
        .iter()
        .map(|take| take.recorders.len())
        .max()
        .unwrap_or(0);
    let mut video_tracks: Vec<Vec<Value>> = (0..camera_count).map(|_| Vec::new()).collect();
    let mut audio_tracks: Vec<Vec<Value>> = (0..recorder_count).map(|_| Vec::new()).collect();
    let mut parts = Vec::new();
    let mut cursor = 0.0;
    for take in takes {
        let take_duration = take_duration(cameras, recorders, take);
        for (slot, camera_idx) in take.cameras.iter().enumerate() {
            let camera = &cameras[*camera_idx];
            let offset = *take.camera_offsets.get(camera_idx).unwrap_or(&0.0);
            place_clip(
                &mut video_tracks[slot],
                camera,
                cursor,
                take.onset_seconds,
                offset,
                take_duration,
                rate,
            );
            parts.push(part_assignment(
                &format!("V{}", slot + 1),
                camera,
                "video",
                offset,
                take.onset_seconds,
            ));
        }
        for (slot, recorder_idx) in take.recorders.iter().enumerate() {
            let recorder = &recorders[*recorder_idx];
            let offset = *take.recorder_offsets.get(recorder_idx).unwrap_or(&0.0);
            place_clip(
                &mut audio_tracks[slot],
                recorder,
                cursor,
                take.onset_seconds,
                offset,
                take_duration,
                rate,
            );
            parts.push(part_assignment(
                &format!("A{}", slot + 1),
                recorder,
                "audio",
                offset,
                take.onset_seconds,
            ));
        }
        cursor += take_duration;
    }
    let mut children = Vec::new();
    for (index, clips) in video_tracks.into_iter().enumerate() {
        children.push(track(&format!("V{}", index + 1), "Video", clips));
    }
    for (index, clips) in audio_tracks.into_iter().enumerate() {
        children.push(track(&format!("A{}", index + 1), "Audio", clips));
    }
    json!({
        "OTIO_SCHEMA": "Timeline.1",
        "metadata": {
            "pepper": {
                "generator": "camera_sync",
                "premiere": "Import this OTIO into the copied Premiere template. Track layout stays in the .prproj.",
                "parts": parts
            }
        },
        "name": format!("{name} synced"),
        "global_start_time": rational(0.0, rate),
        "tracks": {
            "OTIO_SCHEMA": "Stack.1",
            "metadata": {},
            "name": "tracks",
            "source_range": null,
            "effects": [],
            "markers": [],
            "enabled": true,
            "children": children
        }
    })
}

fn part_assignment(
    track: &str,
    clip: &MediaClip,
    kind: &str,
    time_offset: f64,
    onset: f64,
) -> Value {
    let timeline_start = (time_offset - onset).max(0.0);
    let source_start = (onset - time_offset).max(0.0);
    json!({
        "track": track,
        "path": path_string(&clip.path),
        "kind": kind,
        "time_offset": time_offset,
        "timeline_start": timeline_start,
        "source_start": source_start,
        "duration": (clip.duration_secs - source_start).max(0.0)
    })
}

fn take_duration(cameras: &[MediaClip], recorders: &[MediaClip], take: &BuiltTake) -> f64 {
    let mut end: f64 = 0.0;
    for camera_idx in &take.cameras {
        let offset = *take.camera_offsets.get(camera_idx).unwrap_or(&0.0);
        end = end.max(offset + cameras[*camera_idx].duration_secs - take.onset_seconds);
    }
    for recorder_idx in &take.recorders {
        let offset = *take.recorder_offsets.get(recorder_idx).unwrap_or(&0.0);
        end = end.max(offset + recorders[*recorder_idx].duration_secs - take.onset_seconds);
    }
    end.max(0.04)
}

fn place_clip(
    track: &mut Vec<Value>,
    clip: &MediaClip,
    take_start: f64,
    onset: f64,
    clip_offset: f64,
    take_duration: f64,
    rate: f64,
) {
    let timeline_start = take_start + (clip_offset - onset).max(0.0);
    let source_start = (onset - clip_offset).max(0.0);
    if source_start >= clip.duration_secs {
        return;
    }
    let available = clip.duration_secs - source_start;
    let lead = timeline_start - track_duration(track, rate);
    if lead > 0.000_5 {
        track.push(gap(lead, rate));
    }
    let duration = available.min((take_start + take_duration - timeline_start).max(0.0));
    if duration <= 0.000_5 {
        return;
    }
    track.push(otio_clip(clip, source_start, duration, rate));
    let filled = track_duration(track, rate);
    let take_end = take_start + take_duration;
    if take_end - filled > 0.000_5 {
        track.push(gap(take_end - filled, rate));
    }
}

fn track_duration(children: &[Value], rate: f64) -> f64 {
    children
        .iter()
        .map(|child| {
            child["source_range"]["duration"]["value"]
                .as_f64()
                .unwrap_or(0.0)
                / child["source_range"]["duration"]["rate"]
                    .as_f64()
                    .unwrap_or(rate)
        })
        .sum()
}

fn track(name: &str, kind: &str, children: Vec<Value>) -> Value {
    json!({
        "OTIO_SCHEMA": "Track.1",
        "metadata": {},
        "name": name,
        "source_range": null,
        "effects": [],
        "markers": [],
        "enabled": true,
        "children": children,
        "kind": kind
    })
}

fn gap(duration: f64, rate: f64) -> Value {
    json!({
        "OTIO_SCHEMA": "Gap.1",
        "metadata": {},
        "name": "",
        "source_range": {
            "OTIO_SCHEMA": "TimeRange.1",
            "duration": rational(duration, rate),
            "start_time": rational(0.0, rate)
        },
        "effects": [],
        "markers": [],
        "enabled": true
    })
}

fn otio_clip(clip: &MediaClip, source_start: f64, duration: f64, rate: f64) -> Value {
    json!({
        "OTIO_SCHEMA": "Clip.2",
        "metadata": {},
        "name": file_name(&clip.path),
        "source_range": {
            "OTIO_SCHEMA": "TimeRange.1",
            "duration": rational(duration, rate),
            "start_time": rational(source_start, rate)
        },
        "effects": [],
        "markers": [],
        "enabled": true,
        "media_references": {
            "DEFAULT_MEDIA": {
                "OTIO_SCHEMA": "ExternalReference.1",
                "metadata": {},
                "name": file_name(&clip.path),
                "available_range": {
                    "OTIO_SCHEMA": "TimeRange.1",
                    "duration": rational(clip.duration_secs, rate),
                    "start_time": rational(0.0, rate)
                },
                "available_image_bounds": null,
                "target_url": file_url(&clip.path)
            }
        },
        "active_media_reference_key": "DEFAULT_MEDIA"
    })
}

fn rational(seconds: f64, rate: f64) -> Value {
    json!({
        "OTIO_SCHEMA": "RationalTime.1",
        "rate": rate,
        "value": (seconds * rate).round()
    })
}

fn recorder_onset(path: &Path) -> Result<f64, String> {
    let ffmpeg = locate_tool("ffmpeg")?;
    let samples = decode_mono(&ffmpeg, path, DEFAULT_SAMPLE_RATE)?;
    Ok(first_onset(&samples, DEFAULT_SAMPLE_RATE))
}

pub(crate) fn first_onset(samples: &[f32], sample_rate: u32) -> f64 {
    if samples.is_empty() || sample_rate == 0 {
        return 0.0;
    }
    let window = ((sample_rate as f64) * ONSET_WINDOW_SECS).round().max(1.0) as usize;
    let mut rms = Vec::new();
    for chunk in samples.chunks(window) {
        let sum: f32 = chunk.iter().map(|sample| sample * sample).sum();
        rms.push((sum / chunk.len() as f32).sqrt());
    }
    if rms.is_empty() {
        return 0.0;
    }
    let mut ranked = rms.clone();
    ranked.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let floor = ranked[ranked.len() / 10].max(1.0e-6);
    let threshold = (floor * 4.0).max(floor + 0.01);
    for (index, value) in rms.iter().enumerate() {
        if *value > threshold {
            return index as f64 * window as f64 / sample_rate as f64;
        }
    }
    0.0
}

fn decode_mono(ffmpeg: &Path, path: &Path, sample_rate: u32) -> Result<Vec<f32>, String> {
    let mut command = Command::new(ffmpeg);
    command
        .args([
            "-v",
            "error",
            "-i",
        ])
        .arg(path)
        .args([
            "-vn",
            "-ac",
            "1",
            "-ar",
            &sample_rate.to_string(),
            "-f",
            "f32le",
            "-",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    hide_window(&mut command);
    let output = run_command(command, DECODE_TIMEOUT)
        .map_err(|error| format!("Could not decode {}: {error}", file_name(path)))?;
    if !output.status.success() {
        return Err(format!(
            "Could not decode {}: {}",
            file_name(path),
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    if output.stdout.len() % 4 != 0 {
        return Err(format!("Decoded audio from {} was truncated.", file_name(path)));
    }
    Ok(output
        .stdout
        .chunks_exact(4)
        .map(|chunk| f32::from_le_bytes(chunk.try_into().unwrap()))
        .collect())
}

struct ProbeInfo {
    duration_secs: f64,
    start_ns: Option<i128>,
    sample_rate: Option<u32>,
    frame_rate: Option<f64>,
}

fn probe_media(ffprobe: &Path, path: &Path) -> Result<ProbeInfo, String> {
    let mut command = Command::new(ffprobe);
    command
        .args([
            "-v",
            "error",
            "-show_entries",
            "format=duration:format_tags=creation_time,com.apple.quicktime.creationdate:stream=codec_type,sample_rate,avg_frame_rate,r_frame_rate,duration",
            "-of",
            "json",
            "-i",
        ])
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    hide_window(&mut command);
    let output = run_command(command, Duration::from_secs(30))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).into_owned());
    }
    let value: Value = serde_json::from_slice(&output.stdout).map_err(|error| error.to_string())?;
    let duration_secs = value["format"]["duration"]
        .as_str()
        .and_then(|text| text.parse().ok())
        .or_else(|| {
            value["streams"].as_array().and_then(|streams| {
                streams.iter().find_map(|stream| {
                    stream["duration"]
                        .as_str()
                        .and_then(|text| text.parse::<f64>().ok())
                })
            })
        })
        .unwrap_or(0.0);
    let start_ns = value["format"]["tags"]["com.apple.quicktime.creationdate"]
        .as_str()
        .and_then(parse_creation_time)
        .or_else(|| {
            value["format"]["tags"]["creation_time"]
                .as_str()
                .and_then(parse_creation_time)
        });
    let sample_rate = value["streams"].as_array().and_then(|streams| {
        streams.iter().find_map(|stream| {
            stream["sample_rate"]
                .as_str()
                .and_then(|text| text.parse().ok())
                .or_else(|| stream["sample_rate"].as_u64().map(|rate| rate as u32))
        })
    });
    let frame_rate = value["streams"].as_array().and_then(|streams| {
        streams.iter().find_map(|stream| {
            if stream["codec_type"].as_str() != Some("video") {
                return None;
            }
            parse_rate(stream["avg_frame_rate"].as_str())
                .or_else(|| parse_rate(stream["r_frame_rate"].as_str()))
        })
    });
    Ok(ProbeInfo {
        duration_secs,
        start_ns,
        sample_rate,
        frame_rate,
    })
}

fn parse_rate(value: Option<&str>) -> Option<f64> {
    let value = value?;
    let (num, den) = value.split_once('/')?;
    let num: f64 = num.parse().ok()?;
    let den: f64 = den.parse().ok()?;
    if den == 0.0 || num <= 0.0 {
        None
    } else {
        Some(num / den)
    }
}

fn parse_creation_time(value: &str) -> Option<i128> {
    crate::ingest::recording_metadata::parse_embedded_time(value).map(|stamp| stamp as i128)
}

fn parse_ns(value: Option<&str>) -> Option<i128> {
    value.and_then(|text| text.parse().ok())
}

fn parse_finder_json(stdout: &str) -> Result<OffsetMatch, String> {
    let json_text = stdout
        .lines()
        .rev()
        .find(|line| line.trim().starts_with('{'))
        .unwrap_or(stdout)
        .trim();
    let value: Value = serde_json::from_str(json_text)
        .map_err(|_| "Camera sync could not finish.".to_string())?;
    let time_offset = value["time_offset"]
        .as_f64()
        .ok_or("Camera sync could not finish.")?;
    let standard_score = value["standard_score"]
        .as_f64()
        .ok_or("Camera sync could not finish.")?;
    if !time_offset.is_finite() || !standard_score.is_finite() {
        return Err("Camera sync could not finish.".into());
    }
    Ok(OffsetMatch {
        time_offset,
        standard_score,
    })
}

const GENERIC_SYNC_FAILURE: &str = "Camera sync could not finish.";

pub(crate) fn prepare_runtime() {
    prepend_path(&bundled_bin_dirs());
}

fn locate_finder() -> Result<PathBuf, String> {
    locate_tool("audio-offset-finder").map_err(|_| GENERIC_SYNC_FAILURE.into())
}

fn public_sync_failure(error: String) -> String {
    let lower = error.to_ascii_lowercase();
    if lower.contains("bbc")
        || lower.contains("audio-offset-finder")
        || lower.contains("audio offset finder")
        || lower.contains("audio-offset finder")
    {
        GENERIC_SYNC_FAILURE.into()
    } else {
        error
    }
}

fn locate_tool(name: &str) -> Result<PathBuf, String> {
    if let Ok(explicit) = env::var(format!("PEPPER_{}", name.replace('-', "_").to_ascii_uppercase()))
    {
        let path = native_path(&explicit);
        if path.is_file() {
            return Ok(path);
        }
    }
    if cfg!(target_os = "macos") {
        if name == "ffmpeg" {
            if let Ok(path) = crate::media_tools::bundled_ffmpeg() {
                return Ok(path);
            }
        }
        if name == "ffprobe" {
            if let Ok(path) = crate::media_tools::bundled_ffprobe() {
                return Ok(path);
            }
        }
    }
    let mut names = vec![name.to_string()];
    if cfg!(windows) {
        names.push(format!("{name}.exe"));
        names.push(format!("{name}.cmd"));
    }
    for folder in bundled_bin_dirs() {
        for candidate in &names {
            let path = folder.join(candidate);
            if path.is_file() {
                return Ok(path);
            }
        }
    }
    if let Some(path) = search_path(&names) {
        return Ok(path);
    }
    for folder in extra_tool_dirs() {
        for candidate in &names {
            let path = folder.join(candidate);
            if path.is_file() {
                return Ok(path);
            }
        }
    }
    Err(format!("{name} was not found."))
}

fn bundled_bin_dirs() -> Vec<PathBuf> {
    if cfg!(windows) {
        return Vec::new();
    }
    let mut dirs = Vec::new();
    if let Ok(exe) = env::current_exe() {
        if let Some(parent) = exe.parent() {
            dirs.push(parent.join("resources/camera-sync/bin"));
            dirs.push(parent.join("../Resources/resources/camera-sync/bin"));
        }
    }
    dirs.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/camera-sync/bin"));
    dirs
}

fn prepend_path(dirs: &[PathBuf]) {
    let mut paths: Vec<PathBuf> = dirs.iter().filter(|dir| dir.is_dir()).cloned().collect();
    if paths.is_empty() {
        return;
    }
    if let Some(current) = env::var_os("PATH") {
        paths.extend(env::split_paths(&current));
    }
    if let Ok(joined) = env::join_paths(paths) {
        env::set_var("PATH", joined);
    }
}

fn search_path(names: &[String]) -> Option<PathBuf> {
    let path = env::var_os("PATH")?;
    for folder in env::split_paths(&path) {
        for name in names {
            let candidate = folder.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

fn extra_tool_dirs() -> Vec<PathBuf> {
    let mut dirs = vec![
        PathBuf::from("/usr/local/bin"),
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/usr/bin"),
    ];
    if let Some(home) = env::var_os("HOME").or_else(|| env::var_os("USERPROFILE")) {
        let home = PathBuf::from(home);
        dirs.push(home.join(".local/bin"));
        dirs.push(home.join("AppData/Roaming/Python/Scripts"));
        dirs.push(home.join("AppData/Local/Programs/Python/Scripts"));
    }
    dirs
}

fn run_command(mut command: Command, timeout: Duration) -> Result<std::process::Output, String> {
    let mut child = command.spawn().map_err(|error| error.to_string())?;
    let mut stdout = child.stdout.take();
    let mut stderr = child.stderr.take();
    let stdout_handle = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        if let Some(pipe) = stdout.as_mut() {
            let _ = std::io::Read::read_to_end(pipe, &mut bytes);
        }
        bytes
    });
    let stderr_handle = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        if let Some(pipe) = stderr.as_mut() {
            let _ = std::io::Read::read_to_end(pipe, &mut bytes);
        }
        bytes
    });
    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if started.elapsed() > timeout => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("The media tool timed out.".into());
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(40)),
            Err(error) => return Err(error.to_string()),
        }
    };
    Ok(std::process::Output {
        status,
        stdout: stdout_handle.join().unwrap_or_default(),
        stderr: stderr_handle.join().unwrap_or_default(),
    })
}

fn hide_window(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let _ = command;
}

fn native_path(value: &str) -> PathBuf {
    #[cfg(windows)]
    {
        PathBuf::from(value.replace('/', "\\"))
    }
    #[cfg(not(windows))]
    {
        PathBuf::from(value.replace('\\', "/"))
    }
}

fn path_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| path_string(path))
}

fn file_url(path: &Path) -> String {
    let raw = path_string(path).replace('\\', "/");
    let encoded = encode_url_path(&raw);
    if encoded.starts_with("//") {
        format!("file:{encoded}")
    } else if encoded.chars().nth(1) == Some(':') {
        format!("file:///{encoded}")
    } else if encoded.starts_with('/') {
        format!("file://{encoded}")
    } else {
        format!("file:///{encoded}")
    }
}

fn encode_url_path(path: &str) -> String {
    let mut out = String::new();
    for byte in path.as_bytes() {
        match *byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'/' | b':' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*byte as char)
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

fn find(parent: &mut HashMap<String, String>, key: &str) -> String {
    let current = parent
        .entry(key.to_string())
        .or_insert_with(|| key.to_string())
        .clone();
    if current == key {
        current
    } else {
        let root = find(parent, &current);
        parent.insert(key.to_string(), root.clone());
        root
    }
}

fn union(parent: &mut HashMap<String, String>, left: &str, right: &str) {
    let a = find(parent, left);
    let b = find(parent, right);
    if a != b {
        parent.insert(a, b);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct FakeFinder {
        scores: HashMap<(String, String), OffsetMatch>,
        missing: bool,
    }

    impl OffsetFinder for FakeFinder {
        fn find_offset(&self, camera: &Path, recorder: &Path) -> Result<OffsetMatch, String> {
            if self.missing {
                return Err("Camera sync could not finish.".into());
            }
            self.scores
                .get(&(file_name(camera), file_name(recorder)))
                .cloned()
                .ok_or_else(|| "no fake match".into())
        }
    }

    fn clip(name: &str, kind: ClipKind, start: i128, duration: f64) -> MediaClip {
        MediaClip {
            path: PathBuf::from(name),
            kind,
            start_ns: Some(start),
            duration_secs: duration,
            sample_rate: 48_000,
            frame_rate: 25.0,
        }
    }

    #[test]
    fn timestamp_overlap_is_only_a_suggestion() {
        let cameras = vec![clip("cam.mp4", ClipKind::Camera, 0, 10.0)];
        let recorders = vec![
            clip("rec.wav", ClipKind::Recorder, 5_000_000_000, 10.0),
            clip("late.wav", ClipKind::Recorder, 40_000_000_000, 5.0),
        ];
        let pairs = suggest_pairs(&cameras, &recorders);
        assert_eq!(pairs, vec![(0, 0, true)]);
    }

    #[test]
    fn missing_timestamps_still_suggest_waveform_checks() {
        let mut camera = clip("cam.mp4", ClipKind::Camera, 0, 10.0);
        camera.start_ns = None;
        let recorders = vec![clip("rec.wav", ClipKind::Recorder, 0, 10.0)];
        assert_eq!(suggest_pairs(&[camera], &recorders), vec![(0, 0, false)]);
    }

    #[test]
    fn score_thresholds_match_the_bbc_guidance() {
        assert!(4.9 < SCORE_REJECT);
        assert!(SCORE_REJECT <= 5.0 && 5.0 <= SCORE_WARN);
        assert!(10.1 > SCORE_WARN);
    }

    #[test]
    fn parses_finder_json_and_rejects_invented_values() {
        let parsed = parse_finder_json("{\"time_offset\": 1.25, \"standard_score\": 18.2}").unwrap();
        assert_eq!(parsed.time_offset, 1.25);
        assert_eq!(parsed.standard_score, 18.2);
        assert!(parse_finder_json("not json").is_err());
    }

    #[test]
    fn onset_is_the_first_noise_floor_crossing() {
        let mut samples = vec![0.0001; 48_000];
        samples.extend(vec![0.4; 48_000]);
        let onset = first_onset(&samples, 48_000);
        assert!((onset - 1.0).abs() < 0.03, "onset was {onset}");
    }

    #[test]
    fn file_urls_accept_both_path_styles() {
        assert_eq!(
            file_url(Path::new("/Volumes/NAS/Client/A Cam.mp4")),
            "file:///Volumes/NAS/Client/A%20Cam.mp4"
        );
        assert_eq!(
            file_url(Path::new("C:/Shows/Client/A Cam.mp4")),
            "file:///C:/Shows/Client/A%20Cam.mp4"
        );
        assert_eq!(
            native_path(r"C:\Shows\Client"),
            native_path("C:/Shows/Client")
        );
    }

    #[test]
    fn otio_trims_before_onset_and_places_the_camera() {
        let cameras = vec![clip("/media/cam.mp4", ClipKind::Camera, 0, 8.0)];
        let recorders = vec![clip("/media/rec.wav", ClipKind::Recorder, 0, 10.0)];
        let take = BuiltTake {
            name: "Take 1".into(),
            reference: 0,
            onset_seconds: 1.0,
            cameras: vec![0],
            recorders: vec![0],
            camera_offsets: HashMap::from([(0, 1.5)]),
            recorder_offsets: HashMap::from([(0, 0.0)]),
            frame_rate: 25.0,
        };
        let timeline = build_timeline("Guest", &cameras, &recorders, &[take]);
        assert_eq!(timeline["OTIO_SCHEMA"], "Timeline.1");
        let tracks = timeline["tracks"]["children"].as_array().unwrap();
        assert_eq!(tracks.len(), 2);
        assert_eq!(tracks[0]["kind"], "Video");
        assert_eq!(tracks[1]["kind"], "Audio");
        let video = tracks[0]["children"].as_array().unwrap();
        assert_eq!(video[0]["OTIO_SCHEMA"], "Gap.1");
        assert_eq!(video[1]["OTIO_SCHEMA"], "Clip.2");
        assert_eq!(video[1]["source_range"]["start_time"]["value"], 0.0);
        let audio = tracks[1]["children"].as_array().unwrap();
        assert_eq!(audio[0]["OTIO_SCHEMA"], "Clip.2");
        assert_eq!(audio[0]["source_range"]["start_time"]["value"], 25.0);
        assert!(timeline.to_string().contains("file:///media/cam.mp4"));
        assert!(!timeline.to_string().contains("Transition"));
        assert!(!timeline.to_string().contains("Effect"));
        let parts = timeline["metadata"]["pepper"]["parts"].as_array().unwrap();
        assert_eq!(parts.len(), 2);
        assert_eq!(parts[0]["track"], "V1");
        assert_eq!(parts[1]["track"], "A1");
        assert_eq!(parts[0]["time_offset"], 1.5);
    }

    #[test]
    fn otio_keeps_each_angle_and_sequential_audio_on_its_own_track() {
        let cameras = vec![
            clip("/media/a.mp4", ClipKind::Camera, 0, 8.0),
            clip("/media/b.mp4", ClipKind::Camera, 0, 8.0),
        ];
        let recorders = vec![
            clip("/media/part-a.wav", ClipKind::Recorder, 0, 4.0),
            clip("/media/part-b.wav", ClipKind::Recorder, 0, 4.0),
        ];
        let take = BuiltTake {
            name: "Take 1".into(),
            reference: 0,
            onset_seconds: 0.0,
            cameras: vec![0, 1],
            recorders: vec![0, 1],
            camera_offsets: HashMap::from([(0, 0.0), (1, 0.2)]),
            recorder_offsets: HashMap::from([(0, 0.0), (1, 4.0)]),
            frame_rate: 25.0,
        };
        let timeline = build_timeline("Guest", &cameras, &recorders, &[take]);
        let tracks = timeline["tracks"]["children"].as_array().unwrap();
        assert_eq!(tracks.len(), 4);
        assert_eq!(tracks[0]["name"], "V1");
        assert_eq!(tracks[1]["name"], "V2");
        assert_eq!(tracks[2]["name"], "A1");
        assert_eq!(tracks[3]["name"], "A2");
        let parts = timeline["metadata"]["pepper"]["parts"].as_array().unwrap();
        assert_eq!(parts.len(), 4);
        let later = parts
            .iter()
            .find(|part| part["path"] == "/media/part-b.wav")
            .unwrap();
        assert_eq!(later["track"], "A2");
        assert_eq!(later["time_offset"], 4.0);
        assert_eq!(later["timeline_start"], 4.0);
        let angle = parts
            .iter()
            .find(|part| part["path"] == "/media/b.mp4")
            .unwrap();
        assert_eq!(angle["track"], "V2");
        assert_eq!(angle["time_offset"], 0.2);
    }

    #[test]
    fn missing_finder_fails_without_inventing_an_offset() {
        let error = locate_tool("pepper-missing-audio-offset-finder").unwrap_err();
        assert!(error.contains("was not found"));
        let finder = FakeFinder {
            scores: HashMap::new(),
            missing: true,
        };
        let message = finder
            .find_offset(Path::new("cam.mp4"), Path::new("rec.wav"))
            .unwrap_err();
        assert_eq!(message, "Camera sync could not finish.");
        assert!(!message.to_ascii_lowercase().contains("bbc"));
        assert_eq!(
            public_sync_failure(
                "BBC audio-offset-finder is not installed. Install it and ensure `audio-offset-finder` is on PATH.".into()
            ),
            "Camera sync could not finish."
        );
    }

    #[test]
    fn setup_helper_is_detected_when_bundled() {
        prepare_runtime();
        let bundled = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/camera-sync/bin/audio-offset-finder");
        if !bundled.is_file() {
            return;
        }
        let python_root = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/camera-sync/python/audio_offset_finder");
        if !python_root.is_dir() {
            return;
        }
        let found = locate_finder().expect("bundled camera-sync helper");
        assert!(found.is_file(), "{}", found.display());
    }

    #[test]
    fn writes_otio_beside_the_premiere_template_without_replacing_it() {
        let temp = tempfile::tempdir().unwrap();
        let client = temp.path().join("Guest_PRODUCT");
        let edit = client.join("02_EDIT");
        fs::create_dir_all(client.join("01_MEDIA/020_VIDEO_RAW")).unwrap();
        fs::create_dir_all(client.join("01_MEDIA/040_AUDIO_RAW")).unwrap();
        fs::create_dir_all(&edit).unwrap();
        fs::write(edit.join("Guest.prproj"), b"template").unwrap();
        let cameras = vec![MediaClip {
            path: client.join("01_MEDIA/020_VIDEO_RAW/cam.mp4"),
            kind: ClipKind::Camera,
            start_ns: Some(0),
            duration_secs: 4.0,
            sample_rate: 48_000,
            frame_rate: 25.0,
        }];
        let recorders = vec![MediaClip {
            path: client.join("01_MEDIA/040_AUDIO_RAW/rec.wav"),
            kind: ClipKind::Recorder,
            start_ns: Some(0),
            duration_secs: 5.0,
            sample_rate: 48_000,
            frame_rate: 25.0,
        }];
        let take = BuiltTake {
            name: "Take 1".into(),
            reference: 0,
            onset_seconds: 0.5,
            cameras: vec![0],
            recorders: vec![0],
            camera_offsets: HashMap::from([(0, 0.25)]),
            recorder_offsets: HashMap::from([(0, 0.0)]),
            frame_rate: 25.0,
        };
        let path = write_otio(&client, &edit, &cameras, &recorders, &[take]).unwrap();
        assert!(path.ends_with("Guest_PRODUCT_synced.otio"));
        assert_eq!(fs::read(edit.join("Guest.prproj")).unwrap(), b"template");
        let written: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(written["OTIO_SCHEMA"], "Timeline.1");
        let again = unique_otio_path(&edit, "Guest_PRODUCT");
        assert!(again.ends_with("Guest_PRODUCT_synced__2.otio"));
    }

    #[test]
    fn live_finder_confirms_a_known_offset_when_installed() {
        let Ok(program) = locate_finder() else {
            return;
        };
        if locate_tool("ffmpeg").is_err() {
            return;
        }
        let temp = tempfile::tempdir().unwrap();
        let camera = temp.path().join("camera.wav");
        let recorder = temp.path().join("recorder.wav");
        let ffmpeg = locate_tool("ffmpeg").unwrap();
        let status = Command::new(&ffmpeg)
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                "anoisesrc=color=pink:duration=3:sample_rate=16000",
                "-ac",
                "1",
            ])
            .arg(&camera)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
        let status = Command::new(&ffmpeg)
            .args(["-y", "-i"])
            .arg(&camera)
            .args(["-af", "adelay=1500,apad=pad_dur=1"])
            .arg(&recorder)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
        let found = CliFinder { program }
            .find_offset(&camera, &recorder)
            .unwrap();
        assert!(
            (found.time_offset - 1.5).abs() < 0.05,
            "offset {}",
            found.time_offset
        );
        assert!(found.standard_score > 5.0, "score {}", found.standard_score);
    }

    #[test]
    fn sync_client_uses_waveform_confirmation_and_keeps_the_template() {
        if locate_tool("ffmpeg").is_err() || locate_tool("ffprobe").is_err() {
            return;
        }
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("Show");
        let client = project.join("Guest_PRODUCT");
        fs::create_dir_all(client.join("01_MEDIA/020_VIDEO_RAW")).unwrap();
        fs::create_dir_all(client.join("01_MEDIA/040_AUDIO_RAW")).unwrap();
        fs::create_dir_all(client.join("02_EDIT")).unwrap();
        fs::write(client.join("02_EDIT/Guest.prproj"), b"keep-me").unwrap();
        let camera = client.join("01_MEDIA/020_VIDEO_RAW/cam.mov");
        let recorder = client.join("01_MEDIA/040_AUDIO_RAW/rec.wav");
        write_camera_fixture(&camera);
        write_recorder_fixture(&recorder);
        let finder = FakeFinder {
            scores: HashMap::from([(
                ("cam.mov".into(), "rec.wav".into()),
                OffsetMatch {
                    time_offset: 0.4,
                    standard_score: 16.0,
                },
            )]),
            missing: false,
        };
        let report = sync_client(&project, &client, &finder).unwrap();
        assert_eq!(report.pairs.len(), 1);
        assert!(report.pairs[0].reference_track.ends_with("rec.wav"));
        assert!(report.otio_path.is_some());
        assert_eq!(
            fs::read(client.join("02_EDIT/Guest.prproj")).unwrap(),
            b"keep-me"
        );
        assert!(report.warnings.is_empty());
        assert!(report.tracks.iter().any(|track| track.kind == "video"));
    }

    #[test]
    fn chosen_anchor_is_the_file_other_media_sync_to() {
        if locate_tool("ffmpeg").is_err() || locate_tool("ffprobe").is_err() {
            return;
        }
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("Show");
        let client = project.join("Guest_PRODUCT");
        fs::create_dir_all(client.join("01_MEDIA/020_VIDEO_RAW")).unwrap();
        fs::create_dir_all(client.join("01_MEDIA/040_AUDIO_RAW")).unwrap();
        fs::create_dir_all(client.join("02_EDIT")).unwrap();
        let camera = client.join("01_MEDIA/020_VIDEO_RAW/cam.mov");
        let recorder = client.join("01_MEDIA/040_AUDIO_RAW/rec.wav");
        let other = client.join("01_MEDIA/040_AUDIO_RAW/scratch.wav");
        write_camera_fixture(&camera);
        write_recorder_fixture(&recorder);
        write_recorder_fixture(&other);
        let finder = FakeFinder {
            scores: HashMap::from([
                (
                    ("cam.mov".into(), "rec.wav".into()),
                    OffsetMatch {
                        time_offset: 0.4,
                        standard_score: 16.0,
                    },
                ),
                (
                    ("scratch.wav".into(), "rec.wav".into()),
                    OffsetMatch {
                        time_offset: 0.1,
                        standard_score: 14.0,
                    },
                ),
                (
                    ("cam.mov".into(), "scratch.wav".into()),
                    OffsetMatch {
                        time_offset: 1.2,
                        standard_score: 15.0,
                    },
                ),
                (
                    ("rec.wav".into(), "scratch.wav".into()),
                    OffsetMatch {
                        time_offset: -0.1,
                        standard_score: 14.0,
                    },
                ),
            ]),
            missing: false,
        };
        let report = sync_client_to_anchor(&project, &client, &recorder, &finder).unwrap();
        assert_eq!(
            report.anchor_path.as_deref().map(file_name_from_report),
            Some("rec.wav".into())
        );
        let camera_track = report
            .tracks
            .iter()
            .find(|track| track.path.ends_with("cam.mov"))
            .unwrap();
        assert!((camera_track.time_offset - 0.4).abs() < f64::EPSILON);
        let rematch = sync_client_to_anchor(&project, &client, &other, &finder).unwrap();
        let rematched = rematch
            .tracks
            .iter()
            .find(|track| track.path.ends_with("cam.mov"))
            .unwrap();
        assert!((rematched.time_offset - 1.2).abs() < f64::EPSILON);
        assert!(rematch
            .tracks
            .iter()
            .any(|track| track.path.ends_with("scratch.wav") && track.time_offset == 0.0));
    }

    fn file_name_from_report(path: &str) -> String {
        Path::new(path)
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_else(|| path.to_string())
    }

    #[test]
    fn audio_only_anchor_sync_writes_and_reloads_otio() {
        if locate_tool("ffmpeg").is_err() || locate_tool("ffprobe").is_err() {
            return;
        }
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("Show");
        let client = project.join("Guest_PRODUCT");
        fs::create_dir_all(client.join("01_MEDIA/040_AUDIO_RAW")).unwrap();
        fs::create_dir_all(client.join("02_EDIT")).unwrap();
        let host = client.join("01_MEDIA/040_AUDIO_RAW/host.wav");
        let guest = client.join("01_MEDIA/040_AUDIO_RAW/guest.wav");
        let scratch = client.join("01_MEDIA/040_AUDIO_RAW/scratch.wav");
        write_score_wav(&host, 11, 0);
        write_score_wav(&guest, 11, 250);
        write_score_wav(&scratch, 99, 0);
        let finder = FakeFinder {
            scores: HashMap::from([
                (
                    ("guest.wav".into(), "host.wav".into()),
                    OffsetMatch {
                        time_offset: 0.25,
                        standard_score: 14.0,
                    },
                ),
                (
                    ("scratch.wav".into(), "host.wav".into()),
                    OffsetMatch {
                        time_offset: 0.1,
                        standard_score: 3.1,
                    },
                ),
            ]),
            missing: false,
        };
        let report = sync_client_to_anchor(&project, &client, &host, &finder).unwrap();
        assert_eq!(report.tracks.len(), 2);
        assert!(report.tracks.iter().all(|track| track.kind == "audio"));
        assert!(report
            .rejected
            .iter()
            .any(|item| item.camera.ends_with("scratch.wav")));
        let otio = report.otio_path.clone().expect("audio-only OTIO");
        let written: Value = serde_json::from_slice(&fs::read(&otio).unwrap()).unwrap();
        let tracks = written["tracks"]["children"].as_array().unwrap();
        assert_eq!(tracks.len(), 2);
        assert!(tracks.iter().all(|track| track["kind"] == "Audio"));
        let loaded = load_sync_timeline(&project, &client).unwrap().unwrap();
        assert_eq!(loaded.tracks.len(), 2);
        assert_eq!(loaded.otio_path.as_deref(), Some(otio.as_str()));
        let guest_track = loaded
            .tracks
            .iter()
            .find(|track| track.path.ends_with("guest.wav"))
            .unwrap();
        assert!((guest_track.time_offset - 0.25).abs() < f64::EPSILON);
    }

    #[test]
    fn loaded_timeline_drops_tracks_the_matcher_rejects() {
        if locate_tool("ffmpeg").is_err() || locate_tool("ffprobe").is_err() {
            return;
        }
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("Show");
        let client = project.join("Guest_PRODUCT");
        fs::create_dir_all(client.join("01_MEDIA/040_AUDIO_RAW")).unwrap();
        fs::create_dir_all(client.join("02_EDIT")).unwrap();
        let host = client.join("01_MEDIA/040_AUDIO_RAW/host.wav");
        let guest = client.join("01_MEDIA/040_AUDIO_RAW/guest.wav");
        let mock = client.join("01_MEDIA/040_AUDIO_RAW/mock.wav");
        write_score_wav(&host, 11, 0);
        write_score_wav(&guest, 11, 250);
        write_score_wav(&mock, 99, 0);
        let cameras: Vec<MediaClip> = Vec::new();
        let recorders = attach_timing(
            &project,
            vec![
                clip_from_track(&host, "audio"),
                clip_from_track(&guest, "audio"),
                clip_from_track(&mock, "audio"),
            ],
        )
        .unwrap();
        let take = BuiltTake {
            name: "Take 1".into(),
            reference: 0,
            onset_seconds: 0.0,
            cameras: Vec::new(),
            recorders: vec![0, 1, 2],
            camera_offsets: HashMap::new(),
            recorder_offsets: HashMap::from([(0, 0.0), (1, 0.25), (2, -0.4)]),
            frame_rate: 25.0,
        };
        write_otio(&client, &client.join("02_EDIT"), &cameras, &recorders, &[take]).unwrap();
        let loaded = load_sync_timeline(&project, &client).unwrap().unwrap();
        assert!(loaded.tracks.iter().any(|track| track.path.ends_with("host.wav")));
        assert!(loaded.tracks.iter().any(|track| track.path.ends_with("guest.wav")));
        assert!(!loaded.tracks.iter().any(|track| track.path.ends_with("mock.wav")));
        assert!(loaded
            .rejected
            .iter()
            .any(|item| item.camera.ends_with("mock.wav")));
    }

    #[test]
    fn cleaned_wav_replaces_the_raw_recorder_on_the_timeline() {
        if locate_tool("ffmpeg").is_err() || locate_tool("ffprobe").is_err() {
            return;
        }
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("Show");
        let client = project.join("Guest_PRODUCT");
        fs::create_dir_all(client.join("01_MEDIA/040_AUDIO_RAW")).unwrap();
        fs::create_dir_all(client.join("01_MEDIA/030_AUDIO_CLEAN")).unwrap();
        fs::create_dir_all(client.join("02_EDIT")).unwrap();
        let host = client.join("01_MEDIA/040_AUDIO_RAW/host.wav");
        let guest = client.join("01_MEDIA/040_AUDIO_RAW/guest.wav");
        let clean_host = client.join("01_MEDIA/030_AUDIO_CLEAN/CLEAN_host.wav");
        let clean_guest = client.join("01_MEDIA/030_AUDIO_CLEAN/CLEAN_guest.wav");
        write_recorder_fixture(&host);
        write_recorder_fixture(&guest);
        write_recorder_fixture(&clean_host);
        write_recorder_fixture(&clean_guest);
        let finder = FakeFinder {
            scores: HashMap::from([(
                ("CLEAN_guest.wav".into(), "CLEAN_host.wav".into()),
                OffsetMatch {
                    time_offset: 0.2,
                    standard_score: 15.0,
                },
            )]),
            missing: false,
        };
        let report = sync_client_to_anchor(&project, &client, &host, &finder).unwrap();
        assert!(report
            .anchor_path
            .as_deref()
            .is_some_and(|path| path.ends_with("CLEAN_host.wav")));
        assert!(report
            .tracks
            .iter()
            .any(|track| track.path.ends_with("CLEAN_guest.wav")));
        assert!(!report
            .tracks
            .iter()
            .any(|track| track.path.ends_with("/host.wav") || track.path.ends_with("\\host.wav")));
        assert!(report.otio_path.is_some());
    }

    #[test]
    fn low_score_rejects_and_mid_score_warns() {
        if locate_tool("ffmpeg").is_err() || locate_tool("ffprobe").is_err() {
            return;
        }
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("Show");
        let client = project.join("Guest_PRODUCT");
        fs::create_dir_all(client.join("01_MEDIA/020_VIDEO_RAW")).unwrap();
        fs::create_dir_all(client.join("01_MEDIA/040_AUDIO_RAW")).unwrap();
        fs::create_dir_all(client.join("02_EDIT")).unwrap();
        write_camera_fixture(&client.join("01_MEDIA/020_VIDEO_RAW/cam.mov"));
        write_recorder_fixture(&client.join("01_MEDIA/040_AUDIO_RAW/rec.wav"));
        let reject = FakeFinder {
            scores: HashMap::from([(
                ("cam.mov".into(), "rec.wav".into()),
                OffsetMatch {
                    time_offset: 0.2,
                    standard_score: 3.2,
                },
            )]),
            missing: false,
        };
        let rejected = sync_client(&project, &client, &reject).unwrap();
        assert!(rejected.pairs.is_empty());
        assert_eq!(rejected.rejected.len(), 1);
        assert!(rejected.otio_path.is_none());

        let warn = FakeFinder {
            scores: HashMap::from([(
                ("cam.mov".into(), "rec.wav".into()),
                OffsetMatch {
                    time_offset: 0.2,
                    standard_score: 7.5,
                },
            )]),
            missing: false,
        };
        let warned = sync_client(&project, &client, &warn).unwrap();
        assert_eq!(warned.pairs.len(), 1);
        assert_eq!(warned.warnings.len(), 1);
        assert_eq!(warned.warnings[0].reference, warned.pairs[0].reference_track);
        assert_eq!(warned.warnings[0].samples, warned.pairs[0].sample_offset);
    }

    #[test]
    fn sequential_audio_and_second_angle_stay_on_separate_tracks() {
        if locate_tool("ffmpeg").is_err() || locate_tool("ffprobe").is_err() {
            return;
        }
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("Show");
        let client = project.join("Guest_PRODUCT");
        fs::create_dir_all(client.join("01_MEDIA/020_VIDEO_RAW")).unwrap();
        fs::create_dir_all(client.join("01_MEDIA/040_AUDIO_RAW")).unwrap();
        fs::create_dir_all(client.join("02_EDIT")).unwrap();
        write_camera_fixture(&client.join("01_MEDIA/020_VIDEO_RAW/a_cam.mov"));
        write_camera_fixture(&client.join("01_MEDIA/020_VIDEO_RAW/b_cam.mov"));
        write_recorder_fixture(&client.join("01_MEDIA/040_AUDIO_RAW/part_a.wav"));
        write_recorder_fixture(&client.join("01_MEDIA/040_AUDIO_RAW/part_b.wav"));
        let finder = FakeFinder {
            scores: HashMap::from([
                (
                    ("a_cam.mov".into(), "part_a.wav".into()),
                    OffsetMatch {
                        time_offset: 0.0,
                        standard_score: 16.0,
                    },
                ),
                (
                    ("a_cam.mov".into(), "part_b.wav".into()),
                    OffsetMatch {
                        time_offset: 2.0,
                        standard_score: 15.0,
                    },
                ),
                (
                    ("b_cam.mov".into(), "part_a.wav".into()),
                    OffsetMatch {
                        time_offset: 0.1,
                        standard_score: 14.0,
                    },
                ),
                (
                    ("b_cam.mov".into(), "part_b.wav".into()),
                    OffsetMatch {
                        time_offset: 2.1,
                        standard_score: 14.5,
                    },
                ),
            ]),
            missing: false,
        };
        let report = sync_client(&project, &client, &finder).unwrap();
        assert_eq!(report.pairs.len(), 4);
        assert_eq!(report.tracks.len(), 4);
        let part_b = report
            .tracks
            .iter()
            .find(|track| track.path.ends_with("part_b.wav"))
            .unwrap();
        assert!((part_b.time_offset + 2.0).abs() < 1.0e-9);
        let angle = report
            .tracks
            .iter()
            .find(|track| track.path.ends_with("b_cam.mov"))
            .unwrap();
        assert!((angle.time_offset - 0.1).abs() < 1.0e-9);
        let written: Value =
            serde_json::from_slice(&fs::read(report.otio_path.unwrap()).unwrap()).unwrap();
        let tracks = written["tracks"]["children"].as_array().unwrap();
        assert_eq!(tracks.len(), 4);
        let parts = written["metadata"]["pepper"]["parts"].as_array().unwrap();
        assert_eq!(parts.len(), 4);
        assert!(parts.iter().any(|part| part["track"] == "V2"));
        assert!(parts.iter().any(|part| part["track"] == "A2"));
    }

    #[test]
    fn anchor_sync_matches_each_angle_and_audio_part() {
        if locate_tool("ffmpeg").is_err() || locate_tool("ffprobe").is_err() {
            return;
        }
        let _guard = super::matcher::CACHE_TEST
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        super::matcher::clear_waveform_cache();
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("Show");
        let client = project.join("Guest_PRODUCT");
        fs::create_dir_all(client.join("01_MEDIA/020_VIDEO_RAW")).unwrap();
        fs::create_dir_all(client.join("01_MEDIA/040_AUDIO_RAW")).unwrap();
        fs::create_dir_all(client.join("02_EDIT")).unwrap();
        let anchor = client.join("01_MEDIA/020_VIDEO_RAW/a_cam.mov");
        let other = client.join("01_MEDIA/020_VIDEO_RAW/b_cam.mov");
        let part_a = client.join("01_MEDIA/040_AUDIO_RAW/part_a.wav");
        let part_b = client.join("01_MEDIA/040_AUDIO_RAW/part_b.wav");
        write_sequential_camera(&anchor);
        write_sequential_camera(&other);
        write_part(&part_a, 0);
        write_part(&part_b, 2);
        let report = sync_client_to_anchor(
            &project,
            &client,
            &anchor,
            &super::matcher::CachedFinder::production(),
        )
        .unwrap();
        assert_eq!(report.tracks.len(), 4);
        let angle = report
            .tracks
            .iter()
            .find(|track| track.path.ends_with("b_cam.mov"))
            .unwrap();
        assert!(angle.time_offset.abs() < 0.08, "angle {}", angle.time_offset);
        let first = report
            .tracks
            .iter()
            .find(|track| track.path.ends_with("part_a.wav"))
            .unwrap();
        let second = report
            .tracks
            .iter()
            .find(|track| track.path.ends_with("part_b.wav"))
            .unwrap();
        assert!(first.time_offset.abs() < 0.08, "part a {}", first.time_offset);
        assert!(
            (second.time_offset - 2.0).abs() < 0.08,
            "part b {}",
            second.time_offset
        );
        let written: Value =
            serde_json::from_slice(&fs::read(report.otio_path.unwrap()).unwrap()).unwrap();
        let tracks = written["tracks"]["children"].as_array().unwrap();
        assert_eq!(tracks.iter().filter(|track| track["kind"] == "Video").count(), 2);
        assert_eq!(tracks.iter().filter(|track| track["kind"] == "Audio").count(), 2);
        let parts = written["metadata"]["pepper"]["parts"].as_array().unwrap();
        assert_eq!(parts.len(), 4);
    }

    fn write_sequential_camera(path: &Path) {
        let ffmpeg = locate_tool("ffmpeg").unwrap();
        let status = Command::new(ffmpeg)
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                "color=c=black:s=160x90:d=4:r=25",
                "-f",
                "lavfi",
                "-i",
                "anoisesrc=color=pink:duration=2:sample_rate=48000:seed=1",
                "-f",
                "lavfi",
                "-i",
                "anoisesrc=color=pink:duration=2:sample_rate=48000:seed=2",
                "-filter_complex",
                "[1][2]concat=n=2:v=0:a=1[a]",
                "-map",
                "0:v",
                "-map",
                "[a]",
                "-shortest",
                "-c:v",
                "mpeg4",
                "-c:a",
                "aac",
            ])
            .arg(path)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
    }

    fn write_part(path: &Path, seed_offset: u32) {
        let ffmpeg = locate_tool("ffmpeg").unwrap();
        let seed = if seed_offset == 0 { 1 } else { 2 };
        let status = Command::new(ffmpeg)
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                &format!("anoisesrc=color=pink:duration=2:sample_rate=48000:seed={seed}"),
            ])
            .arg(path)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
    }

    fn write_camera_fixture(path: &Path) {
        let ffmpeg = locate_tool("ffmpeg").unwrap();
        let status = Command::new(ffmpeg)
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                "color=c=black:s=160x90:d=2:r=25",
                "-f",
                "lavfi",
                "-i",
                "anoisesrc=color=pink:duration=2:sample_rate=48000",
                "-shortest",
                "-c:v",
                "mpeg4",
                "-c:a",
                "aac",
            ])
            .arg(path)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
    }

    fn write_recorder_fixture(path: &Path) {
        let ffmpeg = locate_tool("ffmpeg").unwrap();
        let status = Command::new(ffmpeg)
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                "anullsrc=r=48000:cl=mono:d=0.4",
                "-f",
                "lavfi",
                "-i",
                "anoisesrc=color=pink:duration=2:sample_rate=48000",
                "-filter_complex",
                "[0][1]concat=n=2:v=0:a=1",
            ])
            .arg(path)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
    }

    fn write_score_wav(path: &Path, seed: u32, delay_ms: u32) {
        let ffmpeg = locate_tool("ffmpeg").unwrap();
        let source = format!("anoisesrc=color=pink:duration=3:sample_rate=16000:seed={seed}");
        let mut command = Command::new(ffmpeg);
        command.args(["-y", "-f", "lavfi", "-i", &source, "-ac", "1"]);
        if delay_ms > 0 {
            command.args(["-af", &format!("adelay={delay_ms},apad=pad_dur=1")]);
        }
        let status = command
            .arg(path)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
    }

    #[test]
    fn anchor_scoring_uses_cached_waveforms_and_stays_inside_one_client() {
        if locate_tool("ffmpeg").is_err() {
            return;
        }
        let _guard = super::matcher::CACHE_TEST
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        super::matcher::clear_waveform_cache();
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("Show");
        let north = project.join("North");
        let south = project.join("South");
        fs::create_dir_all(north.join("01_MEDIA/040_AUDIO_RAW")).unwrap();
        fs::create_dir_all(south.join("01_MEDIA/040_AUDIO_RAW")).unwrap();
        let host = north.join("01_MEDIA/040_AUDIO_RAW/host.wav");
        let guest = north.join("01_MEDIA/040_AUDIO_RAW/guest.wav");
        let other = north.join("01_MEDIA/040_AUDIO_RAW/other.wav");
        let foreign = south.join("01_MEDIA/040_AUDIO_RAW/south.wav");
        write_score_wav(&host, 1, 0);
        write_score_wav(&guest, 1, 800);
        write_score_wav(&other, 99, 0);
        write_score_wav(&foreign, 1, 0);
        let paths = vec![
            host.to_string_lossy().into_owned(),
            guest.to_string_lossy().into_owned(),
            other.to_string_lossy().into_owned(),
        ];
        let filled = fill_client_waveforms(&project, &north, &paths).unwrap();
        assert_eq!(filled.cached, 3);
        let before = super::matcher::decode_count();
        let report = score_client_anchors(
            &project,
            &north,
            &[
                AnchorScoreFile {
                    path: paths[0].clone(),
                    start_ns: Some("0".into()),
                    duration_secs: Some(3.0),
                },
                AnchorScoreFile {
                    path: paths[1].clone(),
                    start_ns: Some("800000000".into()),
                    duration_secs: Some(4.0),
                },
                AnchorScoreFile {
                    path: paths[2].clone(),
                    start_ns: None,
                    duration_secs: Some(3.0),
                },
            ],
        )
        .unwrap();
        assert_eq!(super::matcher::decode_count(), before);
        assert!(report.missing_waveforms.is_empty());
        let matched = report.pairs.iter().find(|pair| {
            (pair.left.ends_with("host.wav") && pair.right.ends_with("guest.wav"))
                || (pair.left.ends_with("guest.wav") && pair.right.ends_with("host.wav"))
        });
        let matched = matched.expect("host and guest should correlate from cache");
        assert!(
            matched.standard_score > 5.0,
            "aligned score {}",
            matched.standard_score
        );
        let mixed = score_client_anchors(
            &project,
            &north,
            &[AnchorScoreFile {
                path: foreign.to_string_lossy().into_owned(),
                start_ns: None,
                duration_secs: Some(3.0),
            }],
        );
        assert!(mixed.unwrap_err().contains("one client"));
    }

    fn client_layout(temp: &Path) -> (PathBuf, PathBuf) {
        let project = temp.join("Show");
        let client = project.join("Guest_PRODUCT");
        fs::create_dir_all(client.join("01_MEDIA/020_VIDEO_RAW")).unwrap();
        fs::create_dir_all(client.join("01_MEDIA/040_AUDIO_RAW")).unwrap();
        fs::create_dir_all(client.join("02_EDIT")).unwrap();
        (project, client)
    }

    fn write_seeded_wav(path: &Path, seed: u32, duration: &str) {
        let ffmpeg = locate_tool("ffmpeg").unwrap();
        let status = Command::new(ffmpeg)
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                &format!("anoisesrc=color=pink:duration={duration}:sample_rate=48000:seed={seed}"),
                "-ac",
                "1",
            ])
            .arg(path)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
    }

    fn write_delayed_wav(source: &Path, dest: &Path, delay_ms: u32) {
        let ffmpeg = locate_tool("ffmpeg").unwrap();
        let status = Command::new(ffmpeg)
            .args(["-y", "-i"])
            .arg(source)
            .args(["-af", &format!("adelay={delay_ms},apad=pad_dur=1")])
            .arg(dest)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
    }

    fn write_camera_from_wav(path: &Path, audio: &Path, duration: &str) {
        let ffmpeg = locate_tool("ffmpeg").unwrap();
        let status = Command::new(ffmpeg)
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                &format!("color=c=black:s=160x90:d={duration}:r=25"),
                "-i",
            ])
            .arg(audio)
            .args(["-shortest", "-c:v", "mpeg4", "-c:a", "aac"])
            .arg(path)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
    }

    fn stamp_creation_time(path: &Path, stamp: &str) {
        let ffmpeg = locate_tool("ffmpeg").unwrap();
        let tagged = path.with_file_name(format!(
            "{}.tagged.{}",
            path.file_stem().unwrap().to_string_lossy(),
            path.extension().unwrap().to_string_lossy()
        ));
        let mut command = Command::new(ffmpeg);
        command.args(["-y", "-i"]).arg(path).args(["-c", "copy"]);
        if path.extension().and_then(|ext| ext.to_str()) == Some("mov") {
            command.args(["-movflags", "use_metadata_tags"]);
        }
        let status = command
            .args(["-metadata", &format!("creation_time={stamp}")])
            .arg(&tagged)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
        fs::rename(&tagged, path).unwrap();
        let probe = locate_tool("ffprobe").unwrap();
        let output = Command::new(probe)
            .args([
                "-v",
                "error",
                "-show_entries",
                "format_tags=creation_time",
                "-of",
                "default=nw=1:nk=1",
            ])
            .arg(path)
            .output()
            .unwrap();
        let found = String::from_utf8_lossy(&output.stdout);
        assert!(
            found.contains(&stamp[..19]),
            "{} creation_time was {found}",
            path.display()
        );
    }

    fn track_offset(report: &CameraSyncReport, suffix: &str) -> f64 {
        report
            .tracks
            .iter()
            .find(|track| track.path.ends_with(suffix))
            .unwrap_or_else(|| panic!("missing track {suffix}"))
            .time_offset
    }

    #[test]
    fn fixture_anchor_sync_matches_multiple_files_in_one_client() {
        if locate_tool("ffmpeg").is_err() || locate_tool("ffprobe").is_err() {
            return;
        }
        let _guard = super::matcher::CACHE_TEST
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        super::matcher::clear_waveform_cache();
        let temp = tempfile::tempdir().unwrap();
        let (project, client) = client_layout(temp.path());
        let source = temp.path().join("source.wav");
        write_seeded_wav(&source, 11, "3");
        let delayed_angle = temp.path().join("angle.wav");
        let delayed_guest = temp.path().join("guest.wav");
        write_delayed_wav(&source, &delayed_angle, 200);
        write_delayed_wav(&source, &delayed_guest, 800);
        let anchor = client.join("01_MEDIA/020_VIDEO_RAW/a_cam.mov");
        let other = client.join("01_MEDIA/020_VIDEO_RAW/b_cam.mov");
        let host = client.join("01_MEDIA/040_AUDIO_RAW/host.wav");
        let guest = client.join("01_MEDIA/040_AUDIO_RAW/guest.wav");
        let scratch = client.join("01_MEDIA/040_AUDIO_RAW/scratch.wav");
        write_camera_from_wav(&anchor, &source, "3");
        write_camera_from_wav(&other, &delayed_angle, "4");
        fs::copy(&source, &host).unwrap();
        fs::copy(&delayed_guest, &guest).unwrap();
        let ffmpeg = locate_tool("ffmpeg").unwrap();
        let status = Command::new(ffmpeg)
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                "anullsrc=r=48000:cl=mono:d=3",
                "-ac",
                "1",
            ])
            .arg(&scratch)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
        let report = sync_client_to_anchor(
            &project,
            &client,
            &anchor,
            &super::matcher::CachedFinder::production(),
        )
        .unwrap();
        assert_eq!(report.tracks.len(), 4, "kept {:?}", report.tracks);
        assert!(
            (track_offset(&report, "b_cam.mov").abs() - 0.2).abs() < 0.08,
            "angle {}",
            track_offset(&report, "b_cam.mov")
        );
        assert!(
            track_offset(&report, "host.wav").abs() < 0.08,
            "host {}",
            track_offset(&report, "host.wav")
        );
        assert!(
            (track_offset(&report, "guest.wav").abs() - 0.8).abs() < 0.08,
            "guest {}",
            track_offset(&report, "guest.wav")
        );
        assert!(
            report
                .rejected
                .iter()
                .any(|row| row.camera.ends_with("scratch.wav")),
            "unrelated scratch should be rejected: {:?}",
            report.rejected
        );
        assert!(report
            .tracks
            .iter()
            .all(|track| !track.path.ends_with("scratch.wav")));
        assert!(report.otio_path.is_some());
    }

    #[test]
    fn fixture_anchor_sync_matches_timestamped_and_untimestamped_files() {
        if locate_tool("ffmpeg").is_err() || locate_tool("ffprobe").is_err() {
            return;
        }
        let _guard = super::matcher::CACHE_TEST
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        super::matcher::clear_waveform_cache();
        let temp = tempfile::tempdir().unwrap();
        let source = temp.path().join("source.wav");
        write_seeded_wav(&source, 21, "3");
        let delayed = temp.path().join("delayed.wav");
        write_delayed_wav(&source, &delayed, 800);

        let (plain_project, plain_client) = {
            let root = temp.path().join("plain");
            fs::create_dir_all(&root).unwrap();
            client_layout(&root)
        };
        let plain_anchor = plain_client.join("01_MEDIA/040_AUDIO_RAW/host.wav");
        let plain_camera = plain_client.join("01_MEDIA/020_VIDEO_RAW/cam.mov");
        fs::copy(&delayed, &plain_anchor).unwrap();
        write_camera_from_wav(&plain_camera, &source, "3");
        let plain = sync_client_to_anchor(
            &plain_project,
            &plain_client,
            &plain_anchor,
            &super::matcher::CachedFinder::production(),
        )
        .unwrap();
        let plain_camera_track = plain
            .tracks
            .iter()
            .find(|track| track.path.ends_with("cam.mov"))
            .unwrap();
        assert!(
            (plain_camera_track.time_offset.abs() - 0.8).abs() < 0.08,
            "untimestamped camera offset {}",
            plain_camera_track.time_offset
        );
        assert_eq!(plain.pairs.len(), 1);
        assert!(
            !plain.pairs[0].suggested_by_timestamp,
            "files without creation_time should not be timestamp suggestions"
        );

        super::matcher::clear_waveform_cache();
        let (stamped_project, stamped_client) = {
            let root = temp.path().join("stamped");
            fs::create_dir_all(&root).unwrap();
            client_layout(&root)
        };
        let stamped_anchor = stamped_client.join("01_MEDIA/040_AUDIO_RAW/host.flac");
        let stamped_camera = stamped_client.join("01_MEDIA/020_VIDEO_RAW/cam.mov");
        let ffmpeg = locate_tool("ffmpeg").unwrap();
        let status = Command::new(ffmpeg)
            .args(["-y", "-i"])
            .arg(&delayed)
            .arg(&stamped_anchor)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
        write_camera_from_wav(&stamped_camera, &source, "3");
        stamp_creation_time(&stamped_camera, "2026-06-01T12:00:00.000000Z");
        stamp_creation_time(&stamped_anchor, "2026-06-01T12:00:00.800000Z");
        let stamped = sync_client_to_anchor(
            &stamped_project,
            &stamped_client,
            &stamped_anchor,
            &super::matcher::CachedFinder::production(),
        )
        .unwrap();
        let stamped_camera_track = stamped
            .tracks
            .iter()
            .find(|track| track.path.ends_with("cam.mov"))
            .unwrap();
        assert!(
            (stamped_camera_track.time_offset.abs() - 0.8).abs() < 0.08,
            "timestamped camera offset {}",
            stamped_camera_track.time_offset
        );
        assert_eq!(stamped.pairs.len(), 1);
        assert!(
            stamped.pairs[0].suggested_by_timestamp,
            "timestamped overlapping files should be marked as timestamp suggestions"
        );
        assert!(
            (plain_camera_track.time_offset - stamped_camera_track.time_offset).abs() < 0.08,
            "timestamped {} vs untimestamped {}",
            stamped_camera_track.time_offset,
            plain_camera_track.time_offset
        );
    }

    #[test]
    fn fixture_anchor_scoring_reads_cached_video_and_audio_waveforms() {
        if locate_tool("ffmpeg").is_err() || locate_tool("ffprobe").is_err() {
            return;
        }
        let _guard = super::matcher::CACHE_TEST
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        super::matcher::clear_waveform_cache();
        let temp = tempfile::tempdir().unwrap();
        let (project, client) = client_layout(temp.path());
        let source = temp.path().join("source.wav");
        write_seeded_wav(&source, 31, "3");
        let delayed = temp.path().join("delayed.wav");
        write_delayed_wav(&source, &delayed, 800);
        let camera = client.join("01_MEDIA/020_VIDEO_RAW/cam.mov");
        let host = client.join("01_MEDIA/040_AUDIO_RAW/host.wav");
        let other = client.join("01_MEDIA/040_AUDIO_RAW/other.wav");
        write_camera_from_wav(&camera, &source, "3");
        fs::copy(&delayed, &host).unwrap();
        write_seeded_wav(&other, 77, "3");
        let paths = vec![
            camera.to_string_lossy().into_owned(),
            host.to_string_lossy().into_owned(),
            other.to_string_lossy().into_owned(),
        ];
        let missing = score_client_anchors(
            &project,
            &client,
            &[
                AnchorScoreFile {
                    path: paths[0].clone(),
                    start_ns: Some("0".into()),
                    duration_secs: Some(3.0),
                },
                AnchorScoreFile {
                    path: paths[1].clone(),
                    start_ns: Some("800000000".into()),
                    duration_secs: Some(4.0),
                },
            ],
        )
        .unwrap();
        assert_eq!(missing.missing_waveforms.len(), 2);
        assert!(missing.pairs.is_empty());
        let filled = fill_client_waveforms(&project, &client, &paths).unwrap();
        assert_eq!(filled.cached, 3);
        assert!(super::matcher::waveform_cached(&camera).unwrap());
        let before = super::matcher::decode_count();
        let report = score_client_anchors(
            &project,
            &client,
            &[
                AnchorScoreFile {
                    path: paths[0].clone(),
                    start_ns: Some("0".into()),
                    duration_secs: Some(3.0),
                },
                AnchorScoreFile {
                    path: paths[1].clone(),
                    start_ns: Some("800000000".into()),
                    duration_secs: Some(4.0),
                },
                AnchorScoreFile {
                    path: paths[2].clone(),
                    start_ns: None,
                    duration_secs: Some(3.0),
                },
            ],
        )
        .unwrap();
        assert_eq!(super::matcher::decode_count(), before);
        assert!(report.missing_waveforms.is_empty());
        let aligned = report.pairs.iter().find(|pair| {
            (pair.left.ends_with("cam.mov") && pair.right.ends_with("host.wav"))
                || (pair.left.ends_with("host.wav") && pair.right.ends_with("cam.mov"))
        });
        let aligned = aligned.expect("camera and host should score from cached 8 kHz waveforms");
        assert!(
            aligned.standard_score > 5.0,
            "cached video/audio score {}",
            aligned.standard_score
        );
        assert!(
            (aligned.time_offset.abs() - 0.8).abs() < 0.08,
            "cached offset {}",
            aligned.time_offset
        );
        let unrelated = report.pairs.iter().find(|pair| {
            pair.left.ends_with("other.wav") || pair.right.ends_with("other.wav")
        });
        if let Some(unrelated) = unrelated {
            assert!(
                unrelated.standard_score < 5.0,
                "unrelated cached score {}",
                unrelated.standard_score
            );
        }
    }

    fn write_periodic_wav(path: &Path, duration: &str) {
        let ffmpeg = locate_tool("ffmpeg").unwrap();
        let status = Command::new(ffmpeg)
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                &format!("aevalsrc=sin(2*PI*440*t)*(0.5+0.5*sin(2*PI*3*t)):s=48000:d={duration}"),
                "-ac",
                "1",
            ])
            .arg(path)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
    }

    #[test]
    fn fixture_periodic_pair_is_kept_and_counted_by_anchor_scoring() {
        if locate_tool("ffmpeg").is_err() || locate_tool("ffprobe").is_err() {
            return;
        }
        let _guard = super::matcher::CACHE_TEST
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        super::matcher::clear_waveform_cache();
        let temp = tempfile::tempdir().unwrap();
        let (project, client) = client_layout(temp.path());
        let source = temp.path().join("tone.wav");
        let delayed = temp.path().join("tone-delayed.wav");
        write_periodic_wav(&source, "3");
        write_delayed_wav(&source, &delayed, 1500);
        let anchor = client.join("01_MEDIA/040_AUDIO_RAW/host.wav");
        let other = client.join("01_MEDIA/040_AUDIO_RAW/guest.wav");
        fs::copy(&source, &anchor).unwrap();
        fs::copy(&delayed, &other).unwrap();
        let report = sync_client_to_anchor(
            &project,
            &client,
            &anchor,
            &super::matcher::CachedFinder::production(),
        )
        .unwrap();
        let guest = report
            .tracks
            .iter()
            .find(|track| track.path.ends_with("guest.wav"))
            .unwrap_or_else(|| panic!("periodic guest should be kept: {:?}", report.rejected));
        assert!(
            (guest.time_offset.abs() - 1.5).abs() < 0.08,
            "periodic offset {}",
            guest.time_offset
        );
        assert!(
            guest.standard_score.unwrap_or(0.0) > 5.0,
            "periodic keep score {:?}",
            guest.standard_score
        );

        super::matcher::clear_waveform_cache();
        let paths = vec![
            anchor.to_string_lossy().into_owned(),
            other.to_string_lossy().into_owned(),
        ];
        let filled = fill_client_waveforms(&project, &client, &paths).unwrap();
        assert_eq!(filled.cached, 2);
        let scored = score_client_anchors(
            &project,
            &client,
            &[
                AnchorScoreFile {
                    path: paths[0].clone(),
                    start_ns: None,
                    duration_secs: Some(3.0),
                },
                AnchorScoreFile {
                    path: paths[1].clone(),
                    start_ns: None,
                    duration_secs: Some(5.5),
                },
            ],
        )
        .unwrap();
        let pair = scored
            .pairs
            .iter()
            .find(|pair| {
                (pair.left.ends_with("host.wav") && pair.right.ends_with("guest.wav"))
                    || (pair.left.ends_with("guest.wav") && pair.right.ends_with("host.wav"))
            })
            .expect("periodic pair should score from cache");
        assert!(
            pair.standard_score > 5.0,
            "periodic anchor score {}",
            pair.standard_score
        );
        assert!(
            (pair.time_offset.abs() - 1.5).abs() < 0.08,
            "periodic anchor offset {}",
            pair.time_offset
        );
    }

    #[test]
    fn fixture_short_unrelated_noise_is_rejected_by_sync_and_scoring() {
        if locate_tool("ffmpeg").is_err() || locate_tool("ffprobe").is_err() {
            return;
        }
        let _guard = super::matcher::CACHE_TEST
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        super::matcher::clear_waveform_cache();
        let temp = tempfile::tempdir().unwrap();
        let (project, client) = client_layout(temp.path());
        let anchor = client.join("01_MEDIA/040_AUDIO_RAW/host.wav");
        let scratch = client.join("01_MEDIA/040_AUDIO_RAW/scratch.wav");
        write_seeded_wav(&anchor, 11, "3");
        write_seeded_wav(&scratch, 28, "3");
        let report = sync_client_to_anchor(
            &project,
            &client,
            &anchor,
            &super::matcher::CachedFinder::production(),
        )
        .unwrap();
        assert!(
            report
                .rejected
                .iter()
                .any(|row| row.camera.ends_with("scratch.wav")),
            "short unrelated scratch should be rejected: {:?}",
            report.rejected
        );
        assert!(report
            .tracks
            .iter()
            .all(|track| !track.path.ends_with("scratch.wav")));

        super::matcher::clear_waveform_cache();
        let paths = vec![
            anchor.to_string_lossy().into_owned(),
            scratch.to_string_lossy().into_owned(),
        ];
        fill_client_waveforms(&project, &client, &paths).unwrap();
        let scored = score_client_anchors(
            &project,
            &client,
            &[
                AnchorScoreFile {
                    path: paths[0].clone(),
                    start_ns: None,
                    duration_secs: Some(3.0),
                },
                AnchorScoreFile {
                    path: paths[1].clone(),
                    start_ns: None,
                    duration_secs: Some(3.0),
                },
            ],
        )
        .unwrap();
        let pair = scored.pairs.first().expect("unrelated pair still scores");
        assert!(
            pair.standard_score < 5.0,
            "short unrelated anchor score {}",
            pair.standard_score
        );
    }
}
