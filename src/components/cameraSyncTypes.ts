export type CameraSyncTrack = {
  path: string;
  kind: string;
  time_offset: number;
  standard_score: number | null;
  confidence: string;
};
export type CameraSyncReport = {
  otio_path: string | null;
  edit_folder: string;
  pairs: {
    camera: string;
    recorder: string;
    reference_track: string;
    time_offset: number;
    sample_offset: number;
    sample_rate: number;
    standard_score: number;
    confidence: string;
    suggested_by_timestamp: boolean;
  }[];
  rejected: { camera: string; recorder: string; standard_score: number | null; reason: string }[];
  warnings: { track: string; reference: string; samples: number; estimated_samples: number }[];
  takes: { name: string; reference_track: string; onset_seconds: number; cameras: string[]; recorders: string[] }[];
  unpaired_cameras: string[];
  unpaired_recorders: string[];
  anchor_path: string | null;
  tracks: CameraSyncTrack[];
};
export type CameraSyncJob = {
  id: string;
  projectRoot: string;
  clientPath: string;
  anchorPath: string;
  state: 'running' | 'complete' | 'failed';
  error?: string;
  report?: CameraSyncReport;
};
