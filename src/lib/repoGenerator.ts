import type { GeneratedFile, WorkflowConfig } from '../types/workflow';

function safeSlug(input: string, fallback: string): string {
  const cleaned = input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || fallback;
}

function buildUbuntuInstallBlock(packages: string[], indent: string, useJitter = false): string {
  const missingChecks = packages
    .map((pkg) => {
      if (pkg === 'python3-pip') return `python3 -m pip --version >/dev/null 2>&1 || MISSING+=("python3-pip")`;
      if (pkg === 'ffmpeg') return `command -v ffmpeg >/dev/null 2>&1 && command -v ffprobe >/dev/null 2>&1 || MISSING+=("ffmpeg")`;
      return `command -v ${pkg} >/dev/null 2>&1 || MISSING+=("${pkg}")`;
    })
    .join('\n' + indent);

  const jitterLine = useJitter ? `\n${indent}  sleep $((RANDOM % 5))` : '';
  return `${indent}set -euo pipefail
${indent}MISSING=()
${indent}${missingChecks}
${indent}if [ "\${#MISSING[@]}" -eq 0 ]; then
${indent}  echo "Required tools already installed: ${packages.join(' ')}"
${indent}else
${indent}  echo "Installing missing tools: \${MISSING[*]}"${jitterLine}
${indent}  export DEBIAN_FRONTEND=noninteractive
${indent}  export NEEDRESTART_MODE=l
${indent}  APT_OPTS=(-o Acquire::Retries=3 -o Acquire::http::Timeout=20 -o Acquire::https::Timeout=20 -o Dpkg::Use-Pty=0 -o Dpkg::Options::="--force-confdef" -o Dpkg::Options::="--force-confold")
${indent}  for attempt in 1 2 3; do
${indent}    echo "apt-get attempt \${attempt}/3..."
${indent}    if timeout 120 sudo -E apt-get "\${APT_OPTS[@]}" update && \\
${indent}       timeout 180 sudo -E apt-get "\${APT_OPTS[@]}" install -y --no-install-recommends "\${MISSING[@]}"; then
${indent}      echo "Installed \${MISSING[*]} successfully."
${indent}      break
${indent}    fi
${indent}    if [ "\${attempt}" -eq 3 ]; then
${indent}      echo "Failed to install \${MISSING[*]} after 3 attempts." >&2
${indent}      exit 1
${indent}    fi
${indent}    echo "apt-get stalled or failed; cleaning up and retrying in 8s..."
${indent}    sudo dpkg --configure -a || true
${indent}    sleep 8
${indent}  done
${indent}fi`;
}

export function getEnabledOperations(config: WorkflowConfig): string[] {
  const ops = ['convert_video', 'convert_audio', 'extract_audio', 'extract_frames'];
  const e = config.extras;
  if (e.trim) ops.push('trim_clip');
  if (e.concat) ops.push('concat_videos');
  if (e.compressTargetSize) ops.push('compress_size');
  if (e.loudnessNormalize) ops.push('normalize_audio', 'boost_volume', 'merge_audio', 'enhance_voice', 'reduce_noise', 'audio_fade', 'split_audio');
  if (e.silenceRemove) ops.push('remove_silence');
  if (e.watermark) ops.push('add_watermark');
  if (e.subtitlesBurn) ops.push('burn_subtitles');
  if (e.speedChange) ops.push('change_speed');
  if (e.rotateFlipCrop) ops.push('rotate_flip_crop');
  if (e.muteOrReplaceAudio) ops.push('mute_or_replace_audio');
  if (e.metadataStrip) ops.push('strip_metadata');
  if (e.metadataReport) ops.push('inspect_metadata');
  if (e.waveformSpectrogram) ops.push('generate_waveform', 'generate_spectrogram');
  ops.push('compress_pdf');
  return ops;
}

export function getDispatchInputCount(config: WorkflowConfig): number {
  let count = 17; // Core versatile menu inputs
  if (config.extras.remoteUrlFetch) count += 1;
  if (config.extras.metadataStrip) count += 1;
  return count;
}

function defaultFrameValue(config: WorkflowConfig): string {
  switch (config.frames.defaultMode) {
    case 'all':
      return '';
    case 'interval':
      return String(config.frames.intervalSeconds);
    case 'count':
      return String(config.frames.targetCount);
    case 'timestamps':
      return config.frames.timestampsList;
    case 'scene':
      return String(config.frames.sceneThreshold);
    case 'keyframes':
      return '';
    case 'contact_sheet':
      return `${config.frames.contactSheetCols}x${config.frames.contactSheetRows}`;
  }
}

function generateMainWorkflowYaml(config: WorkflowConfig): string {
  const ops = getEnabledOperations(config);
  const videoFmts =
    config.conversion.enabledVideoFormats.length > 0
      ? config.conversion.enabledVideoFormats
      : ['mp4'];
  const audioFmts =
    config.conversion.enabledAudioFormats.length > 0
      ? config.conversion.enabledAudioFormats
      : ['mp3'];

  const safeVideoDefault = videoFmts.includes(config.conversion.defaultVideoFormat)
    ? config.conversion.defaultVideoFormat
    : videoFmts[0];
  const safeAudioDefault = audioFmts.includes(config.conversion.defaultAudioFormat)
    ? config.conversion.defaultAudioFormat
    : audioFmts[0];

  const indentList = (items: string[], spaces = 10) =>
    items.map((i) => `${' '.repeat(spaces)}- ${i}`).join('\n');

  const inputDir = config.inputDir.replace(/\/+$/, '') || 'input';
  const outputDir = config.outputDir.replace(/\/+$/, '') || 'output';

  const sourceUrlInput = config.extras.remoteUrlFetch
    ? `      source_url:
        description: "${config.extras.ytDlpSupport ? 'Optional HTTP(S) or yt-dlp URL to download before processing' : 'Optional public HTTP(S) media URL to download before processing'}"
        required: false
        type: string
        default: ""
`
    : '';

  const stripMetaInput = config.extras.metadataStrip
    ? `      strip_metadata:
        description: "Strip container/EXIF metadata for privacy"
        required: false
        type: boolean
        default: ${!config.keepOriginalMetadata}
`
    : '';

  const installExtraPkgs = config.extras.ytDlpSupport
    ? `${buildUbuntuInstallBlock(['ffmpeg', 'jq', 'zip', 'curl', 'python3-pip'], '          ')}
          python3 -m pip install --quiet --break-system-packages yt-dlp || true`
    : buildUbuntuInstallBlock(['ffmpeg', 'jq', 'zip', 'curl'], '          ');

  const macInstall = config.extras.ytDlpSupport
    ? `          brew install ffmpeg jq zip yt-dlp`
    : `          brew install ffmpeg jq zip`;

  const installStep =
    config.runnerOs === 'macos-latest'
      ? `      - name: Install media tools (macOS)
        timeout-minutes: 8
        run: |
${macInstall}`
      : `      - name: Install media tools (Ubuntu)
        timeout-minutes: 8
        run: |
${installExtraPkgs}`;

  const permissionsBlock = `permissions:
  contents: write

`;

  const onBlockParts: string[] = [];
  if (config.triggers.manualMenu) {
    onBlockParts.push(`  workflow_dispatch:
    inputs:
      operation:
        description: "Media operation to run"
        required: true
        type: choice
        default: "${ops[0]}"
        options:
${indentList(ops)}
      input_path:
        description: "Input file or folder inside the repo"
        required: false
        type: string
        default: "${inputDir}"
      input_release_tag:
        description: "Optional GitHub Release tag to pull >25MB input file(s) from (e.g. inbox)"
        required: false
        type: string
        default: ""
${sourceUrlInput}      video_format:
        description: "Target video format (for video conversion)"
        required: false
        type: choice
        default: "${safeVideoDefault}"
        options:
${indentList(videoFmts)}
      audio_format:
        description: "Target audio format (for audio conversion/extraction)"
        required: false
        type: choice
        default: "${safeAudioDefault}"
        options:
${indentList(audioFmts)}
      quality_crf:
        description: "Video CRF quality (lower = higher quality, e.g. 18-28)"
        required: false
        type: string
        default: "${config.conversion.defaultCrf}"
      resolution:
        description: "Output resolution preset"
        required: false
        type: choice
        default: "${config.conversion.defaultResolution}"
        options:
          - original
          - 3840x2160
          - 2560x1440
          - 1920x1080
          - 1280x720
          - 854x480
          - 1080x1920
          - 1080x1080
      fps:
        description: "Output frame rate cap"
        required: false
        type: choice
        default: "${config.conversion.defaultFps}"
        options:
          - original
          - "60"
          - "30"
          - "24"
          - "15"
          - "12"
      audio_bitrate:
        description: "Audio bitrate (for lossy formats)"
        required: false
        type: choice
        default: "${config.conversion.defaultAudioBitrate}"
        options:
          - 64k
          - 96k
          - 128k
          - 192k
          - 256k
          - 320k
      frame_mode:
        description: "Frame extraction strategy"
        required: false
        type: choice
        default: "${config.frames.defaultMode}"
        options:
          - all
          - interval
          - count
          - timestamps
          - scene
          - keyframes
          - contact_sheet
      frame_value:
        description: "Seconds (interval), N (count), list (timestamps), 0.05-0.95 (scene), or COLSxROWS (contact_sheet)"
        required: false
        type: string
        default: "${defaultFrameValue(config)}"
      frame_format:
        description: "Output image format for extracted frames"
        required: false
        type: choice
        default: "${config.frames.outputFormat}"
        options:
          - png
          - jpg
          - webp
      frame_scale_width:
        description: "Resize width for extracted frames (px)"
        required: false
        type: choice
        default: "${config.frames.scaleWidth}"
        options:
          - original
          - "1920"
          - "1280"
          - "960"
          - "640"
          - "480"
      start_time:
        description: "Optional start time (HH:MM:SS or seconds)"
        required: false
        type: string
        default: "${config.frames.startTime}"
      end_time:
        description: "Optional end time (HH:MM:SS or seconds)"
        required: false
        type: string
        default: "${config.frames.endTime}"
      extra_param:
        description: "Extra arg (200%/auto boost, extreme/strong/balanced/grayscale PDF, merge name, noise, fade sec, split mins, LUFS, MB, speed, SRT)"
        required: false
        type: string
        default: ""
      output_delivery:
        description: "Where to publish processed media"
        required: false
        type: choice
        default: "${config.delivery}"
        options:
          - artifact
          - release
          - commit
          - artifact_and_commit
      zip_output:
        description: "Bundle generated outputs into a single zip archive"
        required: false
        type: boolean
        default: ${config.frames.zipFrames}
      cleanup_input:
        description: "Cleanup processed file(s) from the input folder after finishing"
        required: false
        type: boolean
        default: false
${stripMetaInput}`);
  }

  if (config.triggers.onRelease) {
    onBlockParts.push(`  release:
    types: [published]`);
  }

  return `name: ${config.workflowName}

on:
${onBlockParts.join('\n\n')}

${permissionsBlock}jobs:
  process-media:
    name: Process Media Files
    runs-on: ${config.runnerOs}
    timeout-minutes: ${config.timeoutMinutes}

    env:
      OPERATION: \${{ inputs.operation || 'convert_video' }}
      INPUT_PATH: \${{ inputs.input_path || '${inputDir}' }}
      INPUT_RELEASE_TAG: \${{ inputs.input_release_tag || '' }}
      OUTPUT_DIR: "${outputDir}"
      SOURCE_URL: \${{ inputs.source_url || '' }}
      VIDEO_FORMAT: \${{ inputs.video_format || '${safeVideoDefault}' }}
      VIDEO_CODEC: "${config.conversion.defaultVideoCodec}"
      AUDIO_FORMAT: \${{ inputs.audio_format || '${safeAudioDefault}' }}
      AUDIO_CODEC: "${config.conversion.defaultAudioCodec}"
      ENCODING_PRESET: "${config.conversion.encodingPreset}"
      QUALITY_CRF: \${{ inputs.quality_crf || '${config.conversion.defaultCrf}' }}
      RESOLUTION: \${{ inputs.resolution || '${config.conversion.defaultResolution}' }}
      FPS: \${{ inputs.fps || '${config.conversion.defaultFps}' }}
      AUDIO_BITRATE: \${{ inputs.audio_bitrate || '${config.conversion.defaultAudioBitrate}' }}
      AUDIO_SAMPLE_RATE: "${config.conversion.defaultSampleRate}"
      AUDIO_CHANNELS: "${config.conversion.defaultChannels}"
      WEB_FASTSTART: "${config.conversion.webFastStart}"
      GIF_PALETTE: "${config.conversion.gifHighQualityPalette}"
      GIF_FPS: "${config.conversion.gifFps}"
      GIF_WIDTH: "${config.conversion.gifWidth}"
      FRAME_MODE: \${{ inputs.frame_mode || '${config.frames.defaultMode}' }}
      FRAME_VALUE: \${{ inputs.frame_value || '${defaultFrameValue(config)}' }}
      FRAME_FORMAT: \${{ inputs.frame_format || '${config.frames.outputFormat}' }}
      FRAME_JPEG_QUALITY: "${config.frames.jpegQuality}"
      FRAME_SCALE_WIDTH: \${{ inputs.frame_scale_width || '${config.frames.scaleWidth}' }}
      FRAME_NAMING: "${config.frames.namingPattern}"
      FRAME_MANIFEST: "${config.frames.includeManifestJson}"
      START_TIME: \${{ inputs.start_time || '' }}
      END_TIME: \${{ inputs.end_time || '' }}
      EXTRA_PARAM: \${{ inputs.extra_param || '' }}
      DEFAULT_TARGET_MB: "${config.extras.defaultTargetSizeMb}"
      DEFAULT_LUFS: "${config.extras.defaultLufs}"
      DEFAULT_SPEED: "${config.extras.defaultSpeed}"
      STRIP_METADATA: \${{ inputs.strip_metadata || '${!config.keepOriginalMetadata}' }}
      ZIP_OUTPUT: \${{ inputs.zip_output || '${config.frames.zipFrames}' }}
      CLEANUP_INPUT: \${{ inputs.cleanup_input || 'false' }}
      DELIVERY: \${{ inputs.output_delivery || '${config.delivery}' }}
      ENABLE_YTDLP: "${config.extras.ytDlpSupport}"
      GH_TOKEN: \${{ github.token }}

    steps:
      - name: Checkout repository
        uses: actions/checkout@v4
        with:
          lfs: true

${installStep}

      - name: Prepare scripts & directories
        run: |
          chmod +x scripts/*.sh
          mkdir -p "\${OUTPUT_DIR}" "${inputDir}"

      - name: Download input files from GitHub Release (if tag provided)
        if: \${{ env.INPUT_RELEASE_TAG != '' }}
        run: |
          set -euo pipefail
          rm -rf _release_input && mkdir -p _release_input
          echo "Downloading assets from release tag '\${INPUT_RELEASE_TAG}'..."
          gh release download "\${INPUT_RELEASE_TAG}" \\
            --repo "\${GITHUB_REPOSITORY}" \\
            --dir _release_input \\
            --clobber
          echo "Downloaded files:"
          ls -lh _release_input
          echo "INPUT_PATH=_release_input" >> "$GITHUB_ENV"

${config.extras.remoteUrlFetch ? `      - name: Fetch remote media URL (if provided)
        if: \${{ env.SOURCE_URL != '' }}
        run: |
          ./scripts/fetch_input.sh "\${SOURCE_URL}" "${inputDir}"
` : ''}
      - name: Run selected media operation
        run: |
          case "\${OPERATION}" in
            convert_video|convert_audio|extract_audio)
              ./scripts/convert_media.sh "\${OPERATION}" "\${INPUT_PATH}" "\${OUTPUT_DIR}"
              ;;
            extract_frames)
              ./scripts/extract_frames.sh "\${INPUT_PATH}" "\${OUTPUT_DIR}/frames"
              ;;
            inspect_metadata)
              ./scripts/inspect_media.sh "\${INPUT_PATH}" "\${OUTPUT_DIR}"
              ;;
            compress_pdf)
              ./scripts/compress_pdf.sh "\${INPUT_PATH}" "\${OUTPUT_DIR}"
              ;;
            *)
              ./scripts/extra_ops.sh "\${OPERATION}" "\${INPUT_PATH}" "\${OUTPUT_DIR}"
              ;;
          esac

      - name: Compute output archive & artifact name
        id: naming
        run: |
          BASE_NAME=""
          if [ -f "\${INPUT_PATH}" ]; then
            BASE_NAME="$(basename "\${INPUT_PATH%.*}")"
          elif [ -d "\${INPUT_PATH}" ]; then
            MEDIA_COUNT="$(find "\${INPUT_PATH}" -maxdepth 3 -type f ! -name '.gitkeep' ! -name 'README.md' | wc -l | tr -d ' ')"
            if [ "\${MEDIA_COUNT}" = "1" ]; then
              SINGLE="$(find "\${INPUT_PATH}" -maxdepth 3 -type f ! -name '.gitkeep' ! -name 'README.md' | head -n 1)"
              BASE_NAME="$(basename "\${SINGLE%.*}")"
            fi
          fi
          SAFE_NAME="$(printf '%s' "\${BASE_NAME}" | tr '/\\\\:"<>|*?' '_')"
          if [ -n "\${SAFE_NAME}" ]; then
            echo "ARTIFACT_NAME=\${SAFE_NAME}" >> "$GITHUB_ENV"
            echo "ZIP_BASE=\${SAFE_NAME}" >> "$GITHUB_ENV"
          else
            STAMP="$(date -u +%Y%m%d-%H%M%S)"
            echo "ARTIFACT_NAME=media-\${OPERATION}-\${GITHUB_RUN_NUMBER}" >> "$GITHUB_ENV"
            echo "ZIP_BASE=media-\${OPERATION}-\${STAMP}" >> "$GITHUB_ENV"
          fi

      - name: Package zip archive (optional)
        if: \${{ env.ZIP_OUTPUT == 'true' }}
        run: |
          set -euo pipefail
          ARCHIVE="\${OUTPUT_DIR}/\${ZIP_BASE}.zip"
          ABS_ARCHIVE="$(realpath -m "\${ARCHIVE}")"
          if [ "\${OPERATION}" = "extract_frames" ] && [ -d "\${OUTPUT_DIR}/frames" ] && [ -n "$(find "\${OUTPUT_DIR}/frames" -type f)" ]; then
            RAW_BYTES="$(du -sb "\${OUTPUT_DIR}/frames" | awk '{print $1}')"
            (cd "\${OUTPUT_DIR}/frames" && zip -r -9 -q "\${ABS_ARCHIVE}" . -x "*.zip")
            echo "ARCHIVE_PATH=\${ARCHIVE}" >> "$GITHUB_ENV"
            ZIP_BYTES="$(stat -c%s "\${ABS_ARCHIVE}")"
            echo "Created lossless zip (-9): \${ARCHIVE} ($(awk -v r="\${RAW_BYTES}" -v z="\${ZIP_BYTES}" 'BEGIN { printf "%.1fMB -> %.1fMB (%.1f%% smaller)", r/1048576, z/1048576, (r>0 ? (1-z/r)*100 : 0) }'))"
          elif [ -d "\${OUTPUT_DIR}" ] && [ -n "$(find "\${OUTPUT_DIR}" -type f ! -name '.gitkeep' ! -name '*.zip')" ]; then
            RAW_BYTES="$(find "\${OUTPUT_DIR}" -type f ! -name '.gitkeep' ! -name '*.zip' -printf '%s\\n' | awk '{s+=$1} END {print s+0}')"
            (cd "\${OUTPUT_DIR}" && zip -r -9 -q "\${ABS_ARCHIVE}" . -x "*.zip" ".gitkeep")
            echo "ARCHIVE_PATH=\${ARCHIVE}" >> "$GITHUB_ENV"
            ZIP_BYTES="$(stat -c%s "\${ABS_ARCHIVE}")"
            echo "Created lossless zip (-9): \${ARCHIVE} ($(awk -v r="\${RAW_BYTES}" -v z="\${ZIP_BYTES}" 'BEGIN { printf "%.1fMB -> %.1fMB (%.1f%% smaller)", r/1048576, z/1048576, (r>0 ? (1-z/r)*100 : 0) }'))"
          fi

      - name: Generate job summary report
        run: |
          {
            echo "## Media Pipeline Summary"
            echo ""
            echo "- **Operation:** \\\`\${OPERATION}\\\`"
            echo "- **Input:** \\\`\${INPUT_PATH}\\\`"
            echo "- **Delivery:** \\\`\${DELIVERY}\\\`"
            if [ -n "\${ARCHIVE_PATH:-}" ]; then
              echo "- **Published archive:** \\\`\${ARCHIVE_PATH}\\\`"
            fi
            echo ""
            echo "### Output files"
            echo ""
            echo "| File | Size |"
            echo "| --- | ---: |"
            find "\${OUTPUT_DIR}" -type f ! -name '.gitkeep' | sort | while read -r f; do
              size="$(du -h "$f" | awk '{print $1}')"
              echo "| \\\`$f\\\` | $size |"
            done
          } >> "$GITHUB_STEP_SUMMARY"

      - name: Upload workflow artifact
        if: \${{ env.DELIVERY == 'artifact' || env.DELIVERY == 'artifact_and_commit' }}
        uses: actions/upload-artifact@v4
        with:
          name: \${{ env.ARTIFACT_NAME }}
          path: \${{ env.ARCHIVE_PATH != '' && env.ARCHIVE_PATH || format('{0}/**', env.OUTPUT_DIR) }}
          retention-days: ${config.artifactRetentionDays}
          if-no-files-found: warn

      - name: Commit outputs back to repository
        if: \${{ env.DELIVERY == 'commit' || env.DELIVERY == 'artifact_and_commit' }}
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          if [ -n "\${ARCHIVE_PATH:-}" ] && [ -f "\${ARCHIVE_PATH}" ]; then
            git add -- "\${ARCHIVE_PATH}"
          else
            git add "\${OUTPUT_DIR}"
          fi
          if git diff --cached --quiet; then
            echo "No new output files to commit."
          else
            git commit -m "chore(media): \${OPERATION} outputs [skip ci]"
            git push
          fi

      - name: Publish GitHub Release asset
        if: \${{ env.DELIVERY == 'release' }}
        env:
          GH_TOKEN: \${{ github.token }}
        run: |
          TAG="media-\${OPERATION}-run-\${GITHUB_RUN_NUMBER}"
          if [ -n "\${ARCHIVE_PATH:-}" ] && [ -f "\${ARCHIVE_PATH}" ]; then
            ASSETS=("\${ARCHIVE_PATH}")
          else
            mapfile -t ASSETS < <(find "\${OUTPUT_DIR}" -type f ! -name '.gitkeep' | sort)
          fi
          if [ "\${#ASSETS[@]}" -eq 0 ]; then
            echo "No output assets to release."
            exit 0
          fi
          gh release create "\${TAG}" "\${ASSETS[@]}" \\
            --repo "\${GITHUB_REPOSITORY}" \\
            --target "\${GITHUB_SHA}" \\
            --title "Media Output: \${OPERATION} (#\${GITHUB_RUN_NUMBER})" \\
            --notes "Automated output generated by MediaFlow workflow."

      - name: Cleanup input (folder or release assets)
        if: \${{ env.CLEANUP_INPUT == 'true' && env.SOURCE_URL == '' }}
        run: |
          set -euo pipefail
          if [ -n "\${INPUT_RELEASE_TAG}" ]; then
            echo "Deleting assets from input release '\${INPUT_RELEASE_TAG}'..."
            REL_JSON="$(gh api "repos/\${GITHUB_REPOSITORY}/releases/tags/\${INPUT_RELEASE_TAG}")"
            ASSET_COUNT="$(echo "\${REL_JSON}" | jq '.assets | length')"
            if [ "\${ASSET_COUNT}" -gt 0 ]; then
              while IFS= read -r aid; do
                gh api -X DELETE "repos/\${GITHUB_REPOSITORY}/releases/assets/\${aid}" </dev/null
              done < <(echo "\${REL_JSON}" | jq -r '.assets[].id')
              echo "Removed \${ASSET_COUNT} asset(s) from release '\${INPUT_RELEASE_TAG}'."
            else
              echo "No assets left to remove in release '\${INPUT_RELEASE_TAG}'."
            fi
            exit 0
          fi

          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"

          REMOVED=0
          if [ -f "\${INPUT_PATH}" ]; then
            BASE="$(basename "\${INPUT_PATH}")"
            if [ "\${BASE}" != ".gitkeep" ] && [ "\${BASE}" != "README.md" ]; then
              echo "Removing processed input file: \${INPUT_PATH}"
              git rm -f -- "\${INPUT_PATH}"
              REMOVED=1
            fi
          elif [ -d "\${INPUT_PATH}" ]; then
            while IFS= read -r -d '' f; do
              echo "Removing input file: $f"
              git rm -f -- "$f"
              REMOVED=$((REMOVED + 1))
            done < <(find "\${INPUT_PATH}" -type f ! -name '.gitkeep' ! -name 'README.md' -print0)
          else
            echo "Input path '\${INPUT_PATH}' not found; nothing to clean up."
          fi

          if [ "\${REMOVED}" -gt 0 ] && ! git diff --cached --quiet; then
            git commit -m "chore(media): cleanup input after \${OPERATION} [skip ci]"
            git pull --rebase --autostash
            git push
            echo "Cleaned up \${REMOVED} file(s) from \${INPUT_PATH}."
          else
            echo "No input files were removed."
          fi
`;
}

