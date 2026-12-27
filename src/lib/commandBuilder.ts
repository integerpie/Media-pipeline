import type {
  AudioFormat,
  FrameFormat,
  PlannedFrame,
  VideoFormat,
  VideoSampleMeta,
  WorkflowConfig,
} from '../types/workflow';

export function formatTimecode(seconds: number): string {
  const safe = Math.max(0, seconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 100);
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  if (hrs > 0) {
    return `${pad(hrs)}:${pad(mins)}:${pad(secs)}.${pad(ms)}`;
  }
  return `${pad(mins)}:${pad(secs)}.${pad(ms)}`;
}

export function formatShortFileTime(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds * 10) / 10);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.round((safe - Math.floor(safe)) * 10);
  const pad = (n: number) => String(n).padStart(2, '0');
  return tenths > 0 ? `${pad(mins)}m${pad(secs)}s${tenths}` : `${pad(mins)}m${pad(secs)}s`;
}

export function parseTimecode(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return Number(trimmed);
  }
  const parts = trimmed.split(':').map((p) => Number(p.trim()));
  if (parts.some((n) => Number.isNaN(n) || n < 0)) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function getExtensionForVideo(format: VideoFormat): string {
  return format === 'webp_anim' ? 'webp' : format;
}

export function getExtensionForAudio(format: AudioFormat): string {
  return format === 'alac' ? 'm4a' : format;
}

export function buildConversionPreviewCommand(
  config: WorkflowConfig,
  mode: 'video' | 'audio' = 'video',
  inputFile = 'input/sample.mp4'
): string {
  const c = config.conversion;
  const outputDir = config.outputDir || 'output';

  if (mode === 'audio') {
    const ext = getExtensionForAudio(c.defaultAudioFormat);
    const outFile = `${outputDir}/sample.${ext}`;
    const args: string[] = ['ffmpeg -y -i', `"${inputFile}"`, '-vn'];

    const codecMap: Record<AudioFormat, string> = {
      mp3: 'libmp3lame',
      m4a: 'aac',
      flac: 'flac',
      wav: 'pcm_s16le',
      ogg: 'libvorbis',
      opus: 'libopus',
      alac: 'alac',
    };
    args.push('-c:a', codecMap[c.defaultAudioFormat]);

    if (!['flac', 'wav', 'alac'].includes(c.defaultAudioFormat)) {
      args.push('-b:a', c.defaultAudioBitrate);
    }
    if (c.defaultSampleRate !== 'keep') {
      args.push('-ar', c.defaultSampleRate);
    }
    if (c.defaultChannels !== 'keep') {
      args.push('-ac', c.defaultChannels);
    }
    if (config.extras.loudnessNormalize) {
      args.push('-af', `"loudnorm=I=${config.extras.defaultLufs}:TP=-1.5:LRA=11"`);
    }
    if (!config.keepOriginalMetadata) {
      args.push('-map_metadata', '-1');
    }
    args.push(`"${outFile}"`);
    return args.join(' \\\n  ');
  }

  const ext = getExtensionForVideo(c.defaultVideoFormat);
  const outFile = `${outputDir}/sample.${ext}`;

  if (c.defaultVideoFormat === 'gif') {
    const vfParts = [`fps=${c.gifFps}`, `scale=${c.gifWidth}:-1:flags=lanczos`];
    if (c.gifHighQualityPalette) {
      return `ffmpeg -y -i "${inputFile}" \\\n  -vf "${vfParts.join(',')},split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=5" \\\n  -loop 0 "${outFile}"`;
    }
    return `ffmpeg -y -i "${inputFile}" -vf "${vfParts.join(',')}" -loop 0 "${outFile}"`;
  }

  if (c.defaultVideoFormat === 'webp_anim') {
    return `ffmpeg -y -i "${inputFile}" \\\n  -vf "fps=${c.gifFps},scale=${c.gifWidth}:-1:flags=lanczos" \\\n  -c:v libwebp -lossless 0 -q:v 75 -loop 0 -an "${outFile}"`;
  }

  const filters: string[] = [];
  if (c.defaultResolution !== 'original') {
    const [w, h] = c.defaultResolution.split('x');
    if (c.defaultResolution === '1080x1920' || c.defaultResolution === '1080x1080') {
      filters.push(`scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`);
    } else {
      filters.push(`scale=${w}:${h}:force_original_aspect_ratio=decrease`);
    }
  }
  if (c.defaultFps !== 'original') {
    filters.push(`fps=${c.defaultFps}`);
  }

  const args: string[] = [`ffmpeg -y -i "${inputFile}"`];
  if (filters.length > 0 && c.defaultVideoCodec !== 'copy') {
    args.push(`-vf "${filters.join(',')}"`);
  }

  if (c.defaultVideoFormat === 'webm') {
    const vCodec = c.defaultVideoCodec === 'libaom-av1' ? 'libaom-av1' : 'libvpx-vp9';
    args.push(`-c:v ${vCodec} -crf ${c.defaultCrf} -b:v 0`);
    args.push(`-c:a libopus -b:a ${c.defaultAudioBitrate}`);
  } else if (c.defaultVideoFormat === 'mov' && c.defaultVideoCodec === 'prores_ks') {
    args.push(`-c:v prores_ks -profile:v 3 -pix_fmt yuv422p10le`);
    args.push(`-c:a pcm_s16le`);
  } else if (c.defaultVideoCodec === 'copy') {
    args.push(`-c copy`);
  } else {
    args.push(`-c:v ${c.defaultVideoCodec} -preset ${c.encodingPreset} -crf ${c.defaultCrf}`);
    if (c.defaultVideoCodec === 'libx264' || c.defaultVideoCodec === 'libx265') {
      args.push(`-pix_fmt yuv420p`);
    }
    args.push(`-c:a ${c.defaultAudioCodec} -b:a ${c.defaultAudioBitrate}`);
    if (c.defaultSampleRate !== 'keep') args.push(`-ar ${c.defaultSampleRate}`);
    if (c.defaultChannels !== 'keep') args.push(`-ac ${c.defaultChannels}`);
  }

  if (c.defaultVideoFormat === 'mp4' && c.webFastStart) {
    args.push(`-movflags +faststart`);
  }
  if (!config.keepOriginalMetadata) {
    args.push(`-map_metadata -1`);
  }
  args.push(`"${outFile}"`);
  return args.join(' \\\n  ');
}

