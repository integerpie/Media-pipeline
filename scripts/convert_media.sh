#!/usr/bin/env bash
set -euo pipefail

OPERATION="${1:-convert_video}"
INPUT_PATH="${2:-input}"
OUTPUT_DIR="${3:-output}"

VIDEO_FORMAT="${VIDEO_FORMAT:-mp4}"
VIDEO_CODEC="${VIDEO_CODEC:-libx264}"
AUDIO_FORMAT="${AUDIO_FORMAT:-mp3}"
AUDIO_CODEC="${AUDIO_CODEC:-aac}"
ENCODING_PRESET="${ENCODING_PRESET:-medium}"
QUALITY_CRF="${QUALITY_CRF:-22}"
RESOLUTION="${RESOLUTION:-original}"
FPS="${FPS:-original}"
AUDIO_BITRATE="${AUDIO_BITRATE:-192k}"
AUDIO_SAMPLE_RATE="${AUDIO_SAMPLE_RATE:-keep}"
AUDIO_CHANNELS="${AUDIO_CHANNELS:-keep}"
WEB_FASTSTART="${WEB_FASTSTART:-true}"
GIF_PALETTE="${GIF_PALETTE:-true}"
GIF_FPS="${GIF_FPS:-12}"
GIF_WIDTH="${GIF_WIDTH:-640}"
STRIP_METADATA="${STRIP_METADATA:-false}"
START_TIME="${START_TIME:-}"
END_TIME="${END_TIME:-}"

mkdir -p "${OUTPUT_DIR}"

collect_files() {
  local target="$1"
  local kind="$2"
  if [ -f "${target}" ]; then
    printf '%s\n' "${target}"
    return
  fi
  if [ ! -d "${target}" ]; then
    echo "Input path not found: ${target}" >&2
    exit 1
  fi
  if [ "${kind}" = "audio" ]; then
    find "${target}" -type f \
      \( -iname "*.mp3" -o -iname "*.wav" -o -iname "*.flac" -o -iname "*.m4a" \
         -o -iname "*.ogg" -o -iname "*.opus" -o -iname "*.aac" -o -iname "*.wma" \) | sort
  elif [ "${kind}" = "extract_audio" ]; then
    find "${target}" -type f \
      \( -iname "*.mp4" -o -iname "*.mov" -o -iname "*.mkv" -o -iname "*.webm" \
         -o -iname "*.avi" -o -iname "*.m4v" -o -iname "*.flv" -o -iname "*.ts" \) | sort
  else
    find "${target}" -type f \
      \( -iname "*.mp4" -o -iname "*.mov" -o -iname "*.mkv" -o -iname "*.webm" \
         -o -iname "*.avi" -o -iname "*.m4v" -o -iname "*.flv" -o -iname "*.ts" -o -iname "*.gif" \) | sort
  fi
}

build_trim_args() {
  TRIM_ARGS=()
  if [ -n "${START_TIME}" ]; then
    TRIM_ARGS+=(-ss "${START_TIME}")
  fi
  if [ -n "${END_TIME}" ]; then
    TRIM_ARGS+=(-to "${END_TIME}")
  fi
}

build_video_filters() {
  VF_PARTS=()
  if [ "${RESOLUTION}" != "original" ] && [[ "${RESOLUTION}" == *x* ]]; then
    local w="${RESOLUTION%x*}"
    local h="${RESOLUTION#*x}"
    if [ "${RESOLUTION}" = "1080x1920" ] || [ "${RESOLUTION}" = "1080x1080" ]; then
      VF_PARTS+=("scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}")
    else
      VF_PARTS+=("scale=${w}:${h}:force_original_aspect_ratio=decrease")
    fi
  fi
  if [ "${FPS}" != "original" ]; then
    VF_PARTS+=("fps=${FPS}")
  fi
}

convert_audio_file() {
  local src="$1"
  local base
  base="$(basename "${src%.*}")"
  local ext="${AUDIO_FORMAT}"
  local codec="aac"

  case "${AUDIO_FORMAT}" in
    mp3)  codec="libmp3lame"; ext="mp3" ;;
    m4a)  codec="aac";        ext="m4a" ;;
    flac) codec="flac";       ext="flac" ;;
    wav)  codec="pcm_s16le";  ext="wav" ;;
    ogg)  codec="libvorbis";  ext="ogg" ;;
    opus) codec="libopus";    ext="opus" ;;
    alac) codec="alac";       ext="m4a" ;;
  esac

  local dst="${OUTPUT_DIR}/${base}.${ext}"
  local cmd=(ffmpeg -y -hide_banner -loglevel warning)
  build_trim_args
  cmd+=("${TRIM_ARGS[@]}" -i "${src}" -vn -c:a "${codec}")

  if [[ "${AUDIO_FORMAT}" != "flac" && "${AUDIO_FORMAT}" != "wav" && "${AUDIO_FORMAT}" != "alac" ]]; then
    cmd+=(-b:a "${AUDIO_BITRATE}")
  fi
  if [ "${AUDIO_SAMPLE_RATE}" != "keep" ]; then
    cmd+=(-ar "${AUDIO_SAMPLE_RATE}")
  fi
  if [ "${AUDIO_CHANNELS}" != "keep" ]; then
    cmd+=(-ac "${AUDIO_CHANNELS}")
  fi
  if [ "${STRIP_METADATA}" = "true" ]; then
    cmd+=(-map_metadata -1)
  fi
  cmd+=("${dst}")

  echo "Audio: ${src} -> ${dst}"
  "${cmd[@]}"
}

