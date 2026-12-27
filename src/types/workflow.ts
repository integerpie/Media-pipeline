export type AppView = 'operations' | 'frame-lab' | 'files' | 'presets';

export type ConfigSection = 'triggers' | 'conversion' | 'frames' | 'extras';

export type OutputDelivery = 'artifact' | 'release' | 'commit' | 'artifact_and_commit';

export type VideoFormat = 'mp4' | 'webm' | 'mkv' | 'mov' | 'avi' | 'gif' | 'webp_anim';

export type AudioFormat = 'mp3' | 'm4a' | 'flac' | 'wav' | 'ogg' | 'opus' | 'alac';

export type VideoCodec = 'libx264' | 'libx265' | 'libvpx-vp9' | 'libaom-av1' | 'prores_ks' | 'copy';

export type AudioCodec = 'aac' | 'libmp3lame' | 'libopus' | 'libvorbis' | 'flac' | 'pcm_s16le' | 'copy';

export type ResolutionPreset =
  | 'original'
  | '3840x2160'
  | '2560x1440'
  | '1920x1080'
  | '1280x720'
  | '854x480'
  | '1080x1920'
  | '1080x1080';

export type EncodingPreset =
  | 'ultrafast'
  | 'veryfast'
  | 'faster'
  | 'fast'
  | 'medium'
  | 'slow'
  | 'veryslow';

export type FrameMode =
  | 'all'
  | 'interval'
  | 'count'
  | 'timestamps'
  | 'scene'
  | 'keyframes'
  | 'contact_sheet';

export type FrameFormat = 'png' | 'jpg' | 'webp';

export interface ExtraOperationsConfig {
  trim: boolean;
  concat: boolean;
  compressTargetSize: boolean;
  defaultTargetSizeMb: number;
  loudnessNormalize: boolean;
  defaultLufs: -14 | -16 | -23;
  silenceRemove: boolean;
  watermark: boolean;
  subtitlesBurn: boolean;
  speedChange: boolean;
  defaultSpeed: number;
  rotateFlipCrop: boolean;
  muteOrReplaceAudio: boolean;
  metadataStrip: boolean;
  metadataReport: boolean;
  waveformSpectrogram: boolean;
  remoteUrlFetch: boolean;
  ytDlpSupport: boolean;
}

export interface WorkflowConfig {
  repoName: string;
  workflowName: string;
  workflowFileName: string;
  runnerOs: 'ubuntu-latest' | 'ubuntu-24.04' | 'macos-latest';
  defaultBranch: string;
  inputDir: string;
  outputDir: string;

  // Triggers & Delivery
  triggers: {
    manualMenu: boolean;
    onPushToInput: boolean;
    onRelease: boolean;
    parallelMatrixWorkflow: boolean;
    cleanupReleasesWorkflow: boolean;
    cleanupInboxWorkflow: boolean;
    youtubeToMp3Workflow: boolean;
  };
  delivery: OutputDelivery;
  artifactRetentionDays: number;
  timeoutMinutes: number;
  keepOriginalMetadata: boolean;

  // Conversion defaults
  conversion: {
    enabledVideoFormats: VideoFormat[];
    enabledAudioFormats: AudioFormat[];
    defaultVideoFormat: VideoFormat;
    defaultAudioFormat: AudioFormat;
    defaultVideoCodec: VideoCodec;
    defaultAudioCodec: AudioCodec;
    defaultCrf: number;
    defaultAudioBitrate: '64k' | '96k' | '128k' | '192k' | '256k' | '320k';
    defaultSampleRate: 'keep' | '48000' | '44100' | '22050' | '16000';
    defaultChannels: 'keep' | '2' | '1';
    defaultResolution: ResolutionPreset;
    defaultFps: 'original' | '60' | '30' | '24' | '15' | '12';
    encodingPreset: EncodingPreset;
    webFastStart: boolean;
    gifHighQualityPalette: boolean;
    gifFps: number;
    gifWidth: number;
  };

  // Frame extraction defaults
  frames: {
    defaultMode: FrameMode;
    intervalSeconds: number;
    targetCount: number;
    timestampsList: string;
    sceneThreshold: number;
    contactSheetCols: number;
    contactSheetRows: number;
    outputFormat: FrameFormat;
    jpegQuality: number;
    scaleWidth: 'original' | '1920' | '1280' | '960' | '640' | '480';
    namingPattern: 'sequential' | 'timestamp' | 'sequential_timestamp';
    startTime: string;
    endTime: string;
    zipFrames: boolean;
    includeManifestJson: boolean;
  };

  // Extra versatile features
  extras: ExtraOperationsConfig;
}

export interface WorkflowPreset {
  id: string;
  name: string;
  category: 'General' | 'Video' | 'Audio' | 'Frames' | 'Web';
  summary: string;
  config: WorkflowConfig;
  isCustom?: boolean;
  updatedAt?: string;
}

export interface GeneratedFile {
  path: string;
  language: 'yaml' | 'bash' | 'json' | 'markdown' | 'text';
  content: string;
  executable?: boolean;
  description: string;
}

export interface VideoSampleMeta {
  name: string;
  durationSec: number;
  fps: number;
  width: number;
  height: number;
  sizeBytes?: number;
  isRealFile: boolean;
}

export interface PlannedFrame {
  index: number;
  timeSec: number;
  formattedTime: string;
  fileName: string;
  reason: string;
}