function generateAutoProcessYaml(config: WorkflowConfig): string {
  const inputDir = config.inputDir.replace(/\/+$/, '') || 'input';
  const outputDir = config.outputDir.replace(/\/+$/, '') || 'output';
  return `name: Auto-Process Input Folder

on:
  push:
    branches: [${config.defaultBranch}]
    paths:
      - "${inputDir}/**"
      - "!${inputDir}/.gitkeep"
      - "!${inputDir}/README.md"

permissions:
  contents: write

jobs:
  auto-convert:
    name: Inspect & Convert New Media
    runs-on: ${config.runnerOs}
    timeout-minutes: ${Math.min(45, config.timeoutMinutes)}

    steps:
      - name: Checkout repository
        uses: actions/checkout@v4
        with:
          fetch-depth: 2
          lfs: true

      - name: Find newly added or modified media files
        id: changed
        env:
          BEFORE_SHA: \${{ github.event.before }}
          AFTER_SHA: \${{ github.sha }}
        run: |
          chmod +x scripts/*.sh
          mkdir -p "${outputDir}"
          if [ -n "\${BEFORE_SHA}" ] && [ "\${BEFORE_SHA}" != "0000000000000000000000000000000000000000" ] && git cat-file -e "\${BEFORE_SHA}^{commit}" 2>/dev/null; then
            RANGE="\${BEFORE_SHA}..\${AFTER_SHA}"
          else
            RANGE="HEAD~1..HEAD"
          fi
          git -c core.quotepath=false diff --name-only --diff-filter=AM \${RANGE} -- "${inputDir}/" \\
            | grep -iE '\\.(mp4|mov|mkv|webm|avi|m4v|mp3|wav|flac|m4a|ogg|opus|aac)$' \\
            > /tmp/changed_files.txt || true
          COUNT=$(wc -l < /tmp/changed_files.txt | tr -d ' ')
          echo "count=\${COUNT}" >> "$GITHUB_OUTPUT"
          if [ "\${COUNT}" = "0" ]; then
            echo "No added or modified media files (deletions are ignored). Skipping FFmpeg and conversion."
          else
            echo "Detected \${COUNT} added/modified media file(s) in ${inputDir}/:"
            cat /tmp/changed_files.txt
          fi

      - name: Install FFmpeg
        if: steps.changed.outputs.count != '0'
        timeout-minutes: 8
        run: |
${buildUbuntuInstallBlock(['ffmpeg', 'jq', 'zip'], '          ')}

      - name: Inspect and convert changed files
        if: steps.changed.outputs.count != '0'
        env:
          VIDEO_FORMAT: "${config.conversion.defaultVideoFormat}"
          VIDEO_CODEC: "${config.conversion.defaultVideoCodec}"
          AUDIO_FORMAT: "${config.conversion.defaultAudioFormat}"
          AUDIO_CODEC: "${config.conversion.defaultAudioCodec}"
          ENCODING_PRESET: "${config.conversion.encodingPreset}"
          QUALITY_CRF: "${config.conversion.defaultCrf}"
          RESOLUTION: "${config.conversion.defaultResolution}"
          FPS: "${config.conversion.defaultFps}"
          AUDIO_BITRATE: "${config.conversion.defaultAudioBitrate}"
          AUDIO_SAMPLE_RATE: "${config.conversion.defaultSampleRate}"
          AUDIO_CHANNELS: "${config.conversion.defaultChannels}"
          WEB_FASTSTART: "${config.conversion.webFastStart}"
          GIF_PALETTE: "${config.conversion.gifHighQualityPalette}"
          GIF_FPS: "${config.conversion.gifFps}"
          GIF_WIDTH: "${config.conversion.gifWidth}"
          STRIP_METADATA: "${!config.keepOriginalMetadata}"
        run: |
          while IFS= read -r file; do
            [ -f "$file" ] || continue
            case "\${file,,}" in
              *.mp4|*.mov|*.mkv|*.webm|*.avi|*.m4v)
                ./scripts/inspect_media.sh "$file" "${outputDir}"
                ./scripts/convert_media.sh convert_video "$file" "${outputDir}"
                ;;
              *.mp3|*.wav|*.flac|*.m4a|*.ogg|*.opus|*.aac)
                ./scripts/inspect_media.sh "$file" "${outputDir}"
                ./scripts/convert_media.sh convert_audio "$file" "${outputDir}"
                ;;
            esac
          done < /tmp/changed_files.txt

      - name: Upload processed artifact
        if: steps.changed.outputs.count != '0'
        uses: actions/upload-artifact@v4
        with:
          name: auto-processed-\${{ github.run_number }}
          path: |
            ${outputDir}/**
            !${outputDir}/.gitkeep
          retention-days: ${config.artifactRetentionDays}
`;
}