export function buildFramePreviewCommand(
  config: WorkflowConfig,
  inputFile = 'input/sample.mp4'
): string {
  const f = config.frames;
  const outBase = `${config.outputDir || 'output'}/frames/sample`;
  const trimPrefix: string[] = [];
  if (f.startTime.trim()) trimPrefix.push(`-ss ${f.startTime.trim()}`);
  if (f.endTime.trim()) trimPrefix.push(`-to ${f.endTime.trim()}`);

  const scaleFilter = f.scaleWidth !== 'original' ? `,scale=${f.scaleWidth}:-1` : '';
  const qualityFlag =
    f.outputFormat === 'jpg'
      ? `-q:v ${f.jpegQuality}`
      : f.outputFormat === 'webp'
      ? `-q:v ${Math.max(10, 100 - f.jpegQuality * 4)}`
      : `-compression_level 3`;

  const trimStr = trimPrefix.length > 0 ? ` ${trimPrefix.join(' ')}` : '';
  const pattern = `${outBase}_%04d.${f.outputFormat}`;

  switch (f.defaultMode) {
    case 'all':
      return `ffmpeg -y${trimStr} -i "${inputFile}" \\\n  ${scaleFilter ? `-vf "${scaleFilter.slice(1)}" \\\n  ` : ''}-vsync 0 ${qualityFlag} "${pattern}"`;
    case 'interval': {
      const interval = Math.max(0.1, f.intervalSeconds || 1);
      return `ffmpeg -y${trimStr} -i "${inputFile}" \\\n  -vf "fps=1/${interval}${scaleFilter}" ${qualityFlag} "${pattern}"`;
    }
    case 'count': {
      const count = Math.max(1, Math.round(f.targetCount || 1));
      return `DURATION=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "${inputFile}")\nFPS=$(awk -v d="$DURATION" -v n="${count}" 'BEGIN { printf "%.6f", n / d }')\nffmpeg -y${trimStr} -i "${inputFile}" \\\n  -vf "fps=$FPS${scaleFilter}" -frames:v ${count} ${qualityFlag} "${pattern}"`;
    }
    case 'timestamps': {
      const first = (f.timestampsList.split(',')[0] || '00:00:05').trim();
      return `# Loops over each timestamp in: "${f.timestampsList}"\nffmpeg -y -ss ${first} -i "${inputFile}" \\\n  -frames:v 1${scaleFilter ? ` -vf "${scaleFilter.slice(1)}"` : ''} ${qualityFlag} "${outBase}_ts_0001.${f.outputFormat}"`;
    }
    case 'scene': {
      const threshold = Math.min(0.95, Math.max(0.05, f.sceneThreshold));
      return `ffmpeg -y${trimStr} -i "${inputFile}" \\\n  -vf "select='gt(scene\\,${threshold})'${scaleFilter}" \\\n  -vsync vfr ${qualityFlag} "${pattern}"`;
    }
    case 'keyframes':
      return `ffmpeg -y${trimStr} -skip_frame nokey -i "${inputFile}" \\\n  ${scaleFilter ? `-vf "${scaleFilter.slice(1)}" \\\n  ` : ''}-vsync vfr -frame_pts true ${qualityFlag} "${pattern}"`;
    case 'contact_sheet': {
      const total = Math.max(1, f.contactSheetCols * f.contactSheetRows);
      const cellW = f.scaleWidth === 'original' ? 480 : Math.min(640, Number(f.scaleWidth));
      return `DURATION=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "${inputFile}")\nSTEP=$(awk -v d="$DURATION" -v n="${total}" 'BEGIN { printf "%.6f", n / d }')\nffmpeg -y${trimStr} -i "${inputFile}" \\\n  -vf "fps=$STEP,scale=${cellW}:-1,tile=${f.contactSheetCols}x${f.contactSheetRows}:padding=4:margin=8" \\\n  -frames:v 1 "${outBase}_contact_sheet.${f.outputFormat}"`;
    }
  }
}

