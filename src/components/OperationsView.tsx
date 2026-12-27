import React, { useMemo, useState } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import type {
  AudioCodec,
  AudioFormat,
  ConfigSection,
  EncodingPreset,
  ExtraOperationsConfig,
  FrameFormat,
  FrameMode,
  OutputDelivery,
  ResolutionPreset,
  VideoCodec,
  VideoFormat,
  WorkflowConfig,
} from '../types/workflow';
import { AUDIO_FORMAT_META, VIDEO_FORMAT_META } from '../data/presets';
import {
  buildConversionPreviewCommand,
  buildFramePreviewCommand,
} from '../lib/commandBuilder';
import { getDispatchInputCount, getEnabledOperations } from '../lib/repoGenerator';
import { CodeViewer } from './CodeViewer';

interface OperationsViewProps {
  section: ConfigSection;
  config: WorkflowConfig;
  onChange: (next: WorkflowConfig) => void;
  onOpenFrameLab: () => void;
  onOpenFiles: () => void;
}

const FRAME_MODE_OPTIONS: Array<{
  id: FrameMode;
  title: string;
  desc: string;
}> = [
  { id: 'all', title: 'All frames', desc: 'Extract every frame (lossless or compressed).' },
  { id: 'interval', title: 'Every N seconds', desc: 'Capture one frame at a fixed time interval.' },
  { id: 'count', title: 'Exact frame count', desc: 'Evenly space N frames across the duration.' },
  { id: 'timestamps', title: 'Specific timestamps', desc: 'Grab exact moments like 00:00:05, 00:01:12.' },
  { id: 'scene', title: 'Scene detection', desc: 'Extract automatically on visual shot cuts.' },
  { id: 'keyframes', title: 'Keyframes (I-frames)', desc: 'Ultra-fast decode-free keyframe extraction.' },
  { id: 'contact_sheet', title: 'Contact sheet', desc: 'Tile thumbnails into a single preview grid.' },
];

const EXTRA_FEATURE_LIST: Array<{
  key: keyof ExtraOperationsConfig;
  title: string;
  desc: string;
  group: 'Editing' | 'Audio' | 'Visual & Privacy' | 'Input Sources';
}> = [
  { key: 'trim', title: 'Trim / Cut Clips', desc: 'Fast lossless stream-copy slicing between start and end times.', group: 'Editing' },
  { key: 'concat', title: 'Merge / Concatenate', desc: 'Join multiple videos in input/ into one seamless MP4.', group: 'Editing' },
  { key: 'compressTargetSize', title: 'Target File Size (2-Pass)', desc: 'Hit an exact MB limit for Discord, Slack, email, or GitHub PRs.', group: 'Editing' },
  { key: 'speedChange', title: 'Speed / Timelapse / Slow-Mo', desc: 'Scale 0.25x–8x with pitch-corrected chained atempo audio.', group: 'Editing' },
  { key: 'loudnessNormalize', title: 'Loudness Normalization', desc: 'EBU R128 broadcast loudness (-14 / -16 / -23 LUFS).', group: 'Audio' },
  { key: 'silenceRemove', title: 'Silence Removal', desc: 'Trim dead air automatically from podcasts and voiceovers.', group: 'Audio' },
  { key: 'muteOrReplaceAudio', title: 'Mute or Replace Audio', desc: 'Strip the audio track or mux in a new soundtrack file.', group: 'Audio' },
  { key: 'waveformSpectrogram', title: 'Waveform & Spectrogram PNG', desc: 'Render visual audio waveform and frequency spectrum graphics.', group: 'Audio' },
  { key: 'watermark', title: 'Image / Text Watermark', desc: 'Overlay a transparent logo PNG or corner text stamp.', group: 'Visual & Privacy' },
  { key: 'subtitlesBurn', title: 'Burn-in Subtitles', desc: 'Hardcode .srt, .ass, or .vtt captions directly into video.', group: 'Visual & Privacy' },
  { key: 'rotateFlipCrop', title: 'Rotate, Flip & Crop', desc: '90°/180°/270° rotation, mirror flips, and 9:16 / 1:1 / 16:9 crops.', group: 'Visual & Privacy' },
  { key: 'metadataStrip', title: 'Strip EXIF & Metadata', desc: 'Remove GPS, camera, and container metadata for privacy.', group: 'Visual & Privacy' },
  { key: 'metadataReport', title: 'FFprobe Metadata Report', desc: 'Export JSON probe data and GitHub Step Summary tables.', group: 'Visual & Privacy' },
  { key: 'remoteUrlFetch', title: 'Remote URL Fetch', desc: 'Download public HTTP(S) media directly on the GitHub runner.', group: 'Input Sources' },
  { key: 'ytDlpSupport', title: 'Install yt-dlp Support', desc: 'Enable optional yt-dlp fetching alongside curl for supported URLs.', group: 'Input Sources' },
];