function generateBatchMatrixYaml(config: WorkflowConfig): string {
  const inputDir = config.inputDir.replace(/\/+$/, '') || 'input';
  const outputDir = config.outputDir.replace(/\/+$/, '') || 'output';
  return `name: Parallel Batch Matrix

on:
  workflow_dispatch:
    inputs:
      operation:
        description: "Operation to run across all files in parallel"
        type: choice
        default: convert_video
        options:
          - convert_video
          - convert_audio
          - extract_audio
          - boost_volume
          - normalize_audio
          - enhance_voice
          - reduce_noise
          - remove_silence
          - audio_fade
          - split_audio
          - extract_frames
          - compress_pdf
          - inspect_metadata
      input_folder:
        description: "Folder containing media files (ignored if input_release_tag is set)"
        type: string
        default: "${inputDir}"
      input_release_tag:
        description: "Optional GitHub Release tag to pull >25MB input file(s) from (e.g. inbox)"
        required: false
        type: string
        default: ""
      video_format:
        description: "Target video format"
        type: choice
        default: "${config.conversion.defaultVideoFormat}"
        options:
${config.conversion.enabledVideoFormats.map((f) => `          - ${f}`).join('\n')}
      audio_format:
        description: "Target audio format"
        type: choice
        default: "${config.conversion.defaultAudioFormat}"
        options:
${config.conversion.enabledAudioFormats.map((f) => `          - ${f}`).join('\n')}
      frame_mode:
        description: "Frame mode (if operation is extract_frames)"
        type: choice
        default: "${config.frames.defaultMode}"
        options:
          - all
          - interval
          - count
          - scene
          - keyframes
          - contact_sheet
      frame_value:
        description: "Frame parameter (interval seconds, count, threshold, or COLSxROWS)"
        type: string
        default: "${defaultFrameValue(config)}"
      audio_param:
        description: "Op value: 200%/auto (boost_volume), extreme/strong/balanced/grayscale/high (compress_pdf), -14 (normalize), light/medium/strong (noise), sec (fade), mins (split)"
        required: false
        type: string
        default: "200%"
      output_delivery:
        description: "Where to publish the combined zip archive"
        type: choice
        default: release
        options:
          - release
          - artifact
          - commit
          - artifact_and_commit
      skip_processed:
        description: "Skip files already processed with this operation & format"
        required: false
        type: boolean
        default: true
      after_processing:
        description: "Cleanup input folder after successful processing (keep or delete_input)"
        required: false
        type: choice
        default: keep
        options:
          - keep
          - delete_input

permissions:
  contents: write

jobs:
  discover:
    name: Discover media files
    runs-on: ubuntu-latest
    outputs:
      files: \${{ steps.list.outputs.files }}
      has_files: \${{ steps.list.outputs.has_files }}
    env:
      OP: \${{ inputs.operation }}
      INPUT_FOLDER: \${{ inputs.input_folder }}
      INPUT_RELEASE_TAG: \${{ inputs.input_release_tag }}
      VIDEO_FORMAT: \${{ inputs.video_format }}
      AUDIO_FORMAT: \${{ inputs.audio_format }}
      FRAME_MODE: \${{ inputs.frame_mode }}
      FRAME_VALUE: \${{ inputs.frame_value }}
      AUDIO_PARAM: \${{ inputs.audio_param }}
      SKIP_PROCESSED: \${{ inputs.skip_processed }}
      GH_TOKEN: \${{ github.token }}
    steps:
      - uses: actions/checkout@v4
        with:
          lfs: false
      - id: list
        run: |
          set -euo pipefail
          case "\${OP}" in
            convert_video) TARGET_KEY="\${VIDEO_FORMAT}" ;;
            convert_audio|extract_audio) TARGET_KEY="\${AUDIO_FORMAT}" ;;
            extract_frames) TARGET_KEY="\${FRAME_MODE}:\${FRAME_VALUE}" ;;
            boost_volume|normalize_audio|enhance_voice|reduce_noise|remove_silence|audio_fade|split_audio|compress_pdf) TARGET_KEY="\${AUDIO_PARAM:-default}" ;;
            inspect_metadata) TARGET_KEY="meta" ;;
            *) TARGET_KEY="default" ;;
          esac

          if [ "\${OP}" = "compress_pdf" ]; then
            JQ_EXT_RE='\\.pdf$'
            GREP_EXT_RE='\\.pdf$'
          else
            JQ_EXT_RE='\\.(mp4|mov|mkv|webm|avi|m4v|mp3|wav|flac|m4a|aac|ogg|opus)$'
            GREP_EXT_RE='\\.(mp4|mov|mkv|webm|avi|m4v|mp3|wav|flac|m4a|aac|ogg|opus)$'
          fi

          STATE_FILE=".mediaflow/processed.json"
          if [ ! -f "\${STATE_FILE}" ]; then
            STATE_JSON="{}"
          else
            STATE_JSON="$(cat "\${STATE_FILE}")"
          fi

          TO_PROCESS=()
          SKIPPED=0
          TOTAL=0

          if [ -n "\${INPUT_RELEASE_TAG}" ]; then
            echo "Discovering assets from GitHub Release tag '\${INPUT_RELEASE_TAG}'..."
            REL_JSON="$(gh api "repos/\${GITHUB_REPOSITORY}/releases/tags/\${INPUT_RELEASE_TAG}")"
            while IFS= read -r item; do
              [ -z "\${item}" ] && continue
              NAME="$(echo "\${item}" | jq -r '.name')"
              AID="$(echo "\${item}" | jq -r '.id')"
              TOTAL=$((TOTAL + 1))
              if [ "\${SKIP_PROCESSED}" = "true" ]; then
                KEY="\${OP}|\${TARGET_KEY}|release:\${INPUT_RELEASE_TAG}:\${NAME}|\${AID}"
                if echo "\${STATE_JSON}" | jq -e --arg k "\${KEY}" 'has($k)' >/dev/null 2>&1; then
                  echo "Skipping already processed release asset: \${NAME}"
                  SKIPPED=$((SKIPPED + 1))
                  continue
                fi
              fi
              TO_PROCESS+=("\${NAME}")
            done < <(echo "\${REL_JSON}" | jq -c --arg re "\${JQ_EXT_RE}" '.assets[] | select(.name | test($re; "i"))' | sort)
          else
            while IFS= read -r -d '' f; do
              TOTAL=$((TOTAL + 1))
              if [ "\${SKIP_PROCESSED}" = "true" ]; then
                SHA="$(git ls-tree HEAD -- "$f" | awk '{print $3}')"
                if [ -z "\${SHA}" ]; then
                  SHA="$(git hash-object -- "$f")"
                fi
                KEY="\${OP}|\${TARGET_KEY}|\${f}|\${SHA}"
                if echo "\${STATE_JSON}" | jq -e --arg k "\${KEY}" 'has($k)' >/dev/null 2>&1; then
                  echo "Skipping already processed: $f"
                  SKIPPED=$((SKIPPED + 1))
                  continue
                fi
              fi
              TO_PROCESS+=("$f")
            done < <(find "\${INPUT_FOLDER}" -maxdepth 3 -type f -print0 \\
              | tr '\\0' '\\n' \\
              | grep -iE "\${GREP_EXT_RE}" \\
              | sort \\
              | tr '\\n' '\\0' || true)
          fi

          if [ "\${#TO_PROCESS[@]}" -gt 0 ]; then
            JSON="$(printf '%s\\n' "\${TO_PROCESS[@]}" | jq -R -s -c 'split("\\n") | map(select(length > 0))')"
          else
            JSON="[]"
          fi

          echo "files=\${JSON}" >> "$GITHUB_OUTPUT"
          COUNT="\${#TO_PROCESS[@]}"
          echo "Total found: \${TOTAL} | Skipped (already processed): \${SKIPPED} | To process: \${COUNT}"

          if [ "\${COUNT}" -gt 0 ]; then
            echo "has_files=true" >> "$GITHUB_OUTPUT"
          else
            echo "has_files=false" >> "$GITHUB_OUTPUT"
            {
              echo "## Parallel Batch Summary"
              echo ""
              echo "No new files to process (\${SKIPPED} of \${TOTAL} file(s) already processed for \\\`\${OP}\\\` / \\\`\${TARGET_KEY}\\\`)."
              echo ""
              echo "Set \\\`skip_processed\\\` to \\\`false\\\` to reprocess existing files."
            } >> "$GITHUB_STEP_SUMMARY"
          fi

  process:
    name: Process \${{ matrix.file }}
    needs: discover
    if: needs.discover.outputs.has_files == 'true'
    runs-on: ${config.runnerOs}
    timeout-minutes: ${config.timeoutMinutes}
    strategy:
      fail-fast: false
      max-parallel: 6
      matrix:
        file: \${{ fromJSON(needs.discover.outputs.files) }}
    env:
      OP: \${{ inputs.operation }}
      INPUT_RELEASE_TAG: \${{ inputs.input_release_tag }}
      GH_TOKEN: \${{ github.token }}
      VIDEO_FORMAT: \${{ inputs.video_format }}
      VIDEO_CODEC: "${config.conversion.defaultVideoCodec}"
      AUDIO_FORMAT: \${{ inputs.audio_format }}
      AUDIO_CODEC: "${config.conversion.defaultAudioCodec}"
      ENCODING_PRESET: "${config.conversion.encodingPreset}"
      QUALITY_CRF: "${config.conversion.defaultCrf}"
      RESOLUTION: "${config.conversion.defaultResolution}"
      FPS: "${config.conversion.defaultFps}"
      AUDIO_BITRATE: "${config.conversion.defaultAudioBitrate}"
      AUDIO_SAMPLE_RATE: "${config.conversion.defaultSampleRate}"
      AUDIO_CHANNELS: "${config.conversion.defaultChannels}"
      EXTRA_PARAM: \${{ inputs.audio_param }}
      DEFAULT_LUFS: "${config.extras.defaultLufs}"
      WEB_FASTSTART: "${config.conversion.webFastStart}"
      GIF_PALETTE: "${config.conversion.gifHighQualityPalette}"
      GIF_FPS: "${config.conversion.gifFps}"
      GIF_WIDTH: "${config.conversion.gifWidth}"
      FRAME_MODE: \${{ inputs.frame_mode }}
      FRAME_VALUE: \${{ inputs.frame_value }}
      FRAME_FORMAT: "${config.frames.outputFormat}"
      FRAME_JPEG_QUALITY: "${config.frames.jpegQuality}"
      FRAME_SCALE_WIDTH: "${config.frames.scaleWidth}"
      FRAME_NAMING: "${config.frames.namingPattern}"
      FRAME_MANIFEST: "${config.frames.includeManifestJson}"
      STRIP_METADATA: "${!config.keepOriginalMetadata}"
    steps:
      - uses: actions/checkout@v4
        with:
          lfs: \${{ inputs.input_release_tag == '' }}
      - name: Install FFmpeg
        if: \${{ inputs.operation != 'compress_pdf' }}
        timeout-minutes: 8
        run: |
${buildUbuntuInstallBlock(['ffmpeg', 'jq', 'zip'], '          ', true)}
      - name: Install Ghostscript (PDF compression)
        if: \${{ inputs.operation == 'compress_pdf' }}
        timeout-minutes: 8
        run: |
${buildUbuntuInstallBlock(['gs', 'jq', 'zip'], '          ', true).replace('"gs"', '"ghostscript"')}
      - name: Run operation
        run: |
          set -euo pipefail
          chmod +x scripts/*.sh
          mkdir -p "${outputDir}"
          ITEM="\${{ matrix.file }}"
          SOURCE_KIND="repo"
          ASSET_ID=""

          if [ -n "\${INPUT_RELEASE_TAG}" ]; then
            SOURCE_KIND="release"
            mkdir -p _rel_in
            ASSET_ID="$(gh api "repos/\${GITHUB_REPOSITORY}/releases/tags/\${INPUT_RELEASE_TAG}" | jq -r --arg n "\${ITEM}" '.assets[] | select(.name == $n) | .id' | head -n 1)"
            if [ -z "\${ASSET_ID}" ]; then
              echo "Could not find asset '\${ITEM}' in release '\${INPUT_RELEASE_TAG}'." >&2
              exit 1
            fi
            SRC="_rel_in/\${ITEM}"
            echo "Downloading release asset '\${ITEM}' (id=\${ASSET_ID})..."
            gh api -H "Accept: application/octet-stream" "repos/\${GITHUB_REPOSITORY}/releases/assets/\${ASSET_ID}" > "\${SRC}"
          else
            SRC="\${ITEM}"
          fi

          case "\${OP}" in
            extract_frames)
              ./scripts/extract_frames.sh "\${SRC}" "${outputDir}/frames"
              ;;
            inspect_metadata)
              ./scripts/inspect_media.sh "\${SRC}" "${outputDir}"
              ;;
            compress_pdf)
              ./scripts/compress_pdf.sh "\${SRC}" "${outputDir}"
              ;;
            convert_video|convert_audio|extract_audio)
              ./scripts/convert_media.sh "\${OP}" "\${SRC}" "${outputDir}"
              ;;
            *)
              ./scripts/extra_ops.sh "\${OP}" "\${SRC}" "${outputDir}"
              ;;
          esac

          case "\${OP}" in
            convert_video) TARGET_KEY="\${VIDEO_FORMAT}" ;;
            convert_audio|extract_audio) TARGET_KEY="\${AUDIO_FORMAT}" ;;
            extract_frames) TARGET_KEY="\${FRAME_MODE}:\${FRAME_VALUE}" ;;
            boost_volume|normalize_audio|enhance_voice|reduce_noise|remove_silence|audio_fade|split_audio|compress_pdf) TARGET_KEY="\${EXTRA_PARAM:-default}" ;;
            inspect_metadata) TARGET_KEY="meta" ;;
            *) TARGET_KEY="default" ;;
          esac

          if [ "\${SOURCE_KIND}" = "release" ]; then
            SHA="\${ASSET_ID}"
            KEY="\${OP}|\${TARGET_KEY}|release:\${INPUT_RELEASE_TAG}:\${ITEM}|\${ASSET_ID}"
          else
            SHA="$(git ls-tree HEAD -- "\${SRC}" | awk '{print $3}')"
            if [ -z "\${SHA}" ]; then
              SHA="$(git hash-object -- "\${SRC}")"
            fi
            KEY="\${OP}|\${TARGET_KEY}|\${SRC}|\${SHA}"
          fi

          mkdir -p _done
          jq -n --arg key "\${KEY}" --arg file "\${ITEM}" --arg sha "\${SHA}" --arg op "\${OP}" --arg src "\${SOURCE_KIND}" --arg aid "\${ASSET_ID}" \\
            '{key: $key, file: $file, sha: $sha, op: $op, source: $src, asset_id: $aid}' > "_done/entry-\${{ strategy.job-index }}.json"
      - name: Stage worker output
        uses: actions/upload-artifact@v4
        with:
          name: staging-\${{ strategy.job-index }}
          path: |
            ${outputDir}/**
            !${outputDir}/.gitkeep
          retention-days: 1
      - name: Stage processed record
        uses: actions/upload-artifact@v4
        with:
          name: done-\${{ strategy.job-index }}
          path: _done/entry-\${{ strategy.job-index }}.json
          retention-days: 1

  publish:
    name: Bundle zip & publish output
    needs: [discover, process]
    if: always() && needs.discover.outputs.has_files == 'true' && (needs.process.result == 'success' || needs.process.result == 'failure')
    runs-on: ubuntu-latest
    timeout-minutes: 20
    env:
      OP: \${{ inputs.operation }}
      DELIVERY: \${{ inputs.output_delivery }}
      AFTER_PROCESSING: \${{ inputs.after_processing }}
      OUTPUT_DIR: "${outputDir}"
      GH_TOKEN: \${{ github.token }}
    steps:
      - uses: actions/checkout@v4
        with:
          lfs: false

      - name: Download all staged worker outputs
        uses: actions/download-artifact@v4
        with:
          pattern: staging-*
          merge-multiple: true
          path: _staging

      - name: Download processed records
        uses: actions/download-artifact@v4
        continue-on-error: true
        with:
          pattern: done-*
          merge-multiple: true
          path: _done

      - name: Create combined zip archive
        run: |
          set -euo pipefail
${buildUbuntuInstallBlock(['zip'], '          ')}

          mkdir -p "\${OUTPUT_DIR}"
          ZIP_NAME="\${OP}-batch-run-\${GITHUB_RUN_NUMBER}.zip"
          ARCHIVE="\${OUTPUT_DIR}/\${ZIP_NAME}"
          ABS_ARCHIVE="$(realpath -m "\${ARCHIVE}")"
          mkdir -p "$(dirname "\${ABS_ARCHIVE}")"

          if [ ! -d "_staging" ]; then
            echo "No _staging directory was downloaded from the batch workers." >&2
            exit 1
          fi

          echo "Staged files:"
          find _staging -type f ! -name '.gitkeep' ! -name '*.zip' | sort

          if [ -z "$(find _staging -type f ! -name '.gitkeep' ! -name '*.zip')" ]; then
            echo "No output files were produced by the batch workers." >&2
            exit 1
          fi

          if [ "\${OP}" = "extract_frames" ] && [ -d "_staging/frames" ]; then
            RAW_BYTES="$(du -sb _staging/frames | awk '{print $1}')"
            (cd _staging/frames && zip -r -9 -q "\${ABS_ARCHIVE}" . -x "*.zip" ".gitkeep")
          else
            RAW_BYTES="$(find _staging -type f ! -name '.gitkeep' ! -name '*.zip' -printf '%s\\n' | awk '{s+=$1} END {print s+0}')"
            (cd _staging && zip -r -9 -q "\${ABS_ARCHIVE}" . -x "*.zip" ".gitkeep")
          fi

          if [ ! -s "\${ABS_ARCHIVE}" ]; then
            echo "Combined zip archive was not created or is empty: \${ABS_ARCHIVE}" >&2
            exit 1
          fi

          ZIP_BYTES="$(stat -c%s "\${ABS_ARCHIVE}")"
          SIZE_REPORT="$(awk -v r="\${RAW_BYTES}" -v z="\${ZIP_BYTES}" 'BEGIN { printf "%.1fMB -> %.1fMB (%.1f%% smaller)", r/1048576, z/1048576, (r>0 ? (1-z/r)*100 : 0) }')"
          echo "ARCHIVE_PATH=\${ARCHIVE}" >> "$GITHUB_ENV"
          echo "Created lossless zip (-9): \${ARCHIVE} (\${SIZE_REPORT})"

          {
            echo "## Parallel Batch Summary"
            echo ""
            echo "- **Operation:** \\\`\${OP}\\\`"
            echo "- **Delivery:** \\\`\${DELIVERY}\\\`"
            echo "- **After processing:** \\\`\${AFTER_PROCESSING}\\\`"
            echo "- **Published archive:** \\\`\${ARCHIVE}\\\` (\${SIZE_REPORT})"
            echo ""
            echo "### Included contents"
            echo ""
            echo "| Path | Size |"
            echo "| --- | ---: |"
            if [ "\${OP}" = "extract_frames" ] && [ -d "_staging/frames" ]; then
              find _staging/frames -mindepth 1 -maxdepth 1 -type d | sort | while IFS= read -r d; do
                fcount="$(find "$d" -type f | wc -l | tr -d ' ')"
                dsize="$(du -sh "$d" | awk '{print $1}')"
                echo "| \\\`$(basename "$d")/\\\` (\${fcount} files) | \${dsize} |"
              done
            else
              find _staging -type f ! -name '.gitkeep' ! -name '*.zip' | sort | while IFS= read -r f; do
                rel="\${f#_staging/}"
                fsize="$(du -h "$f" | awk '{print $1}')"
                echo "| \\\`\${rel}\\\` | \${fsize} |"
              done
            fi
          } >> "$GITHUB_STEP_SUMMARY"

      - name: Upload combined zip artifact
        if: \${{ env.DELIVERY == 'artifact' || env.DELIVERY == 'artifact_and_commit' }}
        uses: actions/upload-artifact@v4
        with:
          name: \${{ env.OP }}-batch-run-\${{ github.run_number }}
          path: \${{ env.ARCHIVE_PATH }}
          retention-days: ${config.artifactRetentionDays}

      - name: Publish zip to GitHub Release
        if: \${{ env.DELIVERY == 'release' }}
        run: |
          TAG="media-batch-\${OP}-run-\${GITHUB_RUN_NUMBER}"
          gh release create "\${TAG}" "\${ARCHIVE_PATH}" \\
            --repo "\${GITHUB_REPOSITORY}" \\
            --target "\${GITHUB_SHA}" \\
            --title "Batch Output: \${OP} (#\${GITHUB_RUN_NUMBER})" \\
            --notes "Combined zip archive generated by Parallel Batch Matrix."

      - name: Commit zip, processed history & optional input cleanup
        run: |
          set -euo pipefail
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"

          CHANGED="false"
          if [ "\${DELIVERY}" = "commit" ] || [ "\${DELIVERY}" = "artifact_and_commit" ]; then
            git add -- "\${ARCHIVE_PATH}"
            CHANGED="true"
          fi

          if [ -d "_done" ] && [ -n "$(find _done -maxdepth 1 -type f -name 'entry-*.json')" ]; then
            mkdir -p .mediaflow
            STATE_FILE=".mediaflow/processed.json"
            [ -f "\${STATE_FILE}" ] || echo "{}" > "\${STATE_FILE}"
            NOW="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
            TMP_STATE="$(mktemp)"
            cp "\${STATE_FILE}" "\${TMP_STATE}"

            for rec in _done/entry-*.json; do
              KEY="$(jq -r '.key' "\${rec}")"
              SRC_FILE="$(jq -r '.file' "\${rec}")"
              SRC_KIND="$(jq -r '.source // "repo"' "\${rec}")"
              ASSET_ID="$(jq -r '.asset_id // ""' "\${rec}")"
              NEXT_STATE="$(mktemp)"
              jq --arg k "\${KEY}" --arg ts "\${NOW}" '.[$k] = $ts' "\${TMP_STATE}" > "\${NEXT_STATE}"
              mv "\${NEXT_STATE}" "\${TMP_STATE}"

              if [ "\${AFTER_PROCESSING}" = "delete_input" ]; then
                if [ "\${SRC_KIND}" = "release" ] && [ -n "\${ASSET_ID}" ]; then
                  echo "Deleting processed release asset: \${SRC_FILE} (id=\${ASSET_ID})"
                  gh api -X DELETE "repos/\${GITHUB_REPOSITORY}/releases/assets/\${ASSET_ID}" </dev/null
                elif [ -f "\${SRC_FILE}" ]; then
                  echo "Deleting processed input file: \${SRC_FILE}"
                  git rm -f -- "\${SRC_FILE}"
                fi
              fi
            done

            mv "\${TMP_STATE}" "\${STATE_FILE}"
            git add -- "\${STATE_FILE}"
            CHANGED="true"
          fi

          if [ "\${CHANGED}" = "true" ] && ! git diff --cached --quiet; then
            git commit -m "chore(media): batch \${OP} state & output [skip ci]"
            git pull --rebase --autostash
            git push
          else
            echo "No repository changes to commit."
          fi
`;
}