export function estimateSingleFrameBytes(
  width: number,
  height: number,
  format: FrameFormat,
  scaleWidth: WorkflowConfig['frames']['scaleWidth'],
  jpegQuality: number
): number {
  const targetW = scaleWidth === 'original' ? width : Math.min(width, Number(scaleWidth));
  const targetH = Math.max(1, Math.round((height / Math.max(1, width)) * targetW));
  const pixels = targetW * targetH;
  if (format === 'png') {
    return Math.round(pixels * 0.95);
  }
  if (format === 'webp') {
    return Math.round(pixels * 0.14);
  }
  // jpg scale 2 (best) to 31 (smallest)
  const factor = 0.28 - (Math.min(31, Math.max(1, jpegQuality)) - 1) * 0.0075;
  return Math.round(pixels * Math.max(0.05, factor));
}

export function computePlannedFrames(
  config: WorkflowConfig,
  media: VideoSampleMeta
): { frames: PlannedFrame[]; totalEstimatedCount: number; effectiveStart: number; effectiveEnd: number } {
  const f = config.frames;
  const startRaw = parseTimecode(f.startTime);
  const endRaw = parseTimecode(f.endTime);
  const effectiveStart = startRaw !== null ? Math.min(Math.max(0, startRaw), media.durationSec) : 0;
  const effectiveEnd =
    endRaw !== null && endRaw > effectiveStart
      ? Math.min(endRaw, media.durationSec)
      : media.durationSec;
  const span = Math.max(0.1, effectiveEnd - effectiveStart);

  const makeName = (idx: number, t: number) => {
    const padded = String(idx).padStart(4, '0');
    const shortT = formatShortFileTime(t);
    if (f.namingPattern === 'timestamp') return `frame_${shortT}.${f.outputFormat}`;
    if (f.namingPattern === 'sequential_timestamp') return `frame_${padded}_${shortT}.${f.outputFormat}`;
    return `frame_${padded}.${f.outputFormat}`;
  };

  let rawPoints: Array<{ t: number; reason: string }> = [];
  let totalEstimatedCount = 0;

  switch (f.defaultMode) {
    case 'all': {
      totalEstimatedCount = Math.max(1, Math.round(span * media.fps));
      const previewCount = Math.min(totalEstimatedCount, 120);
      for (let i = 0; i < previewCount; i++) {
        const t = effectiveStart + (i / Math.max(1, previewCount - 1)) * span;
        rawPoints.push({
          t: totalEstimatedCount > previewCount ? t : effectiveStart + i / media.fps,
          reason: `Frame #${Math.round(i * (totalEstimatedCount / previewCount)) + 1}`,
        });
      }
      break;
    }
    case 'interval': {
      const step = Math.max(0.1, f.intervalSeconds || 1);
      totalEstimatedCount = Math.max(1, Math.floor(span / step) + 1);
      const cap = Math.min(totalEstimatedCount, 200);
      for (let i = 0; i < cap; i++) {
        const t = effectiveStart + i * step;
        if (t > effectiveEnd + 0.001) break;
        rawPoints.push({ t, reason: `Every ${step}s` });
      }
      break;
    }
    case 'count': {
      const count = Math.max(1, Math.round(f.targetCount || 1));
      totalEstimatedCount = count;
      const cap = Math.min(count, 200);
      for (let i = 0; i < cap; i++) {
        const ratio = cap === 1 ? 0.5 : (i + 0.5) / cap;
        rawPoints.push({ t: effectiveStart + ratio * span, reason: `Slot ${i + 1}/${count}` });
      }
      break;
    }
    case 'timestamps': {
      const parsed = f.timestampsList
        .split(',')
        .map((s) => parseTimecode(s))
        .filter((n): n is number => n !== null && n <= media.durationSec);
      totalEstimatedCount = parsed.length;
      rawPoints = parsed.map((t) => ({ t, reason: 'Manual timestamp' }));
      break;
    }
    case 'scene': {
      // Estimated pseudo-cuts proportional to sensitivity for visual preview
      const sensitivity = 1 - Math.min(0.95, Math.max(0.05, f.sceneThreshold));
      const estCuts = Math.max(2, Math.min(48, Math.round((span / 12) * (0.4 + sensitivity * 2.2))));
      totalEstimatedCount = estCuts;
      for (let i = 0; i < estCuts; i++) {
        // Deterministic spread so slider feels smooth and real
        const jitter = Math.sin((i + 1) * 2.31) * 0.06;
        const pos = Math.min(0.98, Math.max(0.02, (i + 0.5) / estCuts + jitter));
        rawPoints.push({
          t: effectiveStart + pos * span,
          reason: `Est. cut (> ${f.sceneThreshold.toFixed(2)})`,
        });
      }
      break;
    }
    case 'keyframes': {
      const gopSeconds = 2.0; // Typical H.264 GOP interval preview
      totalEstimatedCount = Math.max(1, Math.ceil(span / gopSeconds));
      const cap = Math.min(totalEstimatedCount, 180);
      for (let i = 0; i < cap; i++) {
        rawPoints.push({
          t: effectiveStart + i * gopSeconds,
          reason: 'I-frame (approx. 2s GOP)',
        });
      }
      break;
    }
    case 'contact_sheet': {
      const tiles = Math.max(1, f.contactSheetCols * f.contactSheetRows);
      totalEstimatedCount = tiles;
      for (let i = 0; i < tiles; i++) {
        const ratio = tiles === 1 ? 0.5 : (i + 0.5) / tiles;
        rawPoints.push({
          t: effectiveStart + ratio * span,
          reason: `Tile ${i + 1} (${f.contactSheetCols}×${f.contactSheetRows})`,
        });
      }
      break;
    }
  }

  const frames: PlannedFrame[] = rawPoints
    .sort((a, b) => a.t - b.t)
    .map((pt, idx) => ({
      index: idx + 1,
      timeSec: pt.t,
      formattedTime: formatTimecode(pt.t),
      fileName: makeName(idx + 1, pt.t),
      reason: pt.reason,
    }));

  return { frames, totalEstimatedCount, effectiveStart, effectiveEnd };
}
