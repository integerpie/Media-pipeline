#!/usr/bin/env bash
set -euo pipefail

OPERATION="${1}"
INPUT_PATH="${2:-input}"
OUTPUT_DIR="${3:-output}"
START_TIME="${START_TIME:-}"
END_TIME="${END_TIME:-}"
EXTRA_PARAM="${EXTRA_PARAM:-}"
DEFAULT_TARGET_MB="${DEFAULT_TARGET_MB:-25}"
DEFAULT_LUFS="${DEFAULT_LUFS:--14}"
DEFAULT_SPEED="${DEFAULT_SPEED:-2}"

mkdir -p "${OUTPUT_DIR}"

first_media_file() {
  if [ -f "${INPUT_PATH}" ]; then
    echo "${INPUT_PATH}"
  else
    find "${INPUT_PATH}" -type f \
      \( -iname "*.mp4" -o -iname "*.mov" -o -iname "*.mkv" -o -iname "*.webm" \
         -o -iname "*.avi" -o -iname "*.mp3" -o -iname "*.wav" -o -iname "*.flac" \
         -o -iname "*.m4a" -o -iname "*.ogg" -o -iname "*.opus" \) | sort | head -n 1
  fi
}

# Build chained atempo filters for speeds outside [0.5, 2.0]
build_atempo_chain() {
  local s="$1"
  awk -v speed="${s}" 'BEGIN {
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

case "${OPERATION}" in
  trim_clip)
    SRC="$(first_media_file)"
    BASE="$(basename "${SRC%.*}")"
    EXT="${SRC##*.}"
    ARGS=()
    [ -n "${START_TIME}" ] && ARGS+=(-ss "${START_TIME}")
    [ -n "${END_TIME}" ] && ARGS+=(-to "${END_TIME}")
    ffmpeg -y -hide_banner -loglevel warning "${ARGS[@]}" -i "${SRC}" -c copy "${OUTPUT_DIR}/${BASE}_clip.${EXT}"
    ;;

  concat_videos)
    LIST_FILE="/tmp/concat_list.txt"
    : > "${LIST_FILE}"
    while IFS= read -r f; do
      printf "file '%s'\n" "$(realpath "${f}")" >> "${LIST_FILE}"
    done < <(find "${INPUT_PATH}" -maxdepth 2 -type f \
      \( -iname "*.mp4" -o -iname "*.mov" -o -iname "*.mkv" -o -iname "*.webm" \) | sort)
    if [ ! -s "${LIST_FILE}" ]; then
      echo "No video files found to concatenate in ${INPUT_PATH}" >&2
      exit 1
    fi
    ffmpeg -y -hide_banner -loglevel warning -f concat -safe 0 -i "${LIST_FILE}" \
      -c copy "${OUTPUT_DIR}/merged.mp4" || \
    ffmpeg -y -hide_banner -loglevel warning -f concat -safe 0 -i "${LIST_FILE}" \
      -c:v libx264 -preset fast -crf 22 -pix_fmt yuv420p -c:a aac -b:a 192k "${OUTPUT_DIR}/merged.mp4"
    ;;

  compress_size)
    SRC="$(first_media_file)"
    BASE="$(basename "${SRC%.*}")"
    TARGET_MB="${EXTRA_PARAM:-${DEFAULT_TARGET_MB}}"
    DURATION="$(ffprobe -v error -show_entries format=duration -of csv=p=0 "${SRC}")"
    AUDIO_KBPS=128
    TOTAL_KBPS="$(awk -v mb="${TARGET_MB}" -v d="${DURATION}" 'BEGIN { printf "%d", (mb * 8192) / d }')"
    VIDEO_KBPS=$(( TOTAL_KBPS - AUDIO_KBPS ))
    [ "${VIDEO_KBPS}" -lt 120 ] && VIDEO_KBPS=120
    echo "2-pass compressing ${SRC} -> target ${TARGET_MB}MB (video=${VIDEO_KBPS}k, audio=${AUDIO_KBPS}k)"
    ffmpeg -y -hide_banner -loglevel warning -i "${SRC}" -c:v libx264 -b:v "${VIDEO_KBPS}k" -pass 1 -an -f null /dev/null
    ffmpeg -y -hide_banner -loglevel warning -i "${SRC}" -c:v libx264 -b:v "${VIDEO_KBPS}k" -pass 2 -pix_fmt yuv420p \
      -c:a aac -b:a "${AUDIO_KBPS}k" -movflags +faststart "${OUTPUT_DIR}/${BASE}_${TARGET_MB}mb.mp4"
    rm -f ffmpeg2pass-*.log ffmpeg2pass-*.log.mbtree
    ;;

  normalize_audio)
    LUFS="${EXTRA_PARAM:-${DEFAULT_LUFS}}"
    SRC="$(first_media_file)"
    BASE="$(basename "${SRC%.*}")"
    EXT="${SRC##*.}"
    ffmpeg -y -hide_banner -loglevel warning -i "${SRC}" \
      -af "loudnorm=I=${LUFS}:TP=-1.5:LRA=11" \
      -c:v copy "${OUTPUT_DIR}/${BASE}_normalized.${EXT}"
    ;;

  remove_silence)
    THRESH="${EXTRA_PARAM:--35dB}"
    SRC="$(first_media_file)"
    BASE="$(basename "${SRC%.*}")"
    EXT="${SRC##*.}"
    ffmpeg -y -hide_banner -loglevel warning -i "${SRC}" \
      -af "silenceremove=start_periods=1:start_silence=0.3:start_threshold=${THRESH}:stop_periods=-1:stop_silence=0.5:stop_threshold=${THRESH}" \
      "${OUTPUT_DIR}/${BASE}_trimmed_silence.${EXT}"
    ;;

  add_watermark)
    SRC="$(first_media_file)"
    BASE="$(basename "${SRC%.*}")"
    PARAM="${EXTRA_PARAM:-Watermarked}"
    if [ -f "${PARAM}" ]; then
      ffmpeg -y -hide_banner -loglevel warning -i "${SRC}" -i "${PARAM}" \
        -filter_complex "[1:v]format=rgba,colorchannelmixer=aa=0.75[wm];[0:v][wm]overlay=W-w-20:H-h-20" \
        -c:a copy "${OUTPUT_DIR}/${BASE}_watermarked.mp4"
    else
      ESCAPED="${PARAM//:/\:}"
      ffmpeg -y -hide_banner -loglevel warning -i "${SRC}" \
        -vf "drawtext=text='${ESCAPED}':x=w-tw-24:y=h-th-24:fontsize=28:fontcolor=white@0.85:box=1:boxcolor=black@0.45:boxborderw=8" \
        -c:a copy "${OUTPUT_DIR}/${BASE}_watermarked.mp4"
    fi
    ;;

  burn_subtitles)
    SRC="$(first_media_file)"
    BASE="$(basename "${SRC%.*}")"
    SUB="${EXTRA_PARAM:-}"
    if [ -z "${SUB}" ]; then
      SUB="$(find "${INPUT_PATH}" -type f \( -iname "*.srt" -o -iname "*.ass" -o -iname "*.vtt" \) | head -n 1 || true)"
    fi
    if [ -z "${SUB}" ] || [ ! -f "${SUB}" ]; then
      echo "No subtitle file found. Pass path via extra_param or place .srt/.ass in input/." >&2
      exit 1
    fi
    ffmpeg -y -hide_banner -loglevel warning -i "${SRC}" \
      -vf "subtitles='${SUB}'" -c:a copy "${OUTPUT_DIR}/${BASE}_subtitled.mp4"
    ;;

  change_speed)
    SRC="$(first_media_file)"
    BASE="$(basename "${SRC%.*}")"
    SPEED="${EXTRA_PARAM:-${DEFAULT_SPEED}}"
    PTS="$(awk -v s="${SPEED}" 'BEGIN { printf "%.6f", 1 / s }')"
    ATEMPO="$(build_atempo_chain "${SPEED}")"
    ffmpeg -y -hide_banner -loglevel warning -i "${SRC}" \
      -filter_complex "[0:v]setpts=${PTS}*PTS[v];[0:a]${ATEMPO}[a]" \
      -map "[v]" -map "[a]" -c:v libx264 -preset fast -crf 22 -pix_fmt yuv420p \
      "${OUTPUT_DIR}/${BASE}_${SPEED}x.mp4"
    ;;

  rotate_flip_crop)
    SRC="$(first_media_file)"
    BASE="$(basename "${SRC%.*}")"
    MODE="${EXTRA_PARAM:-rotate90}"
    case "${MODE}" in
      rotate90)  VF="transpose=1" ;;
      rotate180) VF="transpose=2,transpose=2" ;;
      rotate270) VF="transpose=2" ;;
      hflip)     VF="hflip" ;;
      vflip)     VF="vflip" ;;
      crop16x9)  VF="crop=ih*16/9:ih" ;;
      crop9x16)  VF="crop=ih*9/16:ih" ;;
      crop1x1)   VF="crop=min(iw\,ih):min(iw\,ih)" ;;
      *) echo "Unsupported rotate_flip_crop mode: ${MODE}" >&2; exit 1 ;;
    esac
    ffmpeg -y -hide_banner -loglevel warning -i "${SRC}" -vf "${VF}" \
      -c:v libx264 -preset fast -crf 22 -pix_fmt yuv420p -c:a copy \
      "${OUTPUT_DIR}/${BASE}_${MODE}.mp4"
    ;;

  mute_or_replace_audio)
    SRC="$(first_media_file)"
    BASE="$(basename "${SRC%.*}")"
    if [ -n "${EXTRA_PARAM}" ] && [ -f "${EXTRA_PARAM}" ]; then
      ffmpeg -y -hide_banner -loglevel warning -i "${SRC}" -i "${EXTRA_PARAM}" \
        -map 0:v:0 -map 1:a:0 -c:v copy -c:a aac -b:a 192k -shortest \
        "${OUTPUT_DIR}/${BASE}_replaced_audio.mp4"
    else
      ffmpeg -y -hide_banner -loglevel warning -i "${SRC}" \
        -c:v copy -an "${OUTPUT_DIR}/${BASE}_muted.mp4"
    fi
    ;;

  strip_metadata)
    SRC="$(first_media_file)"
    BASE="$(basename "${SRC%.*}")"
    EXT="${SRC##*.}"
    ffmpeg -y -hide_banner -loglevel warning -i "${SRC}" \
      -map_metadata -1 -c copy "${OUTPUT_DIR}/${BASE}_clean.${EXT}"
    ;;

  generate_waveform)
    SRC="$(first_media_file)"
    BASE="$(basename "${SRC%.*}")"
    ffmpeg -y -hide_banner -loglevel warning -i "${SRC}" \
      -filter_complex "showwavespic=s=1600x400:colors=#2563eb" -frames:v 1 \
      "${OUTPUT_DIR}/${BASE}_waveform.png"
    ;;

  generate_spectrogram)
    SRC="$(first_media_file)"
    BASE="$(basename "${SRC%.*}")"
    ffmpeg -y -hide_banner -loglevel warning -i "${SRC}" \
      -lavfi "showspectrumpic=s=1600x600:mode=combined:color=intensity" \
      "${OUTPUT_DIR}/${BASE}_spectrogram.png"
    ;;

  *)
    echo "Unknown operation: ${OPERATION}" >&2
    exit 1
    ;;
esac