function generateCleanupReleasesYaml(config: WorkflowConfig): string {
  return `name: Cleanup Releases

on:
  workflow_dispatch:
    inputs:
      mode:
        description: "What to delete from matching release(s)"
        required: true
        type: choice
        default: delete_assets_only
        options:
          - delete_assets_only
          - delete_assets_and_release
      target_tag:
        description: "Optional exact tag or prefix (leave blank for ALL releases)"
        required: false
        type: string
        default: ""
      exclude_tag:
        description: "Optional tag to protect from deletion (e.g. inbox release)"
        required: false
        type: string
        default: "inbox"
      delete_git_tags:
        description: "Also delete git tags when deleting releases"
        required: false
        type: boolean
        default: false
      dry_run:
        description: "Preview only without deleting (check to dry-run)"
        required: false
        type: boolean
        default: false

permissions:
  contents: write

jobs:
  cleanup-releases:
    name: Delete Release Files
    runs-on: ${config.runnerOs}
    timeout-minutes: 15

    env:
      GH_TOKEN: \${{ github.token }}
      MODE: \${{ inputs.mode }}
      TARGET_TAG: \${{ inputs.target_tag }}
      EXCLUDE_TAG: \${{ inputs.exclude_tag }}
      DELETE_TAGS: \${{ inputs.delete_git_tags }}
      DRY_RUN: \${{ inputs.dry_run }}

    steps:
      - name: Delete assets from matching release(s)
        run: |
          set -euo pipefail

          echo "Fetching releases for \${GITHUB_REPOSITORY}..."
          RELEASES_JSON="$(gh api --paginate "repos/\${GITHUB_REPOSITORY}/releases?per_page=100" | jq -s 'add // []')"

          if [ -n "\${TARGET_TAG}" ]; then
            MATCHED="$(echo "\${RELEASES_JSON}" | jq -c --arg t "\${TARGET_TAG}" '[.[] | select(.tag_name == $t or (.tag_name | startswith($t)))]')"
          else
            MATCHED="\${RELEASES_JSON}"
          fi

          if [ -n "\${EXCLUDE_TAG}" ]; then
            MATCHED="$(echo "\${MATCHED}" | jq -c --arg e "\${EXCLUDE_TAG}" '[.[] | select(.tag_name != $e)]')"
          fi

          REL_COUNT="$(echo "\${MATCHED}" | jq 'length')"
          echo "Matched \${REL_COUNT} release(s)."
          if [ "\${DRY_RUN}" = "true" ]; then
            echo "NOTE: dry_run is TRUE — previewing only, nothing will be deleted."
          fi

          {
            echo "## Cleanup Releases Summary"
            echo ""
            echo "- **Mode:** \\\`\${MODE}\\\`"
            echo "- **Target tag/prefix:** \\\`\${TARGET_TAG:-ALL}\\\`"
            echo "- **Dry run:** \\\`\${DRY_RUN}\\\`"
            echo "- **Matched releases:** \${REL_COUNT}"
            echo ""
            if [ "\${DRY_RUN}" = "true" ]; then
              echo "> **Dry run was enabled — nothing was deleted.** Uncheck \\\`dry_run\\\` to permanently delete."
              echo ""
            fi
          } >> "$GITHUB_STEP_SUMMARY"

          if [ "\${REL_COUNT}" -eq 0 ]; then
            echo "No matching releases found."
            echo "No matching releases found." >> "$GITHUB_STEP_SUMMARY"
            exit 0
          fi

          {
            echo "| Release Tag | Action | Item |"
            echo "| --- | --- | --- |"
          } >> "$GITHUB_STEP_SUMMARY"

          while IFS= read -r rel; do
            TAG="$(echo "\${rel}" | jq -r '.tag_name')"
            ASSET_COUNT="$(echo "\${rel}" | jq '.assets | length')"
            echo "Processing release '\${TAG}' (\${ASSET_COUNT} asset(s))..."

            if [ "\${ASSET_COUNT}" -gt 0 ]; then
              while IFS= read -r asset; do
                ASSET_ID="$(echo "\${asset}" | jq -r '.id')"
                ASSET_NAME="$(echo "\${asset}" | jq -r '.name')"
                if [ "\${DRY_RUN}" = "true" ]; then
                  echo "  [DRY RUN] Would delete asset: \${ASSET_NAME} (id=\${ASSET_ID})"
                  echo "| \\\`\${TAG}\\\` | would delete asset | \\\`\${ASSET_NAME}\\\` |" >> "$GITHUB_STEP_SUMMARY"
                else
                  echo "  Deleting asset: \${ASSET_NAME} (id=\${ASSET_ID})"
                  gh api -X DELETE "repos/\${GITHUB_REPOSITORY}/releases/assets/\${ASSET_ID}" </dev/null
                  echo "| \\\`\${TAG}\\\` | deleted asset | \\\`\${ASSET_NAME}\\\` |" >> "$GITHUB_STEP_SUMMARY"
                fi
              done < <(echo "\${rel}" | jq -c '.assets[]')
            else
              echo "  No assets in '\${TAG}'."
            fi

            if [ "\${MODE}" = "delete_assets_and_release" ]; then
              if [ "\${DRY_RUN}" = "true" ]; then
                echo "  [DRY RUN] Would delete release: \${TAG} (cleanup-tag=\${DELETE_TAGS})"
                echo "| \\\`\${TAG}\\\` | would delete release | tag cleanup: \${DELETE_TAGS} |" >> "$GITHUB_STEP_SUMMARY"
              else
                if [ "\${DELETE_TAGS}" = "true" ]; then
                  gh release delete "\${TAG}" --repo "\${GITHUB_REPOSITORY}" --yes --cleanup-tag </dev/null
                else
                  gh release delete "\${TAG}" --repo "\${GITHUB_REPOSITORY}" --yes </dev/null
                fi
                echo "| \\\`\${TAG}\\\` | deleted release | tag cleanup: \${DELETE_TAGS} |" >> "$GITHUB_STEP_SUMMARY"
              fi
            fi
          done < <(echo "\${MATCHED}" | jq -c '.[]')

          echo "Done."
`;
}

function generateCleanupInboxYaml(config: WorkflowConfig): string {
  const inputDir = config.inputDir.replace(/\/+$/, '') || 'input';
  const outputDir = config.outputDir.replace(/\/+$/, '') || 'output';
  return `name: Cleanup Inbox

on:
  workflow_dispatch:
    inputs:
      target_folder:
        description: "Which folder(s) to clear"
        required: true
        type: choice
        default: input
        options:
          - input
          - output
          - both
      file_pattern:
        description: "Optional filename pattern (e.g. *, *.mp4, *.png)"
        required: false
        type: string
        default: "*"
      older_than_days:
        description: "Only delete files committed more than N days ago (0 = delete all)"
        required: false
        type: string
        default: "0"
      dry_run:
        description: "Preview only (turn off to permanently delete & commit)"
        required: false
        type: boolean
        default: true

permissions:
  contents: write

jobs:
  cleanup-inbox:
    name: Clear Media Inbox
    runs-on: ${config.runnerOs}
    timeout-minutes: 10

    env:
      TARGET: \${{ inputs.target_folder }}
      PATTERN: \${{ inputs.file_pattern || '*' }}
      OLDER_DAYS: \${{ inputs.older_than_days || '0' }}
      DRY_RUN: \${{ inputs.dry_run }}
      INPUT_DIR: "${inputDir}"
      OUTPUT_DIR: "${outputDir}"

    steps:
      - name: Checkout repository
        uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Clean matching files from inbox
        run: |
          set -euo pipefail

          DIRS=()
          case "\${TARGET}" in
            input)  DIRS=("\${INPUT_DIR}") ;;
            output) DIRS=("\${OUTPUT_DIR}") ;;
            both)   DIRS=("\${INPUT_DIR}" "\${OUTPUT_DIR}") ;;
            *) echo "Invalid target_folder: \${TARGET}" >&2; exit 1 ;;
          esac

          CUTOFF_TS=0
          if [[ "\${OLDER_DAYS}" =~ ^[0-9]+$ ]] && [ "\${OLDER_DAYS}" -gt 0 ]; then
            CUTOFF_TS=$(( $(date -u +%s) - OLDER_DAYS * 86400 ))
          fi

          TO_DELETE="/tmp/inbox_delete_list.txt"
          : > "\${TO_DELETE}"

          for dir in "\${DIRS[@]}"; do
            [ -d "\${dir}" ] || continue
            while IFS= read -r -d '' file; do
              base="$(basename "\${file}")"
              if [ "\${base}" = ".gitkeep" ] || [ "\${base}" = "README.md" ]; then
                continue
              fi
              if [ "\${CUTOFF_TS}" -gt 0 ]; then
                FILE_TS="$(git log -1 --format=%ct -- "\${file}" 2>/dev/null || echo 0)"
                if [ "\${FILE_TS}" -ge "\${CUTOFF_TS}" ]; then
                  continue
                fi
              fi
              printf '%s\\n' "\${file}" >> "\${TO_DELETE}"
            done < <(find "\${dir}" -type f -iname "\${PATTERN}" -print0 | sort -z)
          done

          COUNT="$(wc -l < "\${TO_DELETE}" | tr -d ' ')"

          {
            echo "## Cleanup Inbox Summary"
            echo ""
            echo "- **Target folder:** \\\`\${TARGET}\\\`"
            echo "- **Pattern:** \\\`\${PATTERN}\\\`"
            echo "- **Older than (days):** \${OLDER_DAYS}"
            echo "- **Dry run:** \\\`\${DRY_RUN}\\\`"
            echo "- **Matched files:** \${COUNT}"
            echo ""
          } >> "$GITHUB_STEP_SUMMARY"

          if [ "\${COUNT}" -eq 0 ]; then
            echo "Inbox is already clean — no matching files found."
            echo "No matching files found." >> "$GITHUB_STEP_SUMMARY"
            exit 0
          fi

          {
            echo "| File | Size | Action |"
            echo "| --- | ---: | --- |"
          } >> "$GITHUB_STEP_SUMMARY"

          while IFS= read -r file; do
            size="$(du -h "\${file}" | awk '{print $1}')"
            if [ "\${DRY_RUN}" = "true" ]; then
              echo "[DRY RUN] Would delete: \${file} (\${size})"
              echo "| \\\`\${file}\\\` | \${size} | would delete |" >> "$GITHUB_STEP_SUMMARY"
            else
              echo "Deleting: \${file} (\${size})"
              git rm -f -- "\${file}"
              echo "| \\\`\${file}\\\` | \${size} | deleted |" >> "$GITHUB_STEP_SUMMARY"
            fi
          done < "\${TO_DELETE}"

          if [ "\${DRY_RUN}" != "true" ]; then
            git config user.name "github-actions[bot]"
            git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
            if git diff --cached --quiet; then
              echo "Nothing staged to commit."
            else
              git commit -m "chore(media): cleanup \${TARGET} (\${COUNT} file(s)) [skip ci]"
              git push
            fi
          fi
`;
}

function generateYoutubeToMp3Yaml(config: WorkflowConfig): string {
  const outputDir = config.outputDir.replace(/\/+$/, '') || 'output';
  return `name: YouTube to MP3

on:
  workflow_dispatch:
    inputs:
      url:
        description: "YouTube video URL (or any yt-dlp supported URL)"
        required: true
        type: string
      audio_bitrate:
        description: "MP3 audio bitrate"
        required: true
        type: choice
        default: "192k"
        options:
          - 64k
          - 96k
          - 128k
          - 160k
          - 192k
          - 256k
          - 320k
      split_mode:
        description: "Split audio into multiple parts?"
        required: true
        type: choice
        default: none
        options:
          - none
          - by_duration
          - by_parts
          - by_chapters
      split_value:
        description: "Minutes per part (by_duration) or number of parts (by_parts)"
        required: false
        type: string
        default: "10"
      zip_when_split:
        description: "Bundle split parts into a single .zip archive"
        required: false
        type: boolean
        default: true
      output_delivery:
        description: "Where to publish the converted MP3 / zip"
        required: false
        type: choice
        default: release
        options:
          - release
          - artifact
          - commit
          - artifact_and_commit

permissions:
  contents: write

jobs:
  youtube-to-mp3:
    name: Download & Convert to MP3
    runs-on: ${config.runnerOs}
    timeout-minutes: 45

    env:
      YT_URL: \${{ inputs.url }}
      AUDIO_BITRATE: \${{ inputs.audio_bitrate }}
      SPLIT_MODE: \${{ inputs.split_mode }}
      SPLIT_VALUE: \${{ inputs.split_value || '10' }}
      ZIP_WHEN_SPLIT: \${{ inputs.zip_when_split }}
      DELIVERY: \${{ inputs.output_delivery }}
      OUTPUT_DIR: "${outputDir}"
      YTDLP_COOKIES: \${{ secrets.YTDLP_COOKIES }}
      GH_TOKEN: \${{ github.token }}

    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Install FFmpeg & latest yt-dlp
        timeout-minutes: 8
        run: |
${buildUbuntuInstallBlock(['ffmpeg', 'jq', 'zip', 'python3-pip'], '          ')}
          python3 -m pip install --quiet --upgrade --break-system-packages "yt-dlp[default]"
          yt-dlp --version

      - name: Download YouTube audio & convert to MP3
        run: |
          chmod +x scripts/*.sh
          mkdir -p "\${OUTPUT_DIR}"
          ./scripts/youtube_to_mp3.sh "\${YT_URL}" "\${OUTPUT_DIR}"

      - name: Generate job summary report
        run: |
          {
            echo "## YouTube to MP3 Summary"
            echo ""
            echo "- **URL:** \${YT_URL}"
            echo "- **Bitrate:** \\\`\${AUDIO_BITRATE}\\\`"
            echo "- **Split mode:** \\\`\${SPLIT_MODE}\\\`"
            if [ "\${SPLIT_MODE}" = "by_duration" ]; then
              echo "- **Chunk length:** \${SPLIT_VALUE} min"
            elif [ "\${SPLIT_MODE}" = "by_parts" ]; then
              echo "- **Parts:** \${SPLIT_VALUE}"
            fi
            echo "- **Delivery:** \\\`\${DELIVERY}\\\`"
            echo ""
            echo "### Output files"
            echo ""
            echo "| File | Size |"
            echo "| --- | ---: |"
            find "\${OUTPUT_DIR}" -maxdepth 2 -type f ! -name '.gitkeep' | sort | while read -r f; do
              size="$(du -h "$f" | awk '{print $1}')"
              echo "| \\\`$f\\\` | $size |"
            done
          } >> "$GITHUB_STEP_SUMMARY"

      - name: Upload workflow artifact
        if: \${{ env.DELIVERY == 'artifact' || env.DELIVERY == 'artifact_and_commit' }}
        uses: actions/upload-artifact@v4
        with:
          name: \${{ env.PUBLISH_NAME }}
          path: \${{ env.PUBLISH_PATH }}
          retention-days: ${config.artifactRetentionDays}

      - name: Commit output back to repository
        if: \${{ env.DELIVERY == 'commit' || env.DELIVERY == 'artifact_and_commit' }}
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          if [ -f "\${PUBLISH_PATH}" ]; then
            git add -- "\${PUBLISH_PATH}"
          else
            git add "\${OUTPUT_DIR}"
          fi
          if git diff --cached --quiet; then
            echo "No new output to commit."
          else
            git commit -m "chore(media): youtube-to-mp3 output [skip ci]"
            git push
          fi

      - name: Publish to GitHub Release
        if: \${{ env.DELIVERY == 'release' }}
        run: |
          TAG="yt-mp3-run-\${GITHUB_RUN_NUMBER}"
          if [ -f "\${PUBLISH_PATH}" ]; then
            ASSETS=("\${PUBLISH_PATH}")
          else
            mapfile -t ASSETS < <(find "\${OUTPUT_DIR}" -maxdepth 2 -type f ! -name '.gitkeep' | sort)
          fi
          if [ "\${#ASSETS[@]}" -eq 0 ]; then
            echo "No files to publish." >&2
            exit 1
          fi
          gh release create "\${TAG}" "\${ASSETS[@]}" \\
            --repo "\${GITHUB_REPOSITORY}" \\
            --target "\${GITHUB_SHA}" \\
            --title "YouTube MP3: \${PUBLISH_NAME}" \\
            --notes "Converted at \${AUDIO_BITRATE} from \${YT_URL}"
`;
}