function ToggleRow({
  label,
  description,
  checked,
  onToggle,
}: {
  label: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-3.5 border-b border-slate-200 last:border-b-0">
      <div className="min-w-0">
        <div className="text-sm font-medium text-slate-900">{label}</div>
        <div className="text-xs text-slate-500 mt-0.5 leading-relaxed">{description}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={onToggle}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors mt-0.5 ${
          checked ? 'bg-blue-600' : 'bg-slate-200'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
            checked ? 'translate-x-6' : 'translate-x-1'
          }`}
        />
      </button>
    </div>
  );
}

export function OperationsView({
  section,
  config,
  onChange,
  onOpenFrameLab,
  onOpenFiles,
}: OperationsViewProps) {
  const [previewTab, setPreviewTab] = useState<'video' | 'audio' | 'frames'>('video');

  const enabledOpsCount = useMemo(() => getEnabledOperations(config).length, [config]);
  const dispatchInputsCount = useMemo(() => getDispatchInputCount(config), [config]);

  const activePreviewMode: 'video' | 'audio' | 'frames' =
    section === 'frames' ? 'frames' : section === 'conversion' ? previewTab : previewTab;

  const previewCode = useMemo(() => {
    if (activePreviewMode === 'frames') return buildFramePreviewCommand(config);
    return buildConversionPreviewCommand(config, activePreviewMode);
  }, [config, activePreviewMode]);

  const updateConversion = <K extends keyof WorkflowConfig['conversion']>(
    key: K,
    value: WorkflowConfig['conversion'][K]
  ) => {
    onChange({
      ...config,
      conversion: { ...config.conversion, [key]: value },
    });
  };

  const updateFrames = <K extends keyof WorkflowConfig['frames']>(
    key: K,
    value: WorkflowConfig['frames'][K]
  ) => {
    onChange({
      ...config,
      frames: { ...config.frames, [key]: value },
    });
  };

  const updateExtras = <K extends keyof ExtraOperationsConfig>(
    key: K,
    value: ExtraOperationsConfig[K]
  ) => {
    onChange({
      ...config,
      extras: { ...config.extras, [key]: value },
    });
  };

  const toggleVideoFormat = (fmt: VideoFormat) => {
    const current = config.conversion.enabledVideoFormats;
    const exists = current.includes(fmt);
    if (exists && current.length === 1) return;
    const next = exists ? current.filter((f) => f !== fmt) : [...current, fmt];
    const defaultVideoFormat = next.includes(config.conversion.defaultVideoFormat)
      ? config.conversion.defaultVideoFormat
      : next[0];
    onChange({
      ...config,
      conversion: {
        ...config.conversion,
        enabledVideoFormats: next,
        defaultVideoFormat,
      },
    });
  };

  const toggleAudioFormat = (fmt: AudioFormat) => {
    const current = config.conversion.enabledAudioFormats;
    const exists = current.includes(fmt);
    if (exists && current.length === 1) return;
    const next = exists ? current.filter((f) => f !== fmt) : [...current, fmt];
    const defaultAudioFormat = next.includes(config.conversion.defaultAudioFormat)
      ? config.conversion.defaultAudioFormat
      : next[0];
    onChange({
      ...config,
      conversion: {
        ...config.conversion,
        enabledAudioFormats: next,
        defaultAudioFormat,
      },
    });
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-8 items-start">
      {/* Main Config Column */}
      <div className="xl:col-span-7 space-y-6">
        {section === 'triggers' && (
          <>
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
                Workflow &amp; Repository Settings
              </h1>
              <p className="text-sm text-slate-500 mt-1">
                Configure triggers, runner OS, directories, and how GitHub publishes processed media files.
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
              <h2 className="text-sm font-semibold text-slate-900">Repository Identity</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block">
                  <span className="text-xs font-medium text-slate-600">Repository Name</span>
                  <input
                    type="text"
                    value={config.repoName}
                    onChange={(e) => onChange({ ...config, repoName: e.target.value })}
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md focus:bg-white transition-colors font-mono"
                    placeholder="media-pipeline-actions"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-slate-600">Workflow Display Name</span>
                  <input
                    type="text"
                    value={config.workflowName}
                    onChange={(e) => onChange({ ...config, workflowName: e.target.value })}
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md focus:bg-white transition-colors"
                    placeholder="Media Pipeline"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-slate-600">Workflow YAML File</span>
                  <input
                    type="text"
                    value={config.workflowFileName}
                    onChange={(e) => onChange({ ...config, workflowFileName: e.target.value })}
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md focus:bg-white transition-colors font-mono"
                    placeholder="media-pipeline.yml"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-slate-600">Default Branch</span>
                  <input
                    type="text"
                    value={config.defaultBranch}
                    onChange={(e) => onChange({ ...config, defaultBranch: e.target.value })}
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md focus:bg-white transition-colors font-mono"
                    placeholder="main"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-slate-600">Input Directory</span>
                  <input
                    type="text"
                    value={config.inputDir}
                    onChange={(e) => onChange({ ...config, inputDir: e.target.value })}
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md focus:bg-white transition-colors font-mono"
                    placeholder="input"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-slate-600">Output Directory</span>
                  <input
                    type="text"
                    value={config.outputDir}
                    onChange={(e) => onChange({ ...config, outputDir: e.target.value })}
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md focus:bg-white transition-colors font-mono"
                    placeholder="output"
                  />
                </label>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-6">
              <h2 className="text-sm font-semibold text-slate-900 mb-2">Triggers &amp; Execution</h2>
              <ToggleRow
                label="Interactive Run Menu (workflow_dispatch)"
                description="Adds dropdown menus inside the GitHub Actions tab for operation, format, quality, and frame extraction."
                checked={config.triggers.manualMenu}
                onToggle={() =>
                  onChange({
                    ...config,
                    triggers: { ...config.triggers, manualMenu: !config.triggers.manualMenu },
                  })
                }
              />
              <ToggleRow
                label="Auto-Process Push to Input Folder"
                description={`Adds auto-process.yml to automatically inspect and convert files pushed into ${config.inputDir}/.`}
                checked={config.triggers.onPushToInput}
                onToggle={() =>
                  onChange({
                    ...config,
                    triggers: { ...config.triggers, onPushToInput: !config.triggers.onPushToInput },
                  })
                }
              />
              <ToggleRow
                label="Parallel Batch Matrix Workflow"
                description="Adds batch-matrix.yml to fan out across up to 6 concurrent runners when processing a whole folder."
                checked={config.triggers.parallelMatrixWorkflow}
                onToggle={() =>
                  onChange({
                    ...config,
                    triggers: {
                      ...config.triggers,
                      parallelMatrixWorkflow: !config.triggers.parallelMatrixWorkflow,
                    },
                  })
                }
              />
              <ToggleRow
                label="Cleanup Releases Workflow"
                description="Adds cleanup-releases.yml to delete all files from GitHub Releases (with dry-run preview and optional release/tag removal)."
                checked={config.triggers.cleanupReleasesWorkflow}
                onToggle={() =>
                  onChange({
                    ...config,
                    triggers: {
                      ...config.triggers,
                      cleanupReleasesWorkflow: !config.triggers.cleanupReleasesWorkflow,
                    },
                  })
                }
              />
              <ToggleRow
                label="Cleanup Inbox Workflow"
                description={`Adds cleanup-inbox.yml to clear files from ${config.inputDir}/, ${config.outputDir}/, or both (keeping .gitkeep) with age, pattern, and dry-run options.`}
                checked={config.triggers.cleanupInboxWorkflow}
                onToggle={() =>
                  onChange({
                    ...config,
                    triggers: {
                      ...config.triggers,
                      cleanupInboxWorkflow: !config.triggers.cleanupInboxWorkflow,
                    },
                  })
                }
              />
              <ToggleRow
                label="YouTube to MP3 Workflow"
                description="Adds youtube-to-mp3.yml with bitrate selection, audio splitting (by minutes, parts, or chapters), optional YTDLP_COOKIES secret, and Release publishing."
                checked={config.triggers.youtubeToMp3Workflow}
                onToggle={() =>
                  onChange({
                    ...config,
                    triggers: {
                      ...config.triggers,
                      youtubeToMp3Workflow: !config.triggers.youtubeToMp3Workflow,
                    },
                  })
                }
              />
              <ToggleRow
                label="Trigger on Published Release"
                description="Runs the main workflow whenever a new GitHub Release is published."
                checked={config.triggers.onRelease}
                onToggle={() =>
                  onChange({
                    ...config,
                    triggers: { ...config.triggers, onRelease: !config.triggers.onRelease },
                  })
                }
              />
              <ToggleRow
                label="Preserve Original Metadata by Default"
                description="Keeps camera, creation time, and audio ID3 tags unless stripped at runtime."
                checked={config.keepOriginalMetadata}
                onToggle={() =>
                  onChange({ ...config, keepOriginalMetadata: !config.keepOriginalMetadata })
                }
              />
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
              <h2 className="text-sm font-semibold text-slate-900">Output Delivery &amp; Runner</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(
                  [
                    {
                      id: 'artifact',
                      title: 'Workflow Artifact',
                      desc: 'Cleanest repo history. Download outputs from the Actions run page.',
                    },
                    {
                      id: 'artifact_and_commit',
                      title: 'Artifact + Commit Back',
                      desc: `Uploads artifact and commits files to ${config.outputDir}/ with [skip ci].`,
                    },
                    {
                      id: 'commit',
                      title: 'Commit Only',
                      desc: `Writes outputs directly into ${config.outputDir}/ on ${config.defaultBranch}.`,
                    },
                    {
                      id: 'release',
                      title: 'GitHub Release Asset',
                      desc: 'Publishes outputs as tagged release assets (ideal for large files).',
                    },
                  ] as Array<{ id: OutputDelivery; title: string; desc: string }>
                ).map((opt) => {
                  const active = config.delivery === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChange({ ...config, delivery: opt.id })}
                      className={`text-left p-3.5 rounded-md border transition-colors ${
                        active
                          ? 'border-blue-600 bg-blue-50/50'
                          : 'border-slate-200 hover:border-slate-300 bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium text-slate-900">{opt.title}</span>
                        {active && <Check className="w-4 h-4 text-blue-600 shrink-0" />}
                      </div>
                      <p className="text-xs text-slate-500 mt-1 leading-relaxed">{opt.desc}</p>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
                <label className="block">
                  <span className="text-xs font-medium text-slate-600">Runner OS</span>
                  <select
                    value={config.runnerOs}
                    onChange={(e) =>
                      onChange({
                        ...config,
                        runnerOs: e.target.value as WorkflowConfig['runnerOs'],
                      })
                    }
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md"
                  >
                    <option value="ubuntu-latest">ubuntu-latest</option>
                    <option value="ubuntu-24.04">ubuntu-24.04</option>
                    <option value="macos-latest">macos-latest</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-slate-600">Artifact Retention (days)</span>
                  <input
                    type="number"
                    min={1}
                    max={90}
                    value={config.artifactRetentionDays}
                    onChange={(e) =>
                      onChange({
                        ...config,
                        artifactRetentionDays: Math.min(90, Math.max(1, Number(e.target.value) || 1)),
                      })
                    }
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md tabular-nums font-mono"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-slate-600">Job Timeout (minutes)</span>
                  <input
                    type="number"
                    min={5}
                    max={360}
                    value={config.timeoutMinutes}
                    onChange={(e) =>
                      onChange({
                        ...config,
                        timeoutMinutes: Math.min(360, Math.max(5, Number(e.target.value) || 30)),
                      })
                    }
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md tabular-nums font-mono"
                  />
                </label>
              </div>
            </div>
          </>
        )}

        {section === 'conversion' && (
          <>
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
                Video &amp; Audio Conversion
              </h1>
              <p className="text-sm text-slate-500 mt-1">
                Choose which formats appear in your GitHub Actions menu and tune the default FFmpeg encoding profile.
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
              <div className="flex items-center justify-between gap-4">
                <h2 className="text-sm font-semibold text-slate-900">Video Formats in Menu</h2>
                <span className="text-xs text-slate-500 tabular-nums">
                  {config.conversion.enabledVideoFormats.length} of 7 enabled
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(Object.keys(VIDEO_FORMAT_META) as VideoFormat[]).map((fmt) => {
                  const meta = VIDEO_FORMAT_META[fmt];
                  const active = config.conversion.enabledVideoFormats.includes(fmt);
                  return (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => toggleVideoFormat(fmt)}
                      className={`text-left px-3.5 py-2.5 rounded-md border transition-colors ${
                        active
                          ? 'border-blue-600 bg-blue-50/50'
                          : 'border-slate-200 bg-white hover:border-slate-300 opacity-75'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium text-slate-900">{meta.label}</span>
                        <span className="text-xs font-mono text-slate-500">
                          {active ? 'Included' : 'Hidden'}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {meta.codecs} · {meta.note}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
              <div className="flex items-center justify-between gap-4">
                <h2 className="text-sm font-semibold text-slate-900">Audio Formats in Menu</h2>
                <span className="text-xs text-slate-500 tabular-nums">
                  {config.conversion.enabledAudioFormats.length} of 7 enabled
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(Object.keys(AUDIO_FORMAT_META) as AudioFormat[]).map((fmt) => {
                  const meta = AUDIO_FORMAT_META[fmt];
                  const active = config.conversion.enabledAudioFormats.includes(fmt);
                  return (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => toggleAudioFormat(fmt)}
                      className={`text-left px-3.5 py-2.5 rounded-md border transition-colors ${
                        active
                          ? 'border-blue-600 bg-blue-50/50'
                          : 'border-slate-200 bg-white hover:border-slate-300 opacity-75'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium text-slate-900">{meta.label}</span>
                        <span className="text-xs font-mono text-slate-500">
                          {active ? 'Included' : 'Hidden'}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {meta.codecs} · {meta.note}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
              <h2 className="text-sm font-semibold text-slate-900">Default Encoding Parameters</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block">
                  <span className="text-xs font-medium text-slate-600">Default Video Format</span>
                  <select
                    value={config.conversion.defaultVideoFormat}
                    onChange={(e) => {
                      updateConversion('defaultVideoFormat', e.target.value as VideoFormat);
                      setPreviewTab('video');
                    }}
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md"
                  >
                    {config.conversion.enabledVideoFormats.map((fmt) => (
                      <option key={fmt} value={fmt}>
                        {VIDEO_FORMAT_META[fmt].label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block">
                  <span className="text-xs font-medium text-slate-600">Default Video Codec</span>
                  <select
                    value={config.conversion.defaultVideoCodec}
                    onChange={(e) =>
                      updateConversion('defaultVideoCodec', e.target.value as VideoCodec)
                    }
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono"
                  >
                    <option value="libx264">libx264 (H.264)</option>
                    <option value="libx265">libx265 (H.265 / HEVC)</option>
                    <option value="libvpx-vp9">libvpx-vp9 (VP9)</option>
                    <option value="libaom-av1">libaom-av1 (AV1)</option>
                    <option value="prores_ks">prores_ks (ProRes 422)</option>
                    <option value="copy">copy (Remux only)</option>
                  </select>
                </label>

                <label className="block">
                  <span className="text-xs font-medium text-slate-600">Resolution Preset</span>
                  <select
                    value={config.conversion.defaultResolution}
                    onChange={(e) =>
                      updateConversion('defaultResolution', e.target.value as ResolutionPreset)
                    }
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md"
                  >
                    <option value="original">Original resolution</option>
                    <option value="3840x2160">4K UHD (3840×2160)</option>
                    <option value="2560x1440">1440p QHD (2560×1440)</option>
                    <option value="1920x1080">1080p Full HD (1920×1080)</option>
                    <option value="1280x720">720p HD (1280×720)</option>
                    <option value="854x480">480p SD (854×480)</option>
                    <option value="1080x1920">Vertical 9:16 (1080×1920)</option>
                    <option value="1080x1080">Square 1:1 (1080×1080)</option>
                  </select>
                </label>

                <label className="block">
                  <span className="text-xs font-medium text-slate-600">Frame Rate Cap</span>
                  <select
                    value={config.conversion.defaultFps}
                    onChange={(e) =>
                      updateConversion(
                        'defaultFps',
                        e.target.value as WorkflowConfig['conversion']['defaultFps']
                      )
                    }
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md"
                  >
                    <option value="original">Keep source FPS</option>
                    <option value="60">60 fps</option>
                    <option value="30">30 fps</option>
                    <option value="24">24 fps (cinema)</option>
                    <option value="15">15 fps</option>
                    <option value="12">12 fps</option>
                  </select>
                </label>

                <label className="block">
                  <span className="text-xs font-medium text-slate-600">Encoder Speed Preset</span>
                  <select
                    value={config.conversion.encodingPreset}
                    onChange={(e) =>
                      updateConversion('encodingPreset', e.target.value as EncodingPreset)
                    }
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono"
                  >
                    {(['ultrafast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'veryslow'] as EncodingPreset[]).map(
                      (p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      )
                    )}
                  </select>
                </label>

                <label className="block">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-600">CRF Quality</span>
                    <span className="text-xs font-mono text-slate-700 tabular-nums">
                      {config.conversion.defaultCrf}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={14}
                    max={36}
                    value={config.conversion.defaultCrf}
                    onChange={(e) => updateConversion('defaultCrf', Number(e.target.value))}
                    className="mt-2.5 w-full accent-blue-600"
                  />
                  <div className="flex justify-between text-[11px] text-slate-400 mt-1">
                    <span>14 · Archival</span>
                    <span>22 · Balanced</span>
                    <span>36 · Smallest</span>
                  </div>
                </label>
              </div>

              <div className="border-t border-slate-200 pt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <label className="block">
                  <span className="text-xs font-medium text-slate-600">Default Audio Format</span>
                  <select
                    value={config.conversion.defaultAudioFormat}
                    onChange={(e) => {
                      updateConversion('defaultAudioFormat', e.target.value as AudioFormat);
                      setPreviewTab('audio');
                    }}
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md"
                  >
                    {config.conversion.enabledAudioFormats.map((fmt) => (
                      <option key={fmt} value={fmt}>
                        {AUDIO_FORMAT_META[fmt].label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-slate-600">Audio Codec</span>
                  <select
                    value={config.conversion.defaultAudioCodec}
                    onChange={(e) =>
                      updateConversion('defaultAudioCodec', e.target.value as AudioCodec)
                    }
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono"
                  >
                    <option value="aac">aac</option>
                    <option value="libmp3lame">libmp3lame</option>
                    <option value="libopus">libopus</option>
                    <option value="libvorbis">libvorbis</option>
                    <option value="flac">flac</option>
                    <option value="pcm_s16le">pcm_s16le</option>
                    <option value="copy">copy</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-slate-600">Audio Bitrate</span>
                  <select
                    value={config.conversion.defaultAudioBitrate}
                    onChange={(e) =>
                      updateConversion(
                        'defaultAudioBitrate',
                        e.target.value as WorkflowConfig['conversion']['defaultAudioBitrate']
                      )
                    }
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono"
                  >
                    {(['64k', '96k', '128k', '192k', '256k', '320k'] as const).map((br) => (
                      <option key={br} value={br}>
                        {br}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-slate-600">Sample Rate / Channels</span>
                  <select
                    value={`${config.conversion.defaultSampleRate}|${config.conversion.defaultChannels}`}
                    onChange={(e) => {
                      const [sr, ch] = e.target.value.split('|');
                      onChange({
                        ...config,
                        conversion: {
                          ...config.conversion,
                          defaultSampleRate: sr as WorkflowConfig['conversion']['defaultSampleRate'],
                          defaultChannels: ch as WorkflowConfig['conversion']['defaultChannels'],
                        },
                      });
                    }}
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono"
                  >
                    <option value="keep|keep">Keep original</option>
                    <option value="48000|keep">48 kHz · keep ch</option>
                    <option value="48000|2">48 kHz · Stereo</option>
                    <option value="44100|2">44.1 kHz · Stereo</option>
                    <option value="44100|1">44.1 kHz · Mono</option>
                    <option value="16000|1">16 kHz · Speech</option>
                  </select>
                </label>
              </div>

              <div className="border-t border-slate-200 pt-2">
                <ToggleRow
                  label="MP4 Web FastStart (+faststart)"
                  description="Moves the moov atom to the front so converted MP4 files start playing immediately in browsers."
                  checked={config.conversion.webFastStart}
                  onToggle={() =>
                    updateConversion('webFastStart', !config.conversion.webFastStart)
                  }
                />
                <ToggleRow
                  label="High-Quality 2-Pass GIF Palette"
                  description="Uses palettegen + paletteuse dithering for crisp, color-accurate animated GIFs."
                  checked={config.conversion.gifHighQualityPalette}
                  onToggle={() =>
                    updateConversion(
                      'gifHighQualityPalette',
                      !config.conversion.gifHighQualityPalette
                    )
                  }
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block">
                  <span className="text-xs font-medium text-slate-600">GIF / WebP FPS</span>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={config.conversion.gifFps}
                    onChange={(e) =>
                      updateConversion('gifFps', Math.min(30, Math.max(1, Number(e.target.value) || 12)))
                    }
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono tabular-nums"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-slate-600">GIF / WebP Width (px)</span>
                  <input
                    type="number"
                    min={160}
                    max={1920}
                    step={20}
                    value={config.conversion.gifWidth}
                    onChange={(e) =>
                      updateConversion(
                        'gifWidth',
                        Math.min(1920, Math.max(160, Number(e.target.value) || 640))
                      )
                    }
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono tabular-nums"
                  />
                </label>
              </div>
            </div>
          </>
        )}

        {section === 'frames' && (
          <>
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
                  Frame Extraction Engine
                </h1>
                <p className="text-sm text-slate-500 mt-1">
                  All 7 extraction strategies ship in every workflow. Pick your default mode and output image specs.
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenFrameLab}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <span>Test in Frame Lab</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
              <h2 className="text-sm font-semibold text-slate-900">Default Extraction Mode</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {FRAME_MODE_OPTIONS.map((m) => {
                  const active = config.frames.defaultMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => updateFrames('defaultMode', m.id)}
                      className={`text-left p-3.5 rounded-md border transition-colors ${
                        active
                          ? 'border-blue-600 bg-blue-50/50'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-slate-900">{m.title}</span>
                        {active && <Check className="w-4 h-4 text-blue-600 shrink-0" />}
                      </div>
                      <p className="text-xs text-slate-500 mt-1 leading-relaxed">{m.desc}</p>
                    </button>
                  );
                })}
              </div>

              <div className="border-t border-slate-200 pt-5 space-y-4">
                {config.frames.defaultMode === 'interval' && (
                  <label className="block max-w-xs">
                    <span className="text-xs font-medium text-slate-600">
                      Capture interval (seconds between frames)
                    </span>
                    <input
                      type="number"
                      min={0.1}
                      max={3600}
                      step={0.5}
                      value={config.frames.intervalSeconds}
                      onChange={(e) =>
                        updateFrames('intervalSeconds', Math.max(0.1, Number(e.target.value) || 1))
                      }
                      className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono tabular-nums"
                    />
                  </label>
                )}

                {config.frames.defaultMode === 'count' && (
                  <label className="block max-w-xs">
                    <span className="text-xs font-medium text-slate-600">
                      Exact number of frames to extract
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={10000}
                      value={config.frames.targetCount}
                      onChange={(e) =>
                        updateFrames('targetCount', Math.max(1, Math.round(Number(e.target.value) || 1)))
                      }
                      className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono tabular-nums"
                    />
                  </label>
                )}

                {config.frames.defaultMode === 'timestamps' && (
                  <label className="block">
                    <span className="text-xs font-medium text-slate-600">
                      Comma-separated timestamps (HH:MM:SS or seconds)
                    </span>
                    <input
                      type="text"
                      value={config.frames.timestampsList}
                      onChange={(e) => updateFrames('timestampsList', e.target.value)}
                      className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono"
                      placeholder="00:00:03, 00:00:15, 00:01:02"
                    />
                  </label>
                )}

                {config.frames.defaultMode === 'scene' && (
                  <label className="block max-w-sm">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-600">
                        Scene change threshold
                      </span>
                      <span className="text-xs font-mono text-slate-700 tabular-nums">
                        {config.frames.sceneThreshold.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.05}
                      max={0.95}
                      step={0.05}
                      value={config.frames.sceneThreshold}
                      onChange={(e) => updateFrames('sceneThreshold', Number(e.target.value))}
                      className="mt-2.5 w-full accent-blue-600"
                    />
                    <div className="flex justify-between text-[11px] text-slate-400 mt-1">
                      <span>0.05 · Very sensitive</span>
                      <span>0.35 · Balanced</span>
                      <span>0.95 · Hard cuts</span>
                    </div>
                  </label>
                )}

                {config.frames.defaultMode === 'contact_sheet' && (
                  <div className="grid grid-cols-2 gap-4 max-w-xs">
                    <label className="block">
                      <span className="text-xs font-medium text-slate-600">Columns</span>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={config.frames.contactSheetCols}
                        onChange={(e) =>
                          updateFrames(
                            'contactSheetCols',
                            Math.min(10, Math.max(1, Number(e.target.value) || 4))
                          )
                        }
                        className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono tabular-nums"
                      />
                    </label>
                    <label className="block">
                      <span className="text-xs font-medium text-slate-600">Rows</span>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={config.frames.contactSheetRows}
                        onChange={(e) =>
                          updateFrames(
                            'contactSheetRows',
                            Math.min(10, Math.max(1, Number(e.target.value) || 3))
                          )
                        }
                        className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono tabular-nums"
                      />
                    </label>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="block">
                    <span className="text-xs font-medium text-slate-600">Optional Start Time</span>
                    <input
                      type="text"
                      value={config.frames.startTime}
                      onChange={(e) => updateFrames('startTime', e.target.value)}
                      className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono"
                      placeholder="00:00:00"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium text-slate-600">Optional End Time</span>
                    <input
                      type="text"
                      value={config.frames.endTime}
                      onChange={(e) => updateFrames('endTime', e.target.value)}
                      className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono"
                      placeholder="Leave empty for full video"
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
              <h2 className="text-sm font-semibold text-slate-900">Image Output &amp; Packaging</h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <label className="block">
                  <span className="text-xs font-medium text-slate-600">Image Format</span>
                  <select
                    value={config.frames.outputFormat}
                    onChange={(e) => updateFrames('outputFormat', e.target.value as FrameFormat)}
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono"
                  >
                    <option value="png">PNG (Lossless)</option>
                    <option value="jpg">JPEG (Compact)</option>
                    <option value="webp">WebP (Modern)</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-slate-600">Resize Width</span>
                  <select
                    value={config.frames.scaleWidth}
                    onChange={(e) =>
                      updateFrames(
                        'scaleWidth',
                        e.target.value as WorkflowConfig['frames']['scaleWidth']
                      )
                    }
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md"
                  >
                    <option value="original">Original width</option>
                    <option value="1920">1920 px</option>
                    <option value="1280">1280 px</option>
                    <option value="960">960 px</option>
                    <option value="640">640 px</option>
                    <option value="480">480 px</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-slate-600">Filename Pattern</span>
                  <select
                    value={config.frames.namingPattern}
                    onChange={(e) =>
                      updateFrames(
                        'namingPattern',
                        e.target.value as WorkflowConfig['frames']['namingPattern']
                      )
                    }
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md"
                  >
                    <option value="sequential">frame_0001.png</option>
                    <option value="timestamp">frame_00m05s.png</option>
                    <option value="sequential_timestamp">frame_0001_00m05s.png</option>
                  </select>
                </label>
              </div>

              {config.frames.outputFormat !== 'png' && (
                <label className="block max-w-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-600">
                      Compression Scale (1 = crispest, 31 = smallest)
                    </span>
                    <span className="text-xs font-mono text-slate-700 tabular-nums">
                      q:{config.frames.jpegQuality}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={31}
                    value={config.frames.jpegQuality}
                    onChange={(e) => updateFrames('jpegQuality', Number(e.target.value))}
                    className="mt-2 w-full accent-blue-600"
                  />
                </label>
              )}

              <div className="border-t border-slate-200 pt-2">
                <ToggleRow
                  label="Bundle Outputs as Zip Archive"
                  description="Packages all extracted frames into a single timestamped .zip for one-click download."
                  checked={config.frames.zipFrames}
                  onToggle={() => updateFrames('zipFrames', !config.frames.zipFrames)}
                />
                <ToggleRow
                  label="Write JSON Manifest File"
                  description="Creates manifest.json alongside frames with source duration, mode, count, and filenames."
                  checked={config.frames.includeManifestJson}
                  onToggle={() =>
                    updateFrames('includeManifestJson', !config.frames.includeManifestJson)
                  }
                />
              </div>
            </div>
          </>
        )}

        {section === 'extras' && (
          <>
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
                Additional Media Operations
              </h1>
              <p className="text-sm text-slate-500 mt-1">
                Toggle optional utilities to expose in your GitHub Actions menu and customize their defaults.
              </p>
            </div>

            {(['Editing', 'Audio', 'Visual & Privacy', 'Input Sources'] as const).map((group) => {
              const items = EXTRA_FEATURE_LIST.filter((f) => f.group === group);
              return (
                <div key={group} className="bg-white border border-slate-200 rounded-lg p-6">
                  <h2 className="text-sm font-semibold text-slate-900 mb-2">{group}</h2>
                  <div>
                    {items.map((item) => (
                      <ToggleRow
                        key={item.key}
                        label={item.title}
                        description={item.desc}
                        checked={Boolean(config.extras[item.key])}
                        onToggle={() =>
                          updateExtras(item.key, !config.extras[item.key] as never)
                        }
                      />
                    ))}
                  </div>
                </div>
              );
            })}

            <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
              <h2 className="text-sm font-semibold text-slate-900">Utility Defaults</h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <label className="block">
                  <span className="text-xs font-medium text-slate-600">Target Size (MB)</span>
                  <input
                    type="number"
                    min={1}
                    max={2000}
                    value={config.extras.defaultTargetSizeMb}
                    onChange={(e) =>
                      updateExtras(
                        'defaultTargetSizeMb',
                        Math.max(1, Number(e.target.value) || 25)
                      )
                    }
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono tabular-nums"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-slate-600">Target Loudness (LUFS)</span>
                  <select
                    value={config.extras.defaultLufs}
                    onChange={(e) =>
                      updateExtras('defaultLufs', Number(e.target.value) as -14 | -16 | -23)
                    }
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono"
                  >
                    <option value={-14}>-14 LUFS (YouTube / Music)</option>
                    <option value={-16}>-16 LUFS (Podcasts)</option>
                    <option value={-23}>-23 LUFS (Broadcast EBU)</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-slate-600">Default Speed Factor</span>
                  <input
                    type="number"
                    min={0.25}
                    max={8}
                    step={0.25}
                    value={config.extras.defaultSpeed}
                    onChange={(e) =>
                      updateExtras(
                        'defaultSpeed',
                        Math.min(8, Math.max(0.25, Number(e.target.value) || 2))
                      )
                    }
                    className="mt-1.5 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono tabular-nums"
                  />
                </label>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Right Sticky Live Command & Summary Column */}
      <div className="xl:col-span-5 xl:sticky xl:top-20 space-y-5">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-slate-900">Workflow Footprint</h2>
            <button
              type="button"
              onClick={onOpenFiles}
              className="text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap shrink-0"
            >
              Inspect repo files
            </button>
          </div>
          <div className="grid grid-cols-3 gap-4 pt-1 border-t border-slate-100">
            <div>
              <div className="text-xs text-slate-500">Menu ops</div>
              <div className="text-xl font-semibold text-slate-900 tabular-nums mt-0.5">
                {enabledOpsCount}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Dispatch inputs</div>
              <div className="text-xl font-semibold text-slate-900 tabular-nums mt-0.5">
                {dispatchInputsCount}
                <span className="text-xs font-normal text-slate-400"> / 25</span>
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Formats</div>
              <div className="text-xl font-semibold text-slate-900 tabular-nums mt-0.5">
                {config.conversion.enabledVideoFormats.length +
                  config.conversion.enabledAudioFormats.length}
              </div>
            </div>
          </div>
          <div className="text-xs text-slate-500 leading-relaxed border-t border-slate-100 pt-3">
            Includes{' '}
            <span className="font-mono text-slate-700">.github/workflows/{config.workflowFileName}</span>
            {config.triggers.onPushToInput && (
              <>
                , <span className="font-mono text-slate-700">auto-process.yml</span>
              </>
            )}
            {config.triggers.parallelMatrixWorkflow && (
              <>
                , <span className="font-mono text-slate-700">batch-matrix.yml</span>
              </>
            )}
            {config.triggers.cleanupReleasesWorkflow && (
              <>
                , <span className="font-mono text-slate-700">cleanup-releases.yml</span>
              </>
            )}
            {config.triggers.cleanupInboxWorkflow && (
              <>
                , <span className="font-mono text-slate-700">cleanup-inbox.yml</span>
              </>
            )}
            {config.triggers.youtubeToMp3Workflow && (
              <>
                , <span className="font-mono text-slate-700">youtube-to-mp3.yml</span>
              </>
            )}
            , plus shell scripts and README.
          </div>
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-slate-900">Live FFmpeg Preview</h2>
            <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-md">
              {(
                [
                  { id: 'video', label: 'Video' },
                  { id: 'audio', label: 'Audio' },
                  { id: 'frames', label: 'Frames' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPreviewTab(tab.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    activePreviewMode === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <CodeViewer
            title={
              activePreviewMode === 'frames'
                ? 'scripts/extract_frames.sh'
                : 'scripts/convert_media.sh'
            }
            subtitle={
              activePreviewMode === 'frames'
                ? config.frames.defaultMode
                : activePreviewMode === 'video'
                ? config.conversion.defaultVideoFormat
                : config.conversion.defaultAudioFormat
            }
            code={previewCode}
            language="bash"
            showLineNumbers={false}
            compact
            maxHeightClass="max-h-[340px]"
          />
        </div>
      </div>
    </div>
  );
}
