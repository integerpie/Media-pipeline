import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Trash2, Upload } from 'lucide-react';
import type { FrameMode, VideoSampleMeta, WorkflowConfig } from '../types/workflow';
import {
  buildFramePreviewCommand,
  computePlannedFrames,
  estimateSingleFrameBytes,
  formatBytes,
  formatTimecode,
} from '../lib/commandBuilder';
import { CodeViewer } from './CodeViewer';

interface FrameLabViewProps {
  config: WorkflowConfig;
  onChange: (next: WorkflowConfig) => void;
}

interface CapturedFrame {
  index: number;
  timeSec: number;
  formattedTime: string;
  fileName: string;
  dataUrl: string;
}

const DEFAULT_SIM_MEDIA: VideoSampleMeta = {
  name: 'demo_clip_1080p.mp4',
  durationSec: 90,
  fps: 30,
  width: 1920,
  height: 1080,
  isRealFile: false,
};

export function FrameLabView({ config, onChange }: FrameLabViewProps) {
  const [media, setMedia] = useState<VideoSampleMeta>(DEFAULT_SIM_MEDIA);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [captured, setCaptured] = useState<CapturedFrame[]>([]);
  const [isCapturing, setIsCapturing] = useState(false);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  const updateFrames = <K extends keyof WorkflowConfig['frames']>(
    key: K,
    value: WorkflowConfig['frames'][K]
  ) => {
    onChange({
      ...config,
      frames: { ...config.frames, [key]: value },
    });
  };

  const loadLocalFile = (file: File) => {
    if (!file.type.startsWith('video/')) {
      setCaptureError('Please choose a browser-playable video file (MP4, WebM, MOV).');
      return;
    }
    setCaptureError(null);
    setCaptured([]);
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    const nextUrl = URL.createObjectURL(file);
    setVideoUrl(nextUrl);

    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.src = nextUrl;
    probe.onloadedmetadata = () => {
      setMedia({
        name: file.name,
        durationSec: Math.max(0.5, probe.duration || 10),
        fps: 30,
        width: probe.videoWidth || 1280,
        height: probe.videoHeight || 720,
        sizeBytes: file.size,
        isRealFile: true,
      });
    };
    probe.onerror = () => {
      setCaptureError('Could not read metadata for this codec in the browser. You can still plan frames manually.');
    };
  };

  const clearLocalFile = () => {
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    setVideoUrl(null);
    setCaptured([]);
    setCaptureError(null);
    setMedia(DEFAULT_SIM_MEDIA);
  };

  const plan = useMemo(() => computePlannedFrames(config, media), [config, media]);

  const singleFrameBytes = useMemo(
    () =>
      estimateSingleFrameBytes(
        media.width,
        media.height,
        config.frames.outputFormat,
        config.frames.scaleWidth,
        config.frames.jpegQuality
      ),
    [media.width, media.height, config.frames.outputFormat, config.frames.scaleWidth, config.frames.jpegQuality]
  );

  const totalEstBytes = useMemo(() => {
    if (config.frames.defaultMode === 'contact_sheet') {
      return Math.round(singleFrameBytes * 1.4);
    }
    return singleFrameBytes * plan.totalEstimatedCount;
  }, [config.frames.defaultMode, singleFrameBytes, plan.totalEstimatedCount]);

  const ffmpegCommand = useMemo(
    () => buildFramePreviewCommand(config, `input/${media.name}`),
    [config, media.name]
  );

  const handleCaptureFrames = async () => {
    const videoEl = videoRef.current;
    if (!videoEl || !videoUrl) return;
    setIsCapturing(true);
    setCaptureError(null);
    setCaptured([]);

    const targets = plan.frames.slice(0, 12); // Cap live browser capture for responsiveness
    const results: CapturedFrame[] = [];
    const canvas = document.createElement('canvas');
    const maxW =
      config.frames.scaleWidth === 'original'
        ? Math.min(960, videoEl.videoWidth || 640)
        : Math.min(960, Number(config.frames.scaleWidth));
    const ratio = (videoEl.videoHeight || 360) / Math.max(1, videoEl.videoWidth || 640);
    canvas.width = Math.max(160, maxW);
    canvas.height = Math.max(90, Math.round(canvas.width * ratio));
    const ctx = canvas.getContext('2d');

    if (!ctx) {
      setIsCapturing(false);
      setCaptureError('Canvas context unavailable in this browser.');
      return;
    }

    const mime =
      config.frames.outputFormat === 'jpg'
        ? 'image/jpeg'
        : config.frames.outputFormat === 'webp'
        ? 'image/webp'
        : 'image/png';
    const quality =
      config.frames.outputFormat === 'png'
        ? undefined
        : Math.max(0.25, 1 - (config.frames.jpegQuality - 1) * 0.025);

    try {
      for (const frame of targets) {
        await new Promise<void>((resolve, reject) => {
          const onSeeked = () => {
            videoEl.removeEventListener('seeked', onSeeked);
            resolve();
          };
          const onErr = () => {
            videoEl.removeEventListener('error', onErr);
            reject(new Error('Seek failed'));
          };
          videoEl.addEventListener('seeked', onSeeked);
          videoEl.addEventListener('error', onErr);
          videoEl.currentTime = Math.min(Math.max(0, frame.timeSec), Math.max(0, videoEl.duration - 0.05));
        });
        ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL(mime, quality);
        results.push({
          index: frame.index,
          timeSec: frame.timeSec,
          formattedTime: frame.formattedTime,
          fileName: frame.fileName,
          dataUrl,
        });
      }
      setCaptured(results);
    } catch {
      setCaptureError('Could not decode one or more frames from this video file.');
    } finally {
      setIsCapturing(false);
    }
  };

  const downloadCaptured = (frame: CapturedFrame) => {
    const a = document.createElement('a');
    a.href = frame.dataUrl;
    a.download = frame.fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const startPct = (plan.effectiveStart / Math.max(0.1, media.durationSec)) * 100;
  const endPct = (plan.effectiveEnd / Math.max(0.1, media.durationSec)) * 100;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Frame Extraction Lab
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Simulate frame intervals, counts, and timestamps — or drop a local video to capture real preview frames in your browser.
          </p>
        </div>
        {media.isRealFile && (
          <button
            type="button"
            onClick={clearLocalFile}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Remove video</span>
          </button>
        )}
      </div>

      {/* Drop Zone & Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Source Video</h2>
            <span className="text-xs text-slate-500">
              {media.isRealFile ? 'Local browser file' : 'Simulated clip'}
            </span>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file) loadLocalFile(file);
            }}
            className={`rounded-md border border-dashed p-5 text-center transition-colors ${
              isDragging
                ? 'border-blue-600 bg-blue-50'
                : 'border-slate-300 bg-slate-50 hover:border-slate-400'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="video/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) loadLocalFile(file);
              }}
            />
            <Upload className="w-5 h-5 text-slate-400 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-800 truncate">{media.name}</p>
            <p className="text-xs text-slate-500 mt-1 tabular-nums">
              {formatTimecode(media.durationSec)} · {media.width}×{media.height}
              {media.sizeBytes ? ` · ${formatBytes(media.sizeBytes)}` : ''}
            </p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="mt-3 px-3.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors"
            >
              {media.isRealFile ? 'Replace local video' : 'Load local video (optional)'}
            </button>
          </div>

          {!media.isRealFile && (
            <div className="grid grid-cols-3 gap-3 pt-1">
              <label className="block">
                <span className="text-xs font-medium text-slate-600">Duration (s)</span>
                <input
                  type="number"
                  min={1}
                  max={7200}
                  value={media.durationSec}
                  onChange={(e) =>
                    setMedia({
                      ...media,
                      durationSec: Math.max(1, Number(e.target.value) || 60),
                    })
                  }
                  className="mt-1 w-full px-2.5 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono tabular-nums"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-600">FPS</span>
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={media.fps}
                  onChange={(e) =>
                    setMedia({ ...media, fps: Math.max(1, Math.min(120, Number(e.target.value) || 30)) })
                  }
                  className="mt-1 w-full px-2.5 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono tabular-nums"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-600">Width (px)</span>
                <select
                  value={media.width}
                  onChange={(e) => {
                    const w = Number(e.target.value);
                    const h = w === 3840 ? 2160 : w === 1920 ? 1080 : w === 1280 ? 720 : 480;
                    setMedia({ ...media, width: w, height: h });
                  }}
                  className="mt-1 w-full px-2 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono"
                >
                  <option value={3840}>3840</option>
                  <option value={1920}>1920</option>
                  <option value={1280}>1280</option>
                  <option value={854}>854</option>
                </select>
              </label>
            </div>
          )}

          {videoUrl && (
            <video
              ref={videoRef}
              src={videoUrl}
              muted
              playsInline
              className="hidden"
              preload="auto"
            />
          )}

          {captureError && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
              {captureError}
            </p>
          )}
        </div>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-slate-900">Extraction Parameters</h2>
            <div className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-md">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'interval', label: 'Interval' },
                  { id: 'count', label: 'Count' },
                  { id: 'timestamps', label: 'Timestamps' },
                  { id: 'scene', label: 'Scene' },
                  { id: 'keyframes', label: 'Keyframes' },
                  { id: 'contact_sheet', label: 'Grid' },
                ] as Array<{ id: FrameMode; label: string }>
              ).map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => updateFrames('defaultMode', mode.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    config.frames.defaultMode === mode.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {mode.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {config.frames.defaultMode === 'interval' && (
              <label className="block">
                <span className="text-xs font-medium text-slate-600">Every N seconds</span>
                <input
                  type="number"
                  min={0.1}
                  max={3600}
                  step={0.5}
                  value={config.frames.intervalSeconds}
                  onChange={(e) =>
                    updateFrames('intervalSeconds', Math.max(0.1, Number(e.target.value) || 1))
                  }
                  className="mt-1 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono tabular-nums"
                />
              </label>
            )}
            {config.frames.defaultMode === 'count' && (
              <label className="block">
                <span className="text-xs font-medium text-slate-600">Exact frame count</span>
                <input
                  type="number"
                  min={1}
                  max={10000}
                  value={config.frames.targetCount}
                  onChange={(e) =>
                    updateFrames('targetCount', Math.max(1, Math.round(Number(e.target.value) || 1)))
                  }
                  className="mt-1 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono tabular-nums"
                />
              </label>
            )}
            {config.frames.defaultMode === 'timestamps' && (
              <label className="block sm:col-span-2">
                <span className="text-xs font-medium text-slate-600">Timestamps (comma-separated)</span>
                <input
                  type="text"
                  value={config.frames.timestampsList}
                  onChange={(e) => updateFrames('timestampsList', e.target.value)}
                  className="mt-1 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono"
                />
              </label>
            )}
            {config.frames.defaultMode === 'scene' && (
              <label className="block">
                <span className="text-xs font-medium text-slate-600">
                  Threshold ({config.frames.sceneThreshold.toFixed(2)})
                </span>
                <input
                  type="range"
                  min={0.05}
                  max={0.95}
                  step={0.05}
                  value={config.frames.sceneThreshold}
                  onChange={(e) => updateFrames('sceneThreshold', Number(e.target.value))}
                  className="mt-3 w-full accent-blue-600"
                />
              </label>
            )}
            {config.frames.defaultMode === 'contact_sheet' && (
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="text-xs font-medium text-slate-600">Cols</span>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={config.frames.contactSheetCols}
                    onChange={(e) =>
                      updateFrames('contactSheetCols', Math.max(1, Math.min(10, Number(e.target.value) || 4)))
                    }
                    className="mt-1 w-full px-2.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono tabular-nums"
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
                      updateFrames('contactSheetRows', Math.max(1, Math.min(10, Number(e.target.value) || 3)))
                    }
                    className="mt-1 w-full px-2.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono tabular-nums"
                  />
                </label>
              </div>
            )}

            <label className="block">
              <span className="text-xs font-medium text-slate-600">Start trim</span>
              <input
                type="text"
                value={config.frames.startTime}
                onChange={(e) => updateFrames('startTime', e.target.value)}
                placeholder="00:00:00"
                className="mt-1 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-600">End trim</span>
              <input
                type="text"
                value={config.frames.endTime}
                onChange={(e) => updateFrames('endTime', e.target.value)}
                placeholder="Full clip"
                className="mt-1 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono"
              />
            </label>
          </div>

          {/* Metrics Row */}
          <div className="grid grid-cols-3 gap-4 border-t border-slate-100 pt-4">
            <div>
              <div className="text-xs text-slate-500">
                {config.frames.defaultMode === 'contact_sheet' ? 'Grid tiles' : 'Estimated frames'}
              </div>
              <div className="text-2xl font-semibold text-slate-900 tabular-nums mt-0.5">
                {plan.totalEstimatedCount.toLocaleString()}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Approx. per frame</div>
              <div className="text-2xl font-semibold text-slate-900 tabular-nums mt-0.5">
                {formatBytes(singleFrameBytes)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Est. total output</div>
              <div className="text-2xl font-semibold text-slate-900 tabular-nums mt-0.5">
                {formatBytes(totalEstBytes)}
              </div>
            </div>
          </div>

          {/* Timeline Visualizer */}
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between text-xs text-slate-500 tabular-nums font-mono">
              <span>00:00.00</span>
              <span>
                Active range: {formatTimecode(plan.effectiveStart)} – {formatTimecode(plan.effectiveEnd)}
              </span>
              <span>{formatTimecode(media.durationSec)}</span>
            </div>
            <div className="relative h-14 rounded-md bg-slate-100 border border-slate-200 overflow-hidden">
              {/* Active trimmed span highlight */}
              <div
                className="absolute inset-y-0 bg-blue-100/70 border-x border-blue-400"
                style={{
                  left: `${Math.max(0, startPct)}%`,
                  width: `${Math.max(1, endPct - startPct)}%`,
                }}
              />
              {/* Frame markers */}
              {plan.frames.map((frame) => {
                const pct = (frame.timeSec / Math.max(0.1, media.durationSec)) * 100;
                return (
                  <div
                    key={`${frame.index}-${frame.timeSec}`}
                    title={`#${frame.index} · ${frame.formattedTime} · ${frame.fileName}`}
                    className="absolute top-1.5 bottom-1.5 w-[2px] bg-blue-600/80 hover:bg-blue-900 transition-colors"
                    style={{ left: `${Math.min(99.5, Math.max(0.5, pct))}%` }}
                  />
                );
              })}
            </div>
            {plan.totalEstimatedCount > plan.frames.length && (
              <p className="text-[11px] text-slate-500">
                Showing first {plan.frames.length} markers out of {plan.totalEstimatedCount.toLocaleString()} planned frames for clarity.
              </p>
            )}
          </div>

          {media.isRealFile && (
            <div className="flex items-center justify-between gap-4 pt-2 border-t border-slate-100">
              <p className="text-xs text-slate-500">
                Captures up to 12 live thumbnail previews directly from your local video file.
              </p>
              <button
                type="button"
                onClick={handleCaptureFrames}
                disabled={isCapturing}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                {isCapturing ? 'Capturing…' : 'Capture Preview Frames'}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Captured real frames */}
      {captured.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-sm font-semibold text-slate-900">
              Captured Browser Preview ({captured.length})
            </h2>
            <span className="text-xs text-slate-500 font-mono uppercase">
              {config.frames.outputFormat}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
            {captured.map((frame) => (
              <div
                key={frame.index}
                className="rounded-md border border-slate-200 overflow-hidden bg-slate-50"
              >
                <img
                  src={frame.dataUrl}
                  alt={`Extracted frame at ${frame.formattedTime}`}
                  className="w-full aspect-video object-cover bg-slate-900"
                />
                <div className="px-2.5 py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-mono font-medium text-slate-900 truncate tabular-nums">
                      {frame.formattedTime}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 truncate">
                      {frame.fileName}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => downloadCaptured(frame)}
                    className="p-1.5 text-slate-600 hover:text-blue-600 hover:bg-slate-200/70 rounded transition-colors shrink-0"
                    aria-label={`Download ${frame.fileName}`}
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Command + Schedule Table */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-6 space-y-2.5">
          <h2 className="text-sm font-semibold text-slate-900">Generated FFmpeg Command</h2>
          <CodeViewer
            title={`scripts/extract_frames.sh · ${config.frames.defaultMode}`}
            code={ffmpegCommand}
            language="bash"
            showLineNumbers={false}
            compact
            maxHeightClass="max-h-[340px]"
          />
        </div>

        <div className="xl:col-span-6 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Planned Frame Schedule</h2>
            <span className="text-xs text-slate-500 tabular-nums">
              {Math.min(plan.frames.length, 40)} of {plan.totalEstimatedCount.toLocaleString()} shown
            </span>
          </div>
          <div className="max-h-[300px] overflow-auto scroll-slim">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200">
                <tr className="text-xs font-medium text-slate-500">
                  <th className="py-2 px-4 w-12">#</th>
                  <th className="py-2 px-3">Timestamp</th>
                  <th className="py-2 px-3">Filename</th>
                  <th className="py-2 px-4 text-right">Rule</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {plan.frames.slice(0, 40).map((f) => (
                  <tr key={`${f.index}-${f.fileName}`} className="hover:bg-slate-50">
                    <td className="py-2 px-4 font-mono text-slate-500 tabular-nums">{f.index}</td>
                    <td className="py-2 px-3 font-mono text-slate-900 tabular-nums">
                      {f.formattedTime}
                    </td>
                    <td className="py-2 px-3 font-mono text-slate-700 truncate max-w-[180px]">
                      {f.fileName}
                    </td>
                    <td className="py-2 px-4 text-right text-slate-500 whitespace-nowrap">
                      {f.reason}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