function generateYoutubeToMp3Script(): string {
  return `#!/usr/bin/env bash
set -euo pipefail

URL="\${1:?Missing YouTube URL}"
OUTPUT_DIR="\${2:-output}"

AUDIO_BITRATE="\${AUDIO_BITRATE:-192k}"
SPLIT_MODE="\${SPLIT_MODE:-none}"
SPLIT_VALUE="\${SPLIT_VALUE:-10}"
ZIP_WHEN_SPLIT="\${ZIP_WHEN_SPLIT:-true}"

WORK_DIR="$(mktemp -d)"
COOKIES_FILE=""

cleanup() {
  rm -rf "\${WORK_DIR}"
  if [ -n "\${COOKIES_FILE}" ] && [ -f "\${COOKIES_FILE}" ]; then
    rm -f "\${COOKIES_FILE}"
  fi
}
trap cleanup EXIT

mkdir -p "\${OUTPUT_DIR}"

YTDLP_ARGS=(
  --no-playlist
  --windows-filenames
  --write-info-json
  --embed-metadata
  -f "bestaudio/best"
  -x
  --audio-format mp3
  --audio-quality "\${AUDIO_BITRATE}"
  -o "\${WORK_DIR}/%(title).120s.%(ext)s"
)

if yt-dlp --help 2>&1 | grep -q -- '--js-runtimes'; then
  if command -v node >/dev/null 2>&1; then
    YTDLP_ARGS+=(--js-runtimes node)
  fi
fi

if yt-dlp --help 2>&1 | grep -q -- '--remote-components'; then
  YTDLP_ARGS+=(--remote-components ejs:github)
fi

if [ -n "\${YTDLP_COOKIES:-}" ]; then
  COOKIES_FILE="$(mktemp)"
  printf '%s\\n' "\${YTDLP_COOKIES}" | tr -d '\\r' > "\${COOKIES_FILE}"
  YTDLP_ARGS+=(--cookies "\${COOKIES_FILE}")
  echo "Using YTDLP_COOKIES secret for authentication."
fi

echo "Downloading and converting to MP3 (\${AUDIO_BITRATE})..."
if yt-dlp "\${YTDLP_ARGS[@]}" "\${URL}"; then
  :
elif [ -z "\${COOKIES_FILE}" ]; then
  SUCCEEDED="false"
  for CLIENT in "android" "ios" "mweb" "tv_embedded" "web_safari"; do
    echo "Default client failed. Retrying with YouTube player client: \${CLIENT}..."
    rm -rf "\${WORK_DIR}"/*
    if yt-dlp "\${YTDLP_ARGS[@]}" --extractor-args "youtube:player_client=\${CLIENT}" "\${URL}"; then
      SUCCEEDED="true"
      break
    fi
  done
  if [ "\${SUCCEEDED}" != "true" ]; then
    echo "All unauthenticated YouTube clients were blocked by YouTube's bot check on this GitHub runner IP." >&2
    exit 1
  fi
else
  SUCCEEDED="false"
  for CLIENT in "web_safari" "web" "mweb"; do
    echo "Default client failed with cookies. Retrying with YouTube player client: \${CLIENT}..."
    rm -rf "\${WORK_DIR}"/*
    if yt-dlp "\${YTDLP_ARGS[@]}" --extractor-args "youtube:player_client=\${CLIENT}" "\${URL}"; then
      SUCCEEDED="true"
      break
    fi
  done
  if [ "\${SUCCEEDED}" != "true" ]; then
    echo "Failed to download an audio format even with cookies and EJS enabled." >&2
    exit 1
  fi
fi

SRC_MP3="$(find "\${WORK_DIR}" -maxdepth 1 -type f -iname "*.mp3" | head -n 1 || true)"
if [ -z "\${SRC_MP3}" ] || [ ! -f "\${SRC_MP3}" ]; then
  echo "No MP3 file was produced by yt-dlp." >&2
  exit 1
fi

TITLE="$(basename "\${SRC_MP3%.mp3}")"
SAFE_NAME="$(printf '%s' "\${TITLE}" | tr '/\\\\:"<>|*?' '_')"
INFO_JSON="$(find "\${WORK_DIR}" -maxdepth 1 -type f -iname "*.info.json" | head -n 1 || true)"

SPLIT_DIR="\${WORK_DIR}/parts"
mkdir -p "\${SPLIT_DIR}"
DID_SPLIT="false"

case "\${SPLIT_MODE}" in
  none)
    ;;

  by_duration)
    MINS="\${SPLIT_VALUE:-10}"
    SEG_SEC="$(awk -v m="\${MINS}" 'BEGIN { s = (m + 0) * 60; if (s < 10) s = 60; printf "%d", s }')"
    echo "Splitting every \${SEG_SEC}s (\${MINS} min)..."
    ffmpeg -y -hide_banner -loglevel warning -i "\${SRC_MP3}" \\
      -f segment -segment_time "\${SEG_SEC}" -segment_start_number 1 -c copy \\
      "\${SPLIT_DIR}/\${TITLE}_part%02d.mp3"
    DID_SPLIT="true"
    ;;

  by_parts)
    PARTS="\${SPLIT_VALUE:-2}"
    DURATION="$(ffprobe -v error -show_entries format=duration -of csv=p=0 "\${SRC_MP3}")"
    SEG_SEC="$(awk -v d="\${DURATION}" -v n="\${PARTS}" 'BEGIN {
      p = int(n + 0); if (p < 1) p = 1;
      v = d / p; if (v < 1) v = 1;
      printf "%.3f", v
    }')"
    echo "Splitting \${DURATION}s audio into \${PARTS} equal parts (~ \${SEG_SEC}s each)..."
    ffmpeg -y -hide_banner -loglevel warning -i "\${SRC_MP3}" \\
      -f segment -segment_time "\${SEG_SEC}" -segment_start_number 1 -c copy \\
      "\${SPLIT_DIR}/\${TITLE}_part%02d.mp3"
    DID_SPLIT="true"
    ;;

  by_chapters)
    CHAPTER_COUNT=0
    if [ -n "\${INFO_JSON}" ] && [ -f "\${INFO_JSON}" ]; then
      CHAPTER_COUNT="$(jq '(.chapters // []) | length' "\${INFO_JSON}")"
    fi
    if [ "\${CHAPTER_COUNT}" -gt 0 ]; then
      echo "Found \${CHAPTER_COUNT} chapter(s). Splitting..."
      IDX=1
      while IFS= read -r ch; do
        START="$(echo "\${ch}" | jq -r '.start_time')"
        END="$(echo "\${ch}" | jq -r '.end_time')"
        CH_TITLE="$(echo "\${ch}" | jq -r '.title // "chapter"' | tr '/\\\\:"<>|*?' '_' | cut -c1-60)"
        PADDED="$(printf '%02d' "\${IDX}")"
        ffmpeg -y -hide_banner -loglevel warning -i "\${SRC_MP3}" \\
          -ss "\${START}" -to "\${END}" -c copy \\
          "\${SPLIT_DIR}/\${TITLE}_part\${PADDED}_\${CH_TITLE}.mp3" </dev/null
        IDX=$((IDX + 1))
      done < <(jq -c '.chapters[]' "\${INFO_JSON}")
      DID_SPLIT="true"
    else
      echo "No chapters found on this video — keeping as a single MP3."
    fi
    ;;

  *)
    echo "Unsupported split_mode: \${SPLIT_MODE}" >&2
    exit 1
    ;;
esac

PART_COUNT="$(find "\${SPLIT_DIR}" -maxdepth 1 -type f -iname "*.mp3" | wc -l | tr -d ' ')"

if [ "\${DID_SPLIT}" = "true" ] && [ "\${PART_COUNT}" -gt 1 ]; then
  if [ "\${ZIP_WHEN_SPLIT}" = "true" ]; then
    ARCHIVE="\${OUTPUT_DIR}/\${TITLE}.zip"
    ABS_ARCHIVE="$(realpath -m "\${ARCHIVE}")"
    (cd "\${SPLIT_DIR}" && zip -r -9 -q "\${ABS_ARCHIVE}" . -x "*.zip")
    echo "Created split archive: \${ARCHIVE} (\${PART_COUNT} parts)"
    if [ -n "\${GITHUB_ENV:-}" ]; then
      echo "PUBLISH_PATH=\${ARCHIVE}" >> "$GITHUB_ENV"
      echo "PUBLISH_NAME=\${SAFE_NAME}" >> "$GITHUB_ENV"
    fi
  else
    cp "\${SPLIT_DIR}"/*.mp3 "\${OUTPUT_DIR}/"
    echo "Saved \${PART_COUNT} split MP3 files to \${OUTPUT_DIR}/"
    if [ -n "\${GITHUB_ENV:-}" ]; then
      echo "PUBLISH_PATH=\${OUTPUT_DIR}/*.mp3" >> "$GITHUB_ENV"
      echo "PUBLISH_NAME=\${SAFE_NAME}" >> "$GITHUB_ENV"
    fi
  fi
else
  DST="\${OUTPUT_DIR}/\${TITLE}.mp3"
  cp "\${SRC_MP3}" "\${DST}"
  echo "Saved single MP3: \${DST}"
  if [ -n "\${GITHUB_ENV:-}" ]; then
    echo "PUBLISH_PATH=\${DST}" >> "$GITHUB_ENV"
    echo "PUBLISH_NAME=\${SAFE_NAME}" >> "$GITHUB_ENV"
  fi
fi
`;
}

function generateConvertMediaScript(): string {
  return `#!/usr/bin/env bash
set -euo pipefail

OPERATION="\${1:-convert_video}"
INPUT_PATH="\${2:-input}"
OUTPUT_DIR="\${3:-output}"

VIDEO_FORMAT="\${VIDEO_FORMAT:-mp4}"
VIDEO_CODEC="\${VIDEO_CODEC:-libx264}"
AUDIO_FORMAT="\${AUDIO_FORMAT:-mp3}"
AUDIO_CODEC="\${AUDIO_CODEC:-aac}"
ENCODING_PRESET="\${ENCODING_PRESET:-medium}"
QUALITY_CRF="\${QUALITY_CRF:-22}"
RESOLUTION="\${RESOLUTION:-original}"
FPS="\${FPS:-original}"
AUDIO_BITRATE="\${AUDIO_BITRATE:-192k}"
AUDIO_SAMPLE_RATE="\${AUDIO_SAMPLE_RATE:-keep}"
AUDIO_CHANNELS="\${AUDIO_CHANNELS:-keep}"
WEB_FASTSTART="\${WEB_FASTSTART:-true}"
GIF_PALETTE="\${GIF_PALETTE:-true}"
GIF_FPS="\${GIF_FPS:-12}"
GIF_WIDTH="\${GIF_WIDTH:-640}"
STRIP_METADATA="\${STRIP_METADATA:-false}"
START_TIME="\${START_TIME:-}"
END_TIME="\${END_TIME:-}"

mkdir -p "\${OUTPUT_DIR}"

collect_files() {
  local target="$1"
  local kind="$2"
  if [ -f "\${target}" ]; then
    printf '%s\\n' "\${target}"
    return
  fi
  if [ ! -d "\${target}" ]; then
    echo "Input path not found: \${target}" >&2
    exit 1
  fi
  if [ "\${kind}" = "audio" ]; then
    find "\${target}" -type f \\
      \\( -iname "*.mp3" -o -iname "*.wav" -o -iname "*.flac" -o -iname "*.m4a" \\
         -o -iname "*.ogg" -o -iname "*.opus" -o -iname "*.aac" -o -iname "*.wma" \\) | sort
  elif [ "\${kind}" = "extract_audio" ]; then
    find "\${target}" -type f \\
      \\( -iname "*.mp4" -o -iname "*.mov" -o -iname "*.mkv" -o -iname "*.webm" \\
         -o -iname "*.avi" -o -iname "*.m4v" -o -iname "*.flv" -o -iname "*.ts" \\) | sort
  else
    find "\${target}" -type f \\
      \\( -iname "*.mp4" -o -iname "*.mov" -o -iname "*.mkv" -o -iname "*.webm" \\
         -o -iname "*.avi" -o -iname "*.m4v" -o -iname "*.flv" -o -iname "*.ts" -o -iname "*.gif" \\) | sort
  fi
}

build_trim_args() {
  TRIM_ARGS=()
  if [ -n "\${START_TIME}" ]; then
    TRIM_ARGS+=(-ss "\${START_TIME}")
  fi
  if [ -n "\${END_TIME}" ]; then
    TRIM_ARGS+=(-to "\${END_TIME}")
  fi
}

build_video_filters() {
  VF_PARTS=()
  if [ "\${RESOLUTION}" != "original" ] && [[ "\${RESOLUTION}" == *x* ]]; then
    local w="\${RESOLUTION%x*}"
    local h="\${RESOLUTION#*x}"
    if [ "\${RESOLUTION}" = "1080x1920" ] || [ "\${RESOLUTION}" = "1080x1080" ]; then
      VF_PARTS+=("scale=\${w}:\${h}:force_original_aspect_ratio=increase,crop=\${w}:\${h}")
    else
      VF_PARTS+=("scale=\${w}:\${h}:force_original_aspect_ratio=decrease")
    fi
  fi
  if [ "\${FPS}" != "original" ]; then
    VF_PARTS+=("fps=\${FPS}")
  fi
}

convert_audio_file() {
  local src="\$1"
  local base
  base="$(basename "\${src%.*}")"
  local ext="\${AUDIO_FORMAT}"
  local codec="aac"

  case "\${AUDIO_FORMAT}" in
    mp3)  codec="libmp3lame"; ext="mp3" ;;
    m4a)  codec="aac";        ext="m4a" ;;
    flac) codec="flac";       ext="flac" ;;
    wav)  codec="pcm_s16le";  ext="wav" ;;
    ogg)  codec="libvorbis";  ext="ogg" ;;
    opus) codec="libopus";    ext="opus" ;;
    alac) codec="alac";       ext="m4a" ;;
  esac

  local dst="\${OUTPUT_DIR}/\${base}.\${ext}"
  local cmd=(ffmpeg -y -hide_banner -loglevel warning)
  build_trim_args
  cmd+=("\${TRIM_ARGS[@]}" -i "\${src}" -vn -c:a "\${codec}")

  if [[ "\${AUDIO_FORMAT}" != "flac" && "\${AUDIO_FORMAT}" != "wav" && "\${AUDIO_FORMAT}" != "alac" ]]; then
    cmd+=(-b:a "\${AUDIO_BITRATE}")
  fi
  if [ "\${AUDIO_SAMPLE_RATE}" != "keep" ]; then
    cmd+=(-ar "\${AUDIO_SAMPLE_RATE}")
  fi
  if [ "\${AUDIO_CHANNELS}" != "keep" ]; then
    cmd+=(-ac "\${AUDIO_CHANNELS}")
  fi
  if [ "\${STRIP_METADATA}" = "true" ]; then
    cmd+=(-map_metadata -1)
  fi
  cmd+=("\${dst}")

  echo "Audio: \${src} -> \${dst}"
  "\${cmd[@]}"
}

convert_video_file() {
  local src="\$1"
  local base
  base="$(basename "\${src%.*}")"
  local ext="\${VIDEO_FORMAT}"
  [ "\${VIDEO_FORMAT}" = "webp_anim" ] && ext="webp"
  local dst="\${OUTPUT_DIR}/\${base}.\${ext}"

  build_trim_args
  local cmd=(ffmpeg -y -hide_banner -loglevel warning "\${TRIM_ARGS[@]}" -i "\${src}")

  if [ "\${VIDEO_FORMAT}" = "gif" ]; then
    local gvf="fps=\${GIF_FPS},scale=\${GIF_WIDTH}:-1:flags=lanczos"
    if [ "\${GIF_PALETTE}" = "true" ]; then
      gvf="\${gvf},split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=5"
    fi
    cmd+=(-vf "\${gvf}" -loop 0 "\${dst}")
    echo "GIF: \${src} -> \${dst}"
    "\${cmd[@]}"
    return
  fi

  if [ "\${VIDEO_FORMAT}" = "webp_anim" ]; then
    cmd+=(-vf "fps=\${GIF_FPS},scale=\${GIF_WIDTH}:-1:flags=lanczos" -c:v libwebp -lossless 0 -q:v 75 -loop 0 -an "\${dst}")
    echo "Animated WebP: \${src} -> \${dst}"
    "\${cmd[@]}"
    return
  fi

  build_video_filters
  if [ "\${#VF_PARTS[@]}" -gt 0 ] && [ "\${VIDEO_CODEC}" != "copy" ]; then
    local vf_joined
    vf_joined="$(IFS=,; echo "\${VF_PARTS[*]}")"
    cmd+=(-vf "\${vf_joined}")
  fi

  if [ "\${VIDEO_FORMAT}" = "webm" ]; then
    local wc="libvpx-vp9"
    [ "\${VIDEO_CODEC}" = "libaom-av1" ] && wc="libaom-av1"
    cmd+=(-c:v "\${wc}" -crf "\${QUALITY_CRF}" -b:v 0 -c:a libopus -b:a "\${AUDIO_BITRATE}")
  elif [ "\${VIDEO_FORMAT}" = "mov" ] && [ "\${VIDEO_CODEC}" = "prores_ks" ]; then
    cmd+=(-c:v prores_ks -profile:v 3 -pix_fmt yuv422p10le -c:a pcm_s16le)
  elif [ "\${VIDEO_CODEC}" = "copy" ]; then
    cmd+=(-c copy)
  else
    cmd+=(-c:v "\${VIDEO_CODEC}" -preset "\${ENCODING_PRESET}" -crf "\${QUALITY_CRF}")
    if [ "\${VIDEO_CODEC}" = "libx264" ] || [ "\${VIDEO_CODEC}" = "libx265" ]; then
      cmd+=(-pix_fmt yuv420p)
    fi
    cmd+=(-c:a "\${AUDIO_CODEC}" -b:a "\${AUDIO_BITRATE}")
    [ "\${AUDIO_SAMPLE_RATE}" != "keep" ] && cmd+=(-ar "\${AUDIO_SAMPLE_RATE}")
    [ "\${AUDIO_CHANNELS}" != "keep" ] && cmd+=(-ac "\${AUDIO_CHANNELS}")
  fi

  if [ "\${VIDEO_FORMAT}" = "mp4" ] && [ "\${WEB_FASTSTART}" = "true" ]; then
    cmd+=(-movflags +faststart)
  fi
  if [ "\${STRIP_METADATA}" = "true" ]; then
    cmd+=(-map_metadata -1)
  fi
  cmd+=("\${dst}")

  echo "Video: \${src} -> \${dst}"
  "\${cmd[@]}"
}

KIND="video"
[ "\${OPERATION}" = "convert_audio" ] && KIND="audio"
[ "\${OPERATION}" = "extract_audio" ] && KIND="extract_audio"

mapfile -t FILES < <(collect_files "\${INPUT_PATH}" "\${KIND}")
if [ "\${#FILES[@]}" -eq 0 ]; then
  echo "No matching media files found in \${INPUT_PATH}"
  exit 1
fi

for f in "\${FILES[@]}"; do
  if [ "\${OPERATION}" = "convert_video" ]; then
    convert_video_file "\${f}"
  else
    convert_audio_file "\${f}"
  fi
done
`;
}