convert_video_file() {
  local src="$1"
  local base
  base="$(basename "${src%.*}")"
  local ext="${VIDEO_FORMAT}"
  [ "${VIDEO_FORMAT}" = "webp_anim" ] && ext="webp"
  local dst="${OUTPUT_DIR}/${base}.${ext}"

  build_trim_args
  local cmd=(ffmpeg -y -hide_banner -loglevel warning "${TRIM_ARGS[@]}" -i "${src}")

  if [ "${VIDEO_FORMAT}" = "gif" ]; then
    local gvf="fps=${GIF_FPS},scale=${GIF_WIDTH}:-1:flags=lanczos"
    if [ "${GIF_PALETTE}" = "true" ]; then
      gvf="${gvf},split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=5"
    fi
    cmd+=(-vf "${gvf}" -loop 0 "${dst}")
    echo "GIF: ${src} -> ${dst}"
    "${cmd[@]}"
    return
  fi

  if [ "${VIDEO_FORMAT}" = "webp_anim" ]; then
    cmd+=(-vf "fps=${GIF_FPS},scale=${GIF_WIDTH}:-1:flags=lanczos" -c:v libwebp -lossless 0 -q:v 75 -loop 0 -an "${dst}")
    echo "Animated WebP: ${src} -> ${dst}"
    "${cmd[@]}"
    return
  fi

  build_video_filters
  if [ "${#VF_PARTS[@]}" -gt 0 ] && [ "${VIDEO_CODEC}" != "copy" ]; then
    local vf_joined
    vf_joined="$(IFS=,; echo "${VF_PARTS[*]}")"
    cmd+=(-vf "${vf_joined}")
  fi

  if [ "${VIDEO_FORMAT}" = "webm" ]; then
    local wc="libvpx-vp9"
    [ "${VIDEO_CODEC}" = "libaom-av1" ] && wc="libaom-av1"
    cmd+=(-c:v "${wc}" -crf "${QUALITY_CRF}" -b:v 0 -c:a libopus -b:a "${AUDIO_BITRATE}")
  elif [ "${VIDEO_FORMAT}" = "mov" ] && [ "${VIDEO_CODEC}" = "prores_ks" ]; then
    cmd+=(-c:v prores_ks -profile:v 3 -pix_fmt yuv422p10le -c:a pcm_s16le)
  elif [ "${VIDEO_CODEC}" = "copy" ]; then
    cmd+=(-c copy)
  else
    cmd+=(-c:v "${VIDEO_CODEC}" -preset "${ENCODING_PRESET}" -crf "${QUALITY_CRF}")
    if [ "${VIDEO_CODEC}" = "libx264" ] || [ "${VIDEO_CODEC}" = "libx265" ]; then
      cmd+=(-pix_fmt yuv420p)
    fi
    cmd+=(-c:a "${AUDIO_CODEC}" -b:a "${AUDIO_BITRATE}")
    [ "${AUDIO_SAMPLE_RATE}" != "keep" ] && cmd+=(-ar "${AUDIO_SAMPLE_RATE}")
    [ "${AUDIO_CHANNELS}" != "keep" ] && cmd+=(-ac "${AUDIO_CHANNELS}")
  fi

  if [ "${VIDEO_FORMAT}" = "mp4" ] && [ "${WEB_FASTSTART}" = "true" ]; then
    cmd+=(-movflags +faststart)
  fi
  if [ "${STRIP_METADATA}" = "true" ]; then
    cmd+=(-map_metadata -1)
  fi
  cmd+=("${dst}")

  echo "Video: ${src} -> ${dst}"
  "${cmd[@]}"
}

KIND="video"
[ "${OPERATION}" = "convert_audio" ] && KIND="audio"
[ "${OPERATION}" = "extract_audio" ] && KIND="extract_audio"

mapfile -t FILES < <(collect_files "${INPUT_PATH}" "${KIND}")
if [ "${#FILES[@]}" -eq 0 ]; then
  echo "No matching media files found in ${INPUT_PATH}"
  exit 1
fi

for f in "${FILES[@]}"; do
  if [ "${OPERATION}" = "convert_video" ]; then
    convert_video_file "${f}"
  else
    convert_audio_file "${f}"
  fi
done