function generateExtractFramesScript(): string {
  return `#!/usr/bin/env bash
set -euo pipefail

INPUT_PATH="\${1:-input}"
OUT_ROOT="\${2:-output/frames}"

FRAME_MODE="\${FRAME_MODE:-interval}"
FRAME_VALUE="\${FRAME_VALUE:-5}"
FRAME_FORMAT="\${FRAME_FORMAT:-png}"
FRAME_JPEG_QUALITY="\${FRAME_JPEG_QUALITY:-2}"
FRAME_SCALE_WIDTH="\${FRAME_SCALE_WIDTH:-original}"
FRAME_NAMING="\${FRAME_NAMING:-sequential_timestamp}"
FRAME_MANIFEST="\${FRAME_MANIFEST:-true}"
START_TIME="\${START_TIME:-}"
END_TIME="\${END_TIME:-}"

mkdir -p "\${OUT_ROOT}"

collect_videos() {
  local target="\$1"
  if [ -f "\${target}" ]; then
    printf '%s\\n' "\${target}"
    return
  fi
  find "\${target}" -type f \\
    \\( -iname "*.mp4" -o -iname "*.mov" -o -iname "*.mkv" -o -iname "*.webm" \\
       -o -iname "*.avi" -o -iname "*.m4v" -o -iname "*.flv" -o -iname "*.ts" \\) | sort
}

quality_args() {
  if [ "\${FRAME_FORMAT}" = "jpg" ]; then
    printf '%s\\n' "-q:v" "\${FRAME_JPEG_QUALITY}"
  elif [ "\${FRAME_FORMAT}" = "webp" ]; then
    local q=$(( 100 - FRAME_JPEG_QUALITY * 4 ))
    [ "\${q}" -lt 15 ] && q=15
    printf '%s\\n' "-q:v" "\${q}"
  else
    printf '%s\\n' "-compression_level" "3"
  fi
}

extract_one() {
  local src="\$1"
  local base
  base="$(basename "\${src%.*}")"
  local dest="\${OUT_ROOT}/\${base}"
  mkdir -p "\${dest}"

  local duration
  duration="$(ffprobe -v error -show_entries format=duration -of csv=p=0 "\${src}" || echo "0")"
  if [ -z "\${duration}" ] || [ "\${duration}" = "N/A" ]; then
    duration="0"
  fi

  local trim_args=()
  [ -n "\${START_TIME}" ] && trim_args+=(-ss "\${START_TIME}")
  [ -n "\${END_TIME}" ] && trim_args+=(-to "\${END_TIME}")

  local scale_suffix=""
  if [ "\${FRAME_SCALE_WIDTH}" != "original" ]; then
    scale_suffix=",scale=\${FRAME_SCALE_WIDTH}:-1"
  fi

  mapfile -t QARGS < <(quality_args)
  local pattern="\${dest}/\${base}_%05d.\${FRAME_FORMAT}"

  echo "Extracting (\${FRAME_MODE}) from \${src} [duration=\${duration}s] -> \${dest}/"

  case "\${FRAME_MODE}" in
    all)
      if [ "\${FRAME_SCALE_WIDTH}" != "original" ]; then
        ffmpeg -y -hide_banner -loglevel warning "\${trim_args[@]}" -i "\${src}" \\
          -vf "scale=\${FRAME_SCALE_WIDTH}:-1" -vsync 0 "\${QARGS[@]}" "\${pattern}"
      else
        ffmpeg -y -hide_banner -loglevel warning "\${trim_args[@]}" -i "\${src}" \\
          -vsync 0 "\${QARGS[@]}" "\${pattern}"
      fi
      ;;

    interval)
      local step="\${FRAME_VALUE:-5}"
      ffmpeg -y -hide_banner -loglevel warning "\${trim_args[@]}" -i "\${src}" \\
        -vf "fps=1/\${step}\${scale_suffix}" "\${QARGS[@]}" "\${pattern}"
      ;;

    count)
      local n="\${FRAME_VALUE:-12}"
      local fps_val
      fps_val="$(awk -v d="\${duration}" -v n="\${n}" 'BEGIN { if (d <= 0) d = 1; printf "%.6f", n / d }')"
      ffmpeg -y -hide_banner -loglevel warning "\${trim_args[@]}" -i "\${src}" \\
        -vf "fps=\${fps_val}\${scale_suffix}" -frames:v "\${n}" "\${QARGS[@]}" "\${pattern}"
      ;;

    timestamps)
      local idx=1
      IFS=',' read -ra TS_ARRAY <<< "\${FRAME_VALUE}"
      for raw_ts in "\${TS_ARRAY[@]}"; do
        local ts
        ts="$(echo "\${raw_ts}" | xargs)"
        [ -z "\${ts}" ] && continue
        local safe_ts="\${ts//:/-}"
        local out_file
        if [ "\${FRAME_NAMING}" = "timestamp" ]; then
          out_file="\${dest}/\${base}_\${safe_ts}.\${FRAME_FORMAT}"
        else
          out_file="\${dest}/\${base}_$(printf '%04d' "\${idx}")_\${safe_ts}.\${FRAME_FORMAT}"
        fi
        local vf_opt=()
        [ "\${FRAME_SCALE_WIDTH}" != "original" ] && vf_opt=(-vf "scale=\${FRAME_SCALE_WIDTH}:-1")
        ffmpeg -y -hide_banner -loglevel warning -ss "\${ts}" -i "\${src}" \\
          -frames:v 1 "\${vf_opt[@]}" "\${QARGS[@]}" "\${out_file}"
        idx=$((idx + 1))
      done
      ;;

    scene)
      local threshold="\${FRAME_VALUE:-0.35}"
      ffmpeg -y -hide_banner -loglevel warning "\${trim_args[@]}" -i "\${src}" \\
        -vf "select='gt(scene\\,\${threshold})'\${scale_suffix}" -vsync vfr "\${QARGS[@]}" "\${pattern}"
      ;;

    keyframes)
      local vf_opt=()
      [ "\${FRAME_SCALE_WIDTH}" != "original" ] && vf_opt=(-vf "scale=\${FRAME_SCALE_WIDTH}:-1")
      ffmpeg -y -hide_banner -loglevel warning "\${trim_args[@]}" -skip_frame nokey -i "\${src}" \\
        "\${vf_opt[@]}" -vsync vfr "\${QARGS[@]}" "\${pattern}"
      ;;

    contact_sheet)
      local grid="\${FRAME_VALUE:-4x3}"
      local cols="\${grid%x*}"
      local rows="\${grid#*x}"
      local total=$((cols * rows))
      local cell_w="\${FRAME_SCALE_WIDTH}"
      [ "\${cell_w}" = "original" ] && cell_w="480"
      local step_fps
      step_fps="$(awk -v d="\${duration}" -v n="\${total}" 'BEGIN { if (d <= 0) d = 1; printf "%.6f", n / d }')"
      ffmpeg -y -hide_banner -loglevel warning "\${trim_args[@]}" -i "\${src}" \\
        -vf "fps=\${step_fps},scale=\${cell_w}:-1,tile=\${cols}x\${rows}:padding=4:margin=8" \\
        -frames:v 1 "\${QARGS[@]}" "\${dest}/\${base}_contact_sheet.\${FRAME_FORMAT}"
      ;;

    *)
      echo "Unknown FRAME_MODE: \${FRAME_MODE}" >&2
      exit 1
      ;;
  esac

  if [ "\${FRAME_MANIFEST}" = "true" ]; then
    local count
    count="$(find "\${dest}" -maxdepth 1 -type f -name "*.\${FRAME_FORMAT}" | wc -l | tr -d ' ')"
    jq -n \\
      --arg source "\${src}" \\
      --arg mode "\${FRAME_MODE}" \\
      --arg value "\${FRAME_VALUE}" \\
      --arg format "\${FRAME_FORMAT}" \\
      --arg duration "\${duration}" \\
      --argjson frameCount "\${count}" \\
      --argjson files "$(find "\${dest}" -maxdepth 1 -type f -name "*.\${FRAME_FORMAT}" | sort | jq -R . | jq -s .)" \\
      '{source: $source, mode: $mode, parameter: $value, format: $format, durationSeconds: ($duration | tonumber), frameCount: $frameCount, files: $files}' \\
      > "\${dest}/manifest.json"
  fi
}

mapfile -t VIDEOS < <(collect_videos "\${INPUT_PATH}")
if [ "\${#VIDEOS[@]}" -eq 0 ]; then
  echo "No video files found in \${INPUT_PATH}" >&2
  exit 1
fi

for v in "\${VIDEOS[@]}"; do
  extract_one "\${v}"
done
`;
}

function generateExtraOpsScript(): string {
  return `#!/usr/bin/env bash
set -euo pipefail

OPERATION="\${1}"
INPUT_PATH="\${2:-input}"
OUTPUT_DIR="\${3:-output}"
START_TIME="\${START_TIME:-}"
END_TIME="\${END_TIME:-}"
EXTRA_PARAM="\${EXTRA_PARAM:-}"
DEFAULT_TARGET_MB="\${DEFAULT_TARGET_MB:-25}"
DEFAULT_LUFS="\${DEFAULT_LUFS:--14}"
DEFAULT_SPEED="\${DEFAULT_SPEED:-2}"

mkdir -p "\${OUTPUT_DIR}"

list_media_files() {
  if [ -f "\${INPUT_PATH}" ]; then
    printf '%s\\0' "\${INPUT_PATH}"
  else
    find "\${INPUT_PATH}" -type f \\
      \\( -iname "*.mp4" -o -iname "*.mov" -o -iname "*.mkv" -o -iname "*.webm" -o -iname "*.m4v" \\
         -o -iname "*.avi" -o -iname "*.mp3" -o -iname "*.wav" -o -iname "*.flac" \\
         -o -iname "*.m4a" -o -iname "*.aac" -o -iname "*.ogg" -o -iname "*.opus" \\) -print0 | sort -z
  fi
}

first_media_file() {
  local f=""
  IFS= read -r -d '' f < <(list_media_files) || true
  if [ -z "\${f}" ]; then
    echo "No media file found in \${INPUT_PATH}" >&2
    exit 1
  fi
  echo "\${f}"
}

has_video_stream() {
  local src="\$1"
  local v
  v="$(ffprobe -v error -select_streams v:0 -show_entries stream=codec_type -of csv=p=0 "\${src}" 2>/dev/null || true)"
  [ -n "\${v}" ]
}

run_audio_filter() {
  local src="\$1"
  local filter="\$2"
  local base ext ext_lc
  base="$(basename "\${src%.*}")"
  ext="\${src##*.}"
  ext_lc="$(printf '%s' "\${ext}" | tr '[:upper:]' '[:lower:]')"

  local args=(-y -hide_banner -loglevel warning -i "\${src}" -af "\${filter}")
  if has_video_stream "\${src}"; then
    args+=(-c:v copy)
  fi

  case "\${ext_lc}" in
    mp3)  args+=(-c:a libmp3lame -b:a "\${AUDIO_BITRATE:-192k}") ;;
    m4a|aac) args+=(-c:a aac -b:a "\${AUDIO_BITRATE:-192k}") ;;
    opus) args+=(-c:a libopus -b:a "\${AUDIO_BITRATE:-128k}") ;;
    ogg)  args+=(-c:a libvorbis -q:a 5) ;;
    flac) args+=(-c:a flac) ;;
    wav)  args+=(-c:a pcm_s16le) ;;
    *)    args+=(-c:a aac -b:a "\${AUDIO_BITRATE:-192k}") ;;
  esac

  ffmpeg "\${args[@]}" "\${OUTPUT_DIR}/\${base}.\${ext}"
}

# Build chained atempo filters for speeds outside [0.5, 2.0]
build_atempo_chain() {
  local s="\$1"
  awk -v speed="\${s}" 'BEGIN {
    rem = speed + 0;
    if (rem <= 0) rem = 1;
    out = "";
    while (rem > 2.0) {
      out = out (out ? "," : "") "atempo=2.0";
      rem /= 2.0;
    }
    while (rem < 0.5) {
      out = out (out ? "," : "") "atempo=0.5";
      rem /= 0.5;
    }
    out = out (out ? "," : "") sprintf("atempo=%.4f", rem);
    print out;
  }'
}

case "\${OPERATION}" in
  trim_clip)
    SRC="$(first_media_file)"
    BASE="$(basename "\${SRC%.*}")"
    EXT="\${SRC##*.}"
    ARGS=()
    [ -n "\${START_TIME}" ] && ARGS+=(-ss "\${START_TIME}")
    [ -n "\${END_TIME}" ] && ARGS+=(-to "\${END_TIME}")
    ffmpeg -y -hide_banner -loglevel warning "\${ARGS[@]}" -i "\${SRC}" -c copy "\${OUTPUT_DIR}/\${BASE}.\${EXT}"
    ;;

  concat_videos)
    LIST_FILE="/tmp/concat_list.txt"
    : > "\${LIST_FILE}"
    while IFS= read -r f; do
      printf "file '%s'\\n" "$(realpath "\${f}")" >> "\${LIST_FILE}"
    done < <(find "\${INPUT_PATH}" -maxdepth 2 -type f \\
      \\( -iname "*.mp4" -o -iname "*.mov" -o -iname "*.mkv" -o -iname "*.webm" \\) | sort)
    if [ ! -s "\${LIST_FILE}" ]; then
      echo "No video files found to concatenate in \${INPUT_PATH}" >&2
      exit 1
    fi
    ffmpeg -y -hide_banner -loglevel warning -f concat -safe 0 -i "\${LIST_FILE}" \\
      -c copy "\${OUTPUT_DIR}/merged.mp4" || \\
    ffmpeg -y -hide_banner -loglevel warning -f concat -safe 0 -i "\${LIST_FILE}" \\
      -c:v libx264 -preset fast -crf 22 -pix_fmt yuv420p -c:a aac -b:a 192k "\${OUTPUT_DIR}/merged.mp4"
    ;;

  merge_audio)
    AUDIO_FILES=()
    while IFS= read -r -d '' f; do
      AUDIO_FILES+=("\$f")
    done < <(find "\${INPUT_PATH}" -maxdepth 3 -type f \\
      \\( -iname "*.mp3" -o -iname "*.m4a" -o -iname "*.wav" -o -iname "*.flac" \\
         -o -iname "*.aac" -o -iname "*.ogg" -o -iname "*.opus" \\) -print0 | sort -Vz)

    COUNT="\${#AUDIO_FILES[@]}"
    if [ "\${COUNT}" -lt 2 ]; then
      echo "Need at least 2 audio files to merge in '\${INPUT_PATH}' (found \${COUNT})." >&2
      exit 1
    fi

    RAW_NAME="\${EXTRA_PARAM:-merged}"
    SAFE_NAME="$(printf '%s' "\${RAW_NAME}" | tr '/\\\\:"<>|*?' '_')"
    OUT_EXT="$(printf '%s' "\${AUDIO_FORMAT:-mp3}" | tr '[:upper:]' '[:lower:]')"
    case "\${OUT_EXT}" in
      alac) OUT_EXT="m4a" ;;
    esac
    OUT_FILE="\${OUTPUT_DIR}/\${SAFE_NAME}.\${OUT_EXT}"

    echo "Merging \${COUNT} audio file(s) in order -> \${OUT_FILE}:"
    printf '  - %s\\n' "\${AUDIO_FILES[@]}"

    # Try fast lossless stream copy when extensions match
    FIRST_EXT="$(printf '%s' "\${AUDIO_FILES[0]##*.}" | tr '[:upper:]' '[:lower:]')"
    SAME_EXT="true"
    for f in "\${AUDIO_FILES[@]}"; do
      CUR_EXT="$(printf '%s' "\${f##*.}" | tr '[:upper:]' '[:lower:]')"
      if [ "\${CUR_EXT}" != "\${FIRST_EXT}" ]; then
        SAME_EXT="false"
        break
      fi
    done

    COPIED="false"
    if [ "\${SAME_EXT}" = "true" ] && [ "\${FIRST_EXT}" = "\${OUT_EXT}" ]; then
      LIST_FILE="$(mktemp)"
      : > "\${LIST_FILE}"
      for f in "\${AUDIO_FILES[@]}"; do
        ABS_F="$(realpath "\${f}")"
        ESC_F="$(printf '%s' "\${ABS_F}" | sed "s/'/'\\\\\\\\''/g")"
        printf "file '%s'\\n" "\${ESC_F}" >> "\${LIST_FILE}"
      done
      if ffmpeg -y -hide_banner -loglevel warning -f concat -safe 0 -i "\${LIST_FILE}" -c copy "\${OUT_FILE}"; then
        COPIED="true"
        echo "Merged losslessly with stream copy!"
      fi
      rm -f "\${LIST_FILE}"
    fi

    if [ "\${COPIED}" != "true" ]; then
      echo "Re-encoding & concatenating to ensure seamless playback..."
      FF_INPUTS=()
      FILTER_PARTS=""
      CONCAT_INPUTS=""
      for i in "\${!AUDIO_FILES[@]}"; do
        FF_INPUTS+=(-i "\${AUDIO_FILES[\$i]}")
        FILTER_PARTS+="[\${i}:a]aresample=48000,aformat=channel_layouts=stereo[a\${i}];"
        CONCAT_INPUTS+="[a\${i}]"
      done
      FILTER_COMPLEX="\${FILTER_PARTS}\${CONCAT_INPUTS}concat=n=\${COUNT}:v=0:a=1[outa]"

      CODEC_ARGS=()
      case "\${OUT_EXT}" in
        mp3)  CODEC_ARGS=(-c:a libmp3lame -b:a "\${AUDIO_BITRATE:-192k}") ;;
        m4a|aac) CODEC_ARGS=(-c:a aac -b:a "\${AUDIO_BITRATE:-192k}") ;;
        opus) CODEC_ARGS=(-c:a libopus -b:a "\${AUDIO_BITRATE:-128k}") ;;
        ogg)  CODEC_ARGS=(-c:a libvorbis -q:a 5) ;;
        flac) CODEC_ARGS=(-c:a flac) ;;
        wav)  CODEC_ARGS=(-c:a pcm_s16le) ;;
        *)    CODEC_ARGS=(-c:a libmp3lame -b:a "\${AUDIO_BITRATE:-192k}") ;;
      esac

      ffmpeg -y -hide_banner -loglevel warning "\${FF_INPUTS[@]}" \\
        -filter_complex "\${FILTER_COMPLEX}" -map "[outa]" \\
        "\${CODEC_ARGS[@]}" "\${OUT_FILE}"
    fi
    echo "Created merged audio: \${OUT_FILE}"
    ;;

  compress_size)
    SRC="$(first_media_file)"
    BASE="$(basename "\${SRC%.*}")"
    TARGET_MB="\${EXTRA_PARAM:-\${DEFAULT_TARGET_MB}}"
    DURATION="$(ffprobe -v error -show_entries format=duration -of csv=p=0 "\${SRC}")"
    AUDIO_KBPS=128
    TOTAL_KBPS="$(awk -v mb="\${TARGET_MB}" -v d="\${DURATION}" 'BEGIN { printf "%d", (mb * 8192) / d }')"
    VIDEO_KBPS=$(( TOTAL_KBPS - AUDIO_KBPS ))
    [ "\${VIDEO_KBPS}" -lt 120 ] && VIDEO_KBPS=120
    echo "2-pass compressing \${SRC} -> target \${TARGET_MB}MB (video=\${VIDEO_KBPS}k, audio=\${AUDIO_KBPS}k)"
    ffmpeg -y -hide_banner -loglevel warning -i "\${SRC}" -c:v libx264 -b:v "\${VIDEO_KBPS}k" -pass 1 -an -f null /dev/null
    ffmpeg -y -hide_banner -loglevel warning -i "\${SRC}" -c:v libx264 -b:v "\${VIDEO_KBPS}k" -pass 2 -pix_fmt yuv420p \\
      -c:a aac -b:a "\${AUDIO_KBPS}k" -movflags +faststart "\${OUTPUT_DIR}/\${BASE}.mp4"
    rm -f ffmpeg2pass-*.log ffmpeg2pass-*.log.mbtree
    ;;

  normalize_audio)
    LUFS="\${EXTRA_PARAM:-\${DEFAULT_LUFS}}"
    while IFS= read -r -d '' SRC; do
      echo "Normalizing loudness (\${LUFS} LUFS): \${SRC}"
      run_audio_filter "\${SRC}" "loudnorm=I=\${LUFS}:TP=-1.5:LRA=11"
    done < <(list_media_files)
    ;;

  boost_volume)
    RAW="\${EXTRA_PARAM:-200%}"
    RAW_LC="$(printf '%s' "\${RAW}" | tr '[:upper:]' '[:lower:]' | tr -d ' ')"
    if [ "\${RAW_LC}" = "auto" ] || [ "\${RAW_LC}" = "auto_loudnorm" ]; then
      FILTER="loudnorm=I=-14:TP=-1.5:LRA=11"
      LABEL="auto loudnorm (-14 LUFS)"
    elif [[ "\${RAW_LC}" =~ ^[0-9]+([.][0-9]+)?%$ ]]; then
      PCT="\${RAW_LC%\\%}"
      MULT="$(awk -v p="\${PCT}" 'BEGIN { printf "%.3f", p / 100 }')"
      if [ "$(awk -v m="\${MULT}" 'BEGIN { print (m > 0) ? 1 : 0 }')" != "1" ]; then
        echo "Volume percentage must be greater than 0% (got '\${RAW}')." >&2
        exit 1
      fi
      FILTER="volume=\${MULT},alimiter=limit=0.95"
      LABEL="\${PCT}% (\${MULT}x) + limiter"
    elif [[ "\${RAW_LC}" =~ ^[0-9]+([.][0-9]+)?$ ]]; then
      PCT="\${RAW_LC}"
      MULT="$(awk -v p="\${PCT}" 'BEGIN { printf "%.3f", p / 100 }')"
      if [ "$(awk -v m="\${MULT}" 'BEGIN { print (m > 0) ? 1 : 0 }')" != "1" ]; then
        echo "Volume percentage must be greater than 0% (got '\${RAW}')." >&2
        exit 1
      fi
      FILTER="volume=\${MULT},alimiter=limit=0.95"
      LABEL="\${PCT}% (\${MULT}x) + limiter"
    elif [[ "\${RAW_LC}" =~ ^[0-9]+([.][0-9]+)?x$ ]]; then
      MULT="\${RAW_LC%x}"
      FILTER="volume=\${MULT},alimiter=limit=0.95"
      LABEL="\${MULT}x + limiter"
    elif [[ "\${RAW_LC}" =~ ^[-+]?[0-9]+([.][0-9]+)?db$ ]]; then
      GAIN="\${RAW_LC%db}dB"
      FILTER="volume=\${GAIN},alimiter=limit=0.95"
      LABEL="\${GAIN} + limiter"
    else
      echo "Invalid volume boost value '\${RAW}'. Use a percentage like 150%, 200%, 300%, or auto." >&2
      exit 1
    fi
    while IFS= read -r -d '' SRC; do
      echo "Boosting volume (\${LABEL}): \${SRC}"
      run_audio_filter "\${SRC}" "\${FILTER}"
    done < <(list_media_files)
    ;;

  enhance_voice)
    while IFS= read -r -d '' SRC; do
      echo "Enhancing voice recording: \${SRC}"
      run_audio_filter "\${SRC}" "highpass=f=80,afftdn=nf=-25,acompressor=threshold=-20dB:ratio=3:attack=5:release=80,loudnorm=I=-16:TP=-1.5:LRA=11"
    done < <(list_media_files)
    ;;

  reduce_noise)
    MODE="$(printf '%s' "\${EXTRA_PARAM:-medium}" | tr '[:upper:]' '[:lower:]' | tr -d ' ')"
    case "\${MODE}" in
      light)  NF="-18" ;;
      medium|"") NF="-25" ;;
      strong) NF="-35" ;;
      *)
        if [[ "\${MODE}" =~ ^-?[0-9]+([.][0-9]+)?$ ]]; then
          NF="\${MODE}"
        else
          echo "Unsupported noise reduction value '\${MODE}'. Use light, medium, strong, or a dB number like -30." >&2
          exit 1
        fi
        ;;
    esac
    while IFS= read -r -d '' SRC; do
      echo "Reducing background noise (nf=\${NF}): \${SRC}"
      run_audio_filter "\${SRC}" "highpass=f=80,lowpass=f=12000,afftdn=nf=\${NF}"
    done < <(list_media_files)
    ;;

  audio_fade)
    FADE_SEC="\${EXTRA_PARAM:-2}"
    while IFS= read -r -d '' SRC; do
      DUR="$(ffprobe -v error -show_entries format=duration -of csv=p=0 "\${SRC}")"
      OUT_START="$(awk -v d="\${DUR}" -v f="\${FADE_SEC}" 'BEGIN { s = d - f; if (s < 0) s = 0; printf "%.3f", s }')"
      echo "Applying \${FADE_SEC}s fade-in/out: \${SRC}"
      run_audio_filter "\${SRC}" "afade=t=in:st=0:d=\${FADE_SEC},afade=t=out:st=\${OUT_START}:d=\${FADE_SEC}"
    done < <(list_media_files)
    ;;

  split_audio)
    MINS="\${EXTRA_PARAM:-10}"
    SEG_SEC="$(awk -v m="\${MINS}" 'BEGIN { s = (m + 0) * 60; if (s < 10) s = 60; printf "%d", s }')"
    while IFS= read -r -d '' SRC; do
      BASE="$(basename "\${SRC%.*}")"
      EXT="\${SRC##*.}"
      PART_DIR="\${OUTPUT_DIR}/\${BASE}"
      mkdir -p "\${PART_DIR}"
      echo "Splitting \${SRC} into \${SEG_SEC}s (\${MINS} min) parts..."
      ffmpeg -y -hide_banner -loglevel warning -i "\${SRC}" \\
        -f segment -segment_time "\${SEG_SEC}" -segment_start_number 1 -c copy \\
        "\${PART_DIR}/\${BASE}_part%02d.\${EXT}"
    done < <(list_media_files)
    ;;

  remove_silence)
    THRESH="\${EXTRA_PARAM:--35dB}"
    while IFS= read -r -d '' SRC; do
      echo "Removing silence (\${THRESH}): \${SRC}"
      run_audio_filter "\${SRC}" "silenceremove=start_periods=1:start_silence=0.3:start_threshold=\${THRESH}:stop_periods=-1:stop_silence=0.5:stop_threshold=\${THRESH}"
    done < <(list_media_files)
    ;;

  add_watermark)
    SRC="$(first_media_file)"
    BASE="$(basename "\${SRC%.*}")"
    PARAM="\${EXTRA_PARAM:-Watermarked}"
    if [ -f "\${PARAM}" ]; then
      ffmpeg -y -hide_banner -loglevel warning -i "\${SRC}" -i "\${PARAM}" \\
        -filter_complex "[1:v]format=rgba,colorchannelmixer=aa=0.75[wm];[0:v][wm]overlay=W-w-20:H-h-20" \\
        -c:a copy "\${OUTPUT_DIR}/\${BASE}.mp4"
    else
      ESCAPED="\${PARAM//:/\\:}"
      ffmpeg -y -hide_banner -loglevel warning -i "\${SRC}" \\
        -vf "drawtext=text='\${ESCAPED}':x=w-tw-24:y=h-th-24:fontsize=28:fontcolor=white@0.85:box=1:boxcolor=black@0.45:boxborderw=8" \\
        -c:a copy "\${OUTPUT_DIR}/\${BASE}.mp4"
    fi
    ;;

  burn_subtitles)
    SRC="$(first_media_file)"
    BASE="$(basename "\${SRC%.*}")"
    SUB="\${EXTRA_PARAM:-}"
    if [ -z "\${SUB}" ]; then
      SUB="$(find "\${INPUT_PATH}" -type f \\( -iname "*.srt" -o -iname "*.ass" -o -iname "*.vtt" \\) | head -n 1 || true)"
    fi
    if [ -z "\${SUB}" ] || [ ! -f "\${SUB}" ]; then
      echo "No subtitle file found. Pass path via extra_param or place .srt/.ass in input/." >&2
      exit 1
    fi
    ffmpeg -y -hide_banner -loglevel warning -i "\${SRC}" \\
      -vf "subtitles='\${SUB}'" -c:a copy "\${OUTPUT_DIR}/\${BASE}.mp4"
    ;;

  change_speed)
    SRC="$(first_media_file)"
    BASE="$(basename "\${SRC%.*}")"
    SPEED="\${EXTRA_PARAM:-\${DEFAULT_SPEED}}"
    PTS="$(awk -v s="\${SPEED}" 'BEGIN { printf "%.6f", 1 / s }')"
    ATEMPO="$(build_atempo_chain "\${SPEED}")"
    ffmpeg -y -hide_banner -loglevel warning -i "\${SRC}" \\
      -filter_complex "[0:v]setpts=\${PTS}*PTS[v];[0:a]\${ATEMPO}[a]" \\
      -map "[v]" -map "[a]" -c:v libx264 -preset fast -crf 22 -pix_fmt yuv420p \\
      "\${OUTPUT_DIR}/\${BASE}.mp4"
    ;;

  rotate_flip_crop)
    SRC="$(first_media_file)"
    BASE="$(basename "\${SRC%.*}")"
    MODE="\${EXTRA_PARAM:-rotate90}"
    case "\${MODE}" in
      rotate90)  VF="transpose=1" ;;
      rotate180) VF="transpose=2,transpose=2" ;;
      rotate270) VF="transpose=2" ;;
      hflip)     VF="hflip" ;;
      vflip)     VF="vflip" ;;
      crop16x9)  VF="crop=ih*16/9:ih" ;;
      crop9x16)  VF="crop=ih*9/16:ih" ;;
      crop1x1)   VF="crop=min(iw\\,ih):min(iw\\,ih)" ;;
      *) echo "Unsupported rotate_flip_crop mode: \${MODE}" >&2; exit 1 ;;
    esac
    ffmpeg -y -hide_banner -loglevel warning -i "\${SRC}" -vf "\${VF}" \\
      -c:v libx264 -preset fast -crf 22 -pix_fmt yuv420p -c:a copy \\
      "\${OUTPUT_DIR}/\${BASE}.mp4"
    ;;

  mute_or_replace_audio)
    SRC="$(first_media_file)"
    BASE="$(basename "\${SRC%.*}")"
    if [ -n "\${EXTRA_PARAM}" ] && [ -f "\${EXTRA_PARAM}" ]; then
      ffmpeg -y -hide_banner -loglevel warning -i "\${SRC}" -i "\${EXTRA_PARAM}" \\
        -map 0:v:0 -map 1:a:0 -c:v copy -c:a aac -b:a 192k -shortest \\
        "\${OUTPUT_DIR}/\${BASE}.mp4"
    else
      ffmpeg -y -hide_banner -loglevel warning -i "\${SRC}" \\
        -c:v copy -an "\${OUTPUT_DIR}/\${BASE}.mp4"
    fi
    ;;

  strip_metadata)
    SRC="$(first_media_file)"
    BASE="$(basename "\${SRC%.*}")"
    EXT="\${SRC##*.}"
    ffmpeg -y -hide_banner -loglevel warning -i "\${SRC}" \\
      -map_metadata -1 -c copy "\${OUTPUT_DIR}/\${BASE}.\${EXT}"
    ;;

  generate_waveform)
    SRC="$(first_media_file)"
    BASE="$(basename "\${SRC%.*}")"
    ffmpeg -y -hide_banner -loglevel warning -i "\${SRC}" \\
      -filter_complex "showwavespic=s=1600x400:colors=#2563eb" -frames:v 1 \\
      "\${OUTPUT_DIR}/\${BASE}_waveform.png"
    ;;

  generate_spectrogram)
    SRC="$(first_media_file)"
    BASE="$(basename "\${SRC%.*}")"
    ffmpeg -y -hide_banner -loglevel warning -i "\${SRC}" \\
      -lavfi "showspectrumpic=s=1600x600:mode=combined:color=intensity" \\
      "\${OUTPUT_DIR}/\${BASE}_spectrogram.png"
    ;;

  *)
    echo "Unknown operation: \${OPERATION}" >&2
    exit 1
    ;;
esac
`;
}

function generateCompressPdfScript(): string {
  return `#!/usr/bin/env bash
set -euo pipefail

INPUT_PATH="\${1:-input}"
OUTPUT_DIR="\${2:-output}"
RAW_PRESET="\${EXTRA_PARAM:-strong}"
PRESET="$(printf '%s' "\${RAW_PRESET}" | tr '[:upper:]' '[:lower:]' | tr -d ' ')"

mkdir -p "\${OUTPUT_DIR}"

if ! command -v gs >/dev/null 2>&1; then
  echo "Ghostscript not found — installing..."
  export DEBIAN_FRONTEND=noninteractive
  export NEEDRESTART_MODE=l
  APT_OPTS=(-o Acquire::Retries=3 -o Acquire::http::Timeout=20 -o Acquire::https::Timeout=20 -o Dpkg::Use-Pty=0 -o Dpkg::Options::="--force-confdef" -o Dpkg::Options::="--force-confold")
  for attempt in 1 2 3; do
    if timeout 120 sudo -E apt-get "\${APT_OPTS[@]}" update && \\
       timeout 180 sudo -E apt-get "\${APT_OPTS[@]}" install -y --no-install-recommends ghostscript; then
      break
    fi
    if [ "\${attempt}" -eq 3 ]; then
      echo "Failed to install Ghostscript after 3 attempts." >&2
      exit 1
    fi
    sudo dpkg --configure -a || true
    sleep 8
  done
fi

GS_ARGS=()
case "\${PRESET}" in
  extreme|screen|max|72)
    LABEL="extreme (72 DPI /screen)"
    GS_ARGS=(
      -dPDFSETTINGS=/screen
      -dColorImageDownsampleType=/Bicubic
      -dColorImageResolution=72
      -dGrayImageDownsampleType=/Bicubic
      -dGrayImageResolution=72
      -dMonoImageDownsampleType=/Subsample
      -dMonoImageResolution=120
      -dDetectDuplicateImages=true
      -dCompressFonts=true
      -dSubsetFonts=true
    )
    ;;
  strong|100|"")
    LABEL="strong (100 DPI)"
    GS_ARGS=(
      -dPDFSETTINGS=/ebook
      -dColorImageDownsampleType=/Bicubic
      -dColorImageResolution=100
      -dGrayImageDownsampleType=/Bicubic
      -dGrayImageResolution=100
      -dMonoImageDownsampleType=/Subsample
      -dMonoImageResolution=150
      -dDetectDuplicateImages=true
      -dCompressFonts=true
      -dSubsetFonts=true
    )
    ;;
  balanced|ebook|150)
    LABEL="balanced (150 DPI /ebook)"
    GS_ARGS=(
      -dPDFSETTINGS=/ebook
      -dDetectDuplicateImages=true
      -dCompressFonts=true
      -dSubsetFonts=true
    )
    ;;
  high|printer|300)
    LABEL="high (300 DPI /printer)"
    GS_ARGS=(
      -dPDFSETTINGS=/printer
      -dDetectDuplicateImages=true
      -dCompressFonts=true
      -dSubsetFonts=true
    )
    ;;
  grayscale|gray|bw)
    LABEL="grayscale (100 DPI B&W)"
    GS_ARGS=(
      -dPDFSETTINGS=/ebook
      -sColorConversionStrategy=Gray
      -dProcessColorModel=/DeviceGray
      -dColorImageDownsampleType=/Bicubic
      -dColorImageResolution=100
      -dGrayImageDownsampleType=/Bicubic
      -dGrayImageResolution=100
      -dMonoImageDownsampleType=/Subsample
      -dMonoImageResolution=150
      -dDetectDuplicateImages=true
      -dCompressFonts=true
      -dSubsetFonts=true
    )
    ;;
  *)
    echo "Unrecognized PDF preset '\${RAW_PRESET}' — falling back to 'strong' (100 DPI). Valid: extreme, strong, balanced, grayscale, high."
    LABEL="strong (100 DPI)"
    GS_ARGS=(
      -dPDFSETTINGS=/ebook
      -dColorImageDownsampleType=/Bicubic
      -dColorImageResolution=100
      -dGrayImageDownsampleType=/Bicubic
      -dGrayImageResolution=100
      -dMonoImageDownsampleType=/Subsample
      -dMonoImageResolution=150
      -dDetectDuplicateImages=true
      -dCompressFonts=true
      -dSubsetFonts=true
    )
    ;;
esac

list_pdfs() {
  if [ -f "\${INPUT_PATH}" ]; then
    printf '%s\\0' "\${INPUT_PATH}"
  else
    find "\${INPUT_PATH}" -maxdepth 3 -type f -iname "*.pdf" -print0 | sort -z
  fi
}

COUNT=0
while IFS= read -r -d '' SRC; do
  COUNT=$((COUNT + 1))
  BASE="$(basename "\${SRC%.*}")"
  OUT="\${OUTPUT_DIR}/\${BASE}.pdf"
  TMP="$(mktemp --suffix=.pdf)"
  BEFORE="$(stat -c%s "\${SRC}")"

  echo "Compressing PDF [\${LABEL}]: \${SRC}"
  gs -sDEVICE=pdfwrite -dCompatibilityLevel=1.4 -dNOPAUSE -dQUIET -dBATCH -dSAFER \\
    "\${GS_ARGS[@]}" -sOutputFile="\${TMP}" "\${SRC}"

  AFTER="$(stat -c%s "\${TMP}")"
  if [ "\${AFTER}" -lt "\${BEFORE}" ] && [ "\${AFTER}" -gt 0 ]; then
    mv "\${TMP}" "\${OUT}"
    echo "  Saved \${OUT}: $(awk -v b="\${BEFORE}" -v a="\${AFTER}" 'BEGIN { printf "%.2fMB -> %.2fMB (%.1f%% smaller)", b/1048576, a/1048576, (1 - a/b) * 100 }')"
  else
    rm -f "\${TMP}"
    cp "\${SRC}" "\${OUT}"
    echo "  Already optimal — kept original (\${OUT}, $(awk -v b="\${BEFORE}" 'BEGIN { printf "%.2fMB", b/1048576 }'))"
  fi
done < <(list_pdfs)

if [ "\${COUNT}" -eq 0 ]; then
  echo "No PDF files found in '\${INPUT_PATH}'." >&2
  exit 1
fi
`;
}

function generateInspectScript(): string {
  return `#!/usr/bin/env bash
set -euo pipefail

INPUT_PATH="\${1:-input}"
OUTPUT_DIR="\${2:-output}"
mkdir -p "\${OUTPUT_DIR}"

probe_one() {
  local f="\$1"
  local base
  base="$(basename "\${f%.*}")"
  local json_out="\${OUTPUT_DIR}/\${base}_metadata.json"

  ffprobe -v quiet -print_format json -show_format -show_streams "\${f}" > "\${json_out}"

  if [ -n "\${GITHUB_STEP_SUMMARY:-}" ]; then
    local fmt dur size vres vcodec acodec
    fmt="$(jq -r '.format.format_name // "n/a"' "\${json_out}")"
    dur="$(jq -r '.format.duration // "0"' "\${json_out}")"
    size="$(jq -r '.format.size // "0"' "\${json_out}")"
    vcodec="$(jq -r '(.streams[] | select(.codec_type=="video") | .codec_name) // "none"' "\${json_out}" | head -n1)"
    vres="$(jq -r '(.streams[] | select(.codec_type=="video") | "\\(.width)x\\(.height)") // "none"' "\${json_out}" | head -n1)"
    acodec="$(jq -r '(.streams[] | select(.codec_type=="audio") | .codec_name) // "none"' "\${json_out}" | head -n1)"
    {
      echo "### Probe: \\\`\${f}\\\`"
      echo "| Format | Duration (s) | Bytes | Video | Resolution | Audio |"
      echo "| --- | ---: | ---: | --- | --- | --- |"
      echo "| \${fmt} | \${dur} | \${size} | \${vcodec} | \${vres} | \${acodec} |"
      echo ""
    } >> "\${GITHUB_STEP_SUMMARY}"
  fi
  echo "Wrote metadata report: \${json_out}"
}

if [ -f "\${INPUT_PATH}" ]; then
  probe_one "\${INPUT_PATH}"
else
  while IFS= read -r file; do
    probe_one "\${file}"
  done < <(find "\${INPUT_PATH}" -type f \\
    \\( -iname "*.mp4" -o -iname "*.mov" -o -iname "*.mkv" -o -iname "*.webm" \\
       -o -iname "*.avi" -o -iname "*.mp3" -o -iname "*.wav" -o -iname "*.flac" \\
       -o -iname "*.m4a" -o -iname "*.ogg" -o -iname "*.opus" \\) | sort)
fi
`;
}

function generateFetchInputScript(enableYtDlp: boolean): string {
  return `#!/usr/bin/env bash
set -euo pipefail

URL="\${1:-}"
DEST_DIR="\${2:-input}"
mkdir -p "\${DEST_DIR}"

if [ -z "\${URL}" ]; then
  exit 0
fi

if [[ "\${URL}" != http://* && "\${URL}" != https://* ]]; then
  echo "Only http:// and https:// URLs are supported." >&2
  exit 1
fi

${
  enableYtDlp
    ? `if command -v yt-dlp >/dev/null 2>&1; then
  echo "Downloading with yt-dlp: \${URL}"
  if yt-dlp --no-playlist -o "\${DEST_DIR}/%(title).80s.%(ext)s" "\${URL}"; then
    exit 0
  fi
  echo "yt-dlp failed, falling back to curl..."
fi
`
    : ''
}
FILENAME="$(basename "\${URL%%\?*}")"
if [ -z "\${FILENAME}" ] || [ "\${FILENAME}" = "/" ]; then
  FILENAME="remote_media_$(date +%s).mp4"
fi

echo "Downloading via curl: \${URL} -> \${DEST_DIR}/\${FILENAME}"
curl -fSL --retry 3 -o "\${DEST_DIR}/\${FILENAME}" "\${URL}"
`;
}

function generateReadme(config: WorkflowConfig): string {
  const ops = getEnabledOperations(config);
  return `# ${config.repoName}

Ready-to-push GitHub Actions media processing repository generated with **MediaFlow**.

## Included Workflows

- **\`.github/workflows/${config.workflowFileName}\`** — Unified menu-driven workflow (\`Actions -> ${config.workflowName} -> Run workflow\`).
${config.triggers.onPushToInput ? `- **\`.github/workflows/auto-process.yml\`** — Automatically inspects and converts files pushed into \`${config.inputDir}/\`.` : ''}
${config.triggers.parallelMatrixWorkflow ? `- **\`.github/workflows/batch-matrix.yml\`** — Parallel matrix fan-out to process many files simultaneously.` : ''}
${config.triggers.cleanupReleasesWorkflow ? `- **\`.github/workflows/cleanup-releases.yml\`** — Deletes all uploaded asset files (and optionally releases/tags) from GitHub Releases with dry-run preview.` : ''}
${config.triggers.cleanupInboxWorkflow ? `- **\`.github/workflows/cleanup-inbox.yml\`** — Clears files from \`${config.inputDir}/\`, \`${config.outputDir}/\`, or both (keeping \`.gitkeep\`) with pattern, age, and dry-run options.` : ''}
${config.triggers.youtubeToMp3Workflow ? `- **\`.github/workflows/youtube-to-mp3.yml\`** — Downloads YouTube audio to MP3 with selectable bitrate, optional splitting (by duration, equal parts, or chapters), and zip publishing to Releases.` : ''}

## Available Menu Operations (${ops.length})

${ops.map((o) => `- \`${o}\``).join('\n')}

## Frame Extraction Modes

Run \`extract_frames\` and choose any \`frame_mode\`:

| Mode | \`frame_value\` example | Behavior |
| --- | --- | --- |
| \`all\` | *(empty)* | Extracts every frame from the video (or trimmed range) |
| \`interval\` | \`5\` or \`0.5\` | Extracts 1 frame every *N* seconds |
| \`count\` | \`24\` | Extracts *N* evenly spaced frames across the video |
| \`timestamps\` | \`00:00:03, 00:00:15, 00:01:02\` | Extracts exact frames at each timestamp |
| \`scene\` | \`0.35\` | Extracts frames on scene changes (0.05 = sensitive, 0.9 = hard cuts) |
| \`keyframes\` | *(empty)* | Fast extraction of I-frames only |
| \`contact_sheet\` | \`4x3\` | Generates a tiled thumbnail preview grid |

## Supported Formats

- **Video:** ${config.conversion.enabledVideoFormats.join(', ')}
- **Audio:** ${config.conversion.enabledAudioFormats.join(', ')}

## Quick Start

1. Create a new GitHub repository named \`${config.repoName}\`.
2. Push these files:
   \`\`\`bash
   git init
   git add .
   git commit -m "feat: add media processing workflows"
   git branch -M ${config.defaultBranch}
   git remote add origin https://github.com/<your-username>/${config.repoName}.git
   git push -u origin ${config.defaultBranch}
   \`\`\`
3. Drop media files into \`${config.inputDir}/\` (or pass a URL via \`source_url\` if enabled).
4. Open the **Actions** tab, select **${config.workflowName}**, click **Run workflow**, and pick your operation from the menu.

## Tip for Large Media Files

For videos larger than 100 MB, either enable **Git LFS** (\`git lfs track "*.mp4"\`), store source clips in **GitHub Releases**, or supply a direct URL via the \`source_url\` input.
`;
}

function generateGitignore(config: WorkflowConfig): string {
  const outputDir = config.outputDir.replace(/\/+$/, '') || 'output';
  return `# Temporary & OS files
.DS_Store
Thumbs.db
*.tmp
*.log
ffmpeg2pass-*.log
ffmpeg2pass-*.log.mbtree

# Optional local test outputs (comment out if committing outputs)
# ${outputDir}/*
!${outputDir}/.gitkeep
`;
}

export function generateRepositoryFiles(config: WorkflowConfig): GeneratedFile[] {
  const workflowFile = safeSlug(config.workflowFileName, 'media-pipeline.yml');
  const ensuredYaml = workflowFile.endsWith('.yml') || workflowFile.endsWith('.yaml')
    ? workflowFile
    : `${workflowFile}.yml`;

  const inputDir = config.inputDir.replace(/\/+$/, '') || 'input';
  const outputDir = config.outputDir.replace(/\/+$/, '') || 'output';

  const files: GeneratedFile[] = [
    {
      path: `.github/workflows/${ensuredYaml}`,
      language: 'yaml',
      content: generateMainWorkflowYaml({ ...config, workflowFileName: ensuredYaml }),
      description: 'Unified interactive menu workflow for all enabled media operations.',
    },
  ];

  if (config.triggers.onPushToInput) {
    files.push({
      path: '.github/workflows/auto-process.yml',
      language: 'yaml',
      content: generateAutoProcessYaml(config),
      description: `Automatically inspects and converts new media pushed to ${inputDir}/.`,
    });
  }

  if (config.triggers.parallelMatrixWorkflow) {
    files.push({
      path: '.github/workflows/batch-matrix.yml',
      language: 'yaml',
      content: generateBatchMatrixYaml(config),
      description: 'Parallel matrix runner that fans out across multiple media files at once.',
    });
  }

  if (config.triggers.cleanupReleasesWorkflow) {
    files.push({
      path: '.github/workflows/cleanup-releases.yml',
      language: 'yaml',
      content: generateCleanupReleasesYaml(config),
      description: 'Deletes all asset files (and optionally releases/tags) from GitHub Releases with dry-run safety.',
    });
  }

  if (config.triggers.cleanupInboxWorkflow) {
    files.push({
      path: '.github/workflows/cleanup-inbox.yml',
      language: 'yaml',
      content: generateCleanupInboxYaml(config),
      description: `Clears files from ${inputDir}/, ${outputDir}/, or both while preserving .gitkeep.`,
    });
  }

  if (config.triggers.youtubeToMp3Workflow) {
    files.push({
      path: '.github/workflows/youtube-to-mp3.yml',
      language: 'yaml',
      content: generateYoutubeToMp3Yaml(config),
      description: 'Converts YouTube URLs to MP3 with bitrate selector, audio splitting (duration, parts, chapters), and Release publishing.',
    });
  }

  files.push(
    {
      path: 'scripts/convert_media.sh',
      language: 'bash',
      content: generateConvertMediaScript(),
      executable: true,
      description: 'Versatile FFmpeg video, GIF, WebP, and audio converter script.',
    },
    {
      path: 'scripts/extract_frames.sh',
      language: 'bash',
      content: generateExtractFramesScript(),
      executable: true,
      description: 'All-mode frame extractor with JSON manifest output.',
    },
    {
      path: 'scripts/extra_ops.sh',
      language: 'bash',
      content: generateExtraOpsScript(),
      executable: true,
      description: 'Trim, concat, 2-pass compress, loudnorm, silence trim, watermark, subtitles, speed, crop, and waveforms.',
    },
    {
      path: 'scripts/inspect_media.sh',
      language: 'bash',
      content: generateInspectScript(),
      executable: true,
      description: 'Writes ffprobe JSON metadata and GitHub Step Summary Markdown tables.',
    },
    {
      path: 'scripts/compress_pdf.sh',
      language: 'bash',
      content: generateCompressPdfScript(),
      executable: true,
      description: 'Compresses PDF files via Ghostscript with extreme, strong, balanced, high, and grayscale presets while keeping original filenames.',
    }
  );

  if (config.triggers.youtubeToMp3Workflow) {
    files.push({
      path: 'scripts/youtube_to_mp3.sh',
      language: 'bash',
      content: generateYoutubeToMp3Script(),
      executable: true,
      description: 'Downloads YouTube audio via yt-dlp, converts to MP3 at chosen bitrate, splits cleanly, and packages zip if split.',
    });
  }

  if (config.extras.remoteUrlFetch) {
    files.push({
      path: 'scripts/fetch_input.sh',
      language: 'bash',
      content: generateFetchInputScript(config.extras.ytDlpSupport),
      executable: true,
      description: 'Downloads remote media files via curl or optional yt-dlp.',
    });
  }

  files.push(
    {
      path: 'media.config.json',
      language: 'json',
      content: JSON.stringify(config, null, 2) + '\n',
      description: 'Saved MediaFlow configuration snapshot for re-importing later.',
    },
    {
      path: '.gitignore',
      language: 'text',
      content: generateGitignore(config),
      description: 'Ignores OS clutter and FFmpeg 2-pass logs.',
    },
    {
      path: `${inputDir}/.gitkeep`,
      language: 'text',
      content: '',
      description: 'Placeholder directory where you commit input media files.',
    },
    {
      path: `${outputDir}/.gitkeep`,
      language: 'text',
      content: '',
      description: 'Placeholder directory for generated outputs.',
    },
    {
      path: 'README.md',
      language: 'markdown',
      content: generateReadme({ ...config, workflowFileName: ensuredYaml }),
      description: 'Ready-to-read repository documentation tailored to your configuration.',
    }
  );

  return files;
}
