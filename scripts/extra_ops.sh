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

list_media_files() {
  if [ -f "${INPUT_PATH}" ]; then
    printf '%s\0' "${INPUT_PATH}"
  else
    find "${INPUT_PATH}" -type f \
      \( -iname "*.mp4" -o -iname "*.mov" -o -iname "*.mkv" -o -iname "*.webm" -o -iname "*.m4v" \
         -o -iname "*.avi" -o -iname "*.mp3" -o -iname "*.wav" -o -iname "*.flac" \
         -o -iname "*.m4a" -o -iname "*.aac" -o -iname "*.ogg" -o -iname "*.opus" \) -print0 | sort -z
  fi
}

first_media_file() {
  local f=""
  IFS= read -r -d '' f < <(list_media_files) || true
  if [ -z "${f}" ]; then
    echo "No media file found in ${INPUT_PATH}" >&2
    exit 1
  fi
  echo "${f}"
}

has_video_stream() {
  local src="$1"
  local v
  v="$(ffprobe -v error -select_streams v:0 -show_entries stream=codec_type -of csv=p=0 "${src}" 2>/dev/null || true)"
  [ -n "${v}" ]
}

run_audio_filter() {
  local src="$1"
  local filter="$2"
  local base ext ext_lc
  base="$(basename "${src%.*}")"
  ext="${src##*.}"
  ext_lc="$(printf '%s' "${ext}" | tr '[:upper:]' '[:lower:]')"

  local args=(-y -hide_banner -loglevel warning -i "${src}" -af "${filter}")
  if has_video_stream "${src}"; then
    args+=(-c:v copy)
  fi

  case "${ext_lc}" in
    mp3)  args+=(-c:a libmp3lame -b:a "${AUDIO_BITRATE:-192k}") ;;
    m4a|aac) args+=(-c:a aac -b:a "${AUDIO_BITRATE:-192k}") ;;
    opus) args+=(-c:a libopus -b:a "${AUDIO_BITRATE:-128k}") ;;
    ogg)  args+=(-c:a libvorbis -q:a 5) ;;
    flac) args+=(-c:a flac) ;;
    wav)  args+=(-c:a pcm_s16le) ;;
    *)    args+=(-c:a aac -b:a "${AUDIO_BITRATE:-192k}") ;;
  esac

  ffmpeg "${args[@]}" "${OUTPUT_DIR}/${base}.${ext}"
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
    ffmpeg -y -hide_banner -loglevel warning "${ARGS[@]}" -i "${SRC}" -c copy "${OUTPUT_DIR}/${BASE}.${EXT}"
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

  merge_audio)
    AUDIO_FILES=()
    while IFS= read -r -d '' f; do
      AUDIO_FILES+=("$f")
    done < <(find "${INPUT_PATH}" -maxdepth 3 -type f \
      \( -iname "*.mp3" -o -iname "*.m4a" -o -iname "*.wav" -o -iname "*.flac" \
         -o -iname "*.aac" -o -iname "*.ogg" -o -iname "*.opus" \) -print0 | sort -Vz)

    COUNT="${#AUDIO_FILES[@]}"
    if [ "${COUNT}" -lt 2 ]; then
      echo "Need at least 2 audio files to merge in '${INPUT_PATH}' (found ${COUNT})." >&2
      exit 1
    fi

    RAW_NAME="${EXTRA_PARAM:-merged}"
    SAFE_NAME="$(printf '%s' "${RAW_NAME}" | tr '/\\:"<>|*?' '_')"
    OUT_EXT="$(printf '%s' "${AUDIO_FORMAT:-mp3}" | tr '[:upper:]' '[:lower:]')"
    case "${OUT_EXT}" in
      alac) OUT_EXT="m4a" ;;
    esac
    OUT_FILE="${OUTPUT_DIR}/${SAFE_NAME}.${OUT_EXT}"

    echo "Merging ${COUNT} audio file(s) in order -> ${OUT_FILE}:"
    printf '  - %s\n' "${AUDIO_FILES[@]}"

    # Try fast lossless stream copy when extensions match
    FIRST_EXT="$(printf '%s' "${AUDIO_FILES[0]##*.}" | tr '[:upper:]' '[:lower:]')"
    SAME_EXT="true"
    for f in "${AUDIO_FILES[@]}"; do
      CUR_EXT="$(printf '%s' "${f##*.}" | tr '[:upper:]' '[:lower:]')"
      if [ "${CUR_EXT}" != "${FIRST_EXT}" ]; then
        SAME_EXT="false"
        break
      fi
    done

    COPIED="false"
    if [ "${SAME_EXT}" = "true" ] && [ "${FIRST_EXT}" = "${OUT_EXT}" ]; then
      LIST_FILE="$(mktemp)"
      : > "${LIST_FILE}"
      for f in "${AUDIO_FILES[@]}"; do
        ABS_F="$(realpath "${f}")"
        ESC_F="$(printf '%s' "${ABS_F}" | sed "s/'/'\\\\''/g")"
        printf "file '%s'\n" "${ESC_F}" >> "${LIST_FILE}"
      done
      if ffmpeg -y -hide_banner -loglevel warning -f concat -safe 0 -i "${LIST_FILE}" -c copy "${OUT_FILE}"; then
        COPIED="true"
        echo "Merged losslessly with stream copy!"
      fi
      rm -f "${LIST_FILE}"
    fi

    if [ "${COPIED}" != "true" ]; then
      echo "Re-encoding & concatenating to ensure seamless playback..."
      FF_INPUTS=()
      FILTER_PARTS=""
      CONCAT_INPUTS=""
      for i in "${!AUDIO_FILES[@]}"; do
        FF_INPUTS+=(-i "${AUDIO_FILES[$i]}")
        FILTER_PARTS+="[${i}:a]aresample=48000,aformat=channel_layouts=stereo[a${i}];"
        CONCAT_INPUTS+="[a${i}]"
      done
      FILTER_COMPLEX="${FILTER_PARTS}${CONCAT_INPUTS}concat=n=${COUNT}:v=0:a=1[outa]"

      CODEC_ARGS=()
      case "${OUT_EXT}" in
        mp3)  CODEC_ARGS=(-c:a libmp3lame -b:a "${AUDIO_BITRATE:-192k}") ;;
        m4a|aac) CODEC_ARGS=(-c:a aac -b:a "${AUDIO_BITRATE:-192k}") ;;
        opus) CODEC_ARGS=(-c:a libopus -b:a "${AUDIO_BITRATE:-128k}") ;;
        ogg)  CODEC_ARGS=(-c:a libvorbis -q:a 5) ;;
        flac) CODEC_ARGS=(-c:a flac) ;;
        wav)  CODEC_ARGS=(-c:a pcm_s16le) ;;
        *)    CODEC_ARGS=(-c:a libmp3lame -b:a "${AUDIO_BITRATE:-192k}") ;;
      esac

      ffmpeg -y -hide_banner -loglevel warning "${FF_INPUTS[@]}" \
        -filter_complex "${FILTER_COMPLEX}" -map "[outa]" \
        "${CODEC_ARGS[@]}" "${OUT_FILE}"
    fi
    echo "Created merged audio: ${OUT_FILE}"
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
      -c:a aac -b:a "${AUDIO_KBPS}k" -movflags +faststart "${OUTPUT_DIR}/${BASE}.mp4"
    rm -f ffmpeg2pass-*.log ffmpeg2pass-*.log.mbtree
    ;;

  normalize_audio)
    LUFS="${EXTRA_PARAM:-${DEFAULT_LUFS}}"
    while IFS= read -r -d '' SRC; do
      echo "Normalizing loudness (${LUFS} LUFS): ${SRC}"
      run_audio_filter "${SRC}" "loudnorm=I=${LUFS}:TP=-1.5:LRA=11"
    done < <(list_media_files)
    ;;

  boost_volume)
    RAW="${EXTRA_PARAM:-200%}"
    RAW_LC="$(printf '%s' "${RAW}" | tr '[:upper:]' '[:lower:]' | tr -d ' ')"
    if [ "${RAW_LC}" = "auto" ] || [ "${RAW_LC}" = "auto_loudnorm" ]; then
      FILTER="loudnorm=I=-14:TP=-1.5:LRA=11"
      LABEL="auto loudnorm (-14 LUFS)"
    elif [[ "${RAW_LC}" =~ ^[0-9]+([.][0-9]+)?%$ ]]; then
      PCT="${RAW_LC%\%}"
      MULT="$(awk -v p="${PCT}" 'BEGIN { printf "%.3f", p / 100 }')"
      if [ "$(awk -v m="${MULT}" 'BEGIN { print (m > 0) ? 1 : 0 }')" != "1" ]; then
        echo "Volume percentage must be greater than 0% (got '${RAW}')." >&2
        exit 1
      fi
      FILTER="volume=${MULT},alimiter=limit=0.95"
      LABEL="${PCT}% (${MULT}x) + limiter"
    elif [[ "${RAW_LC}" =~ ^[0-9]+([.][0-9]+)?$ ]]; then
      PCT="${RAW_LC}"
      MULT="$(awk -v p="${PCT}" 'BEGIN { printf "%.3f", p / 100 }')"
      if [ "$(awk -v m="${MULT}" 'BEGIN { print (m > 0) ? 1 : 0 }')" != "1" ]; then
        echo "Volume percentage must be greater than 0% (got '${RAW}')." >&2
        exit 1
      fi
      FILTER="volume=${MULT},alimiter=limit=0.95"
      LABEL="${PCT}% (${MULT}x) + limiter"
    elif [[ "${RAW_LC}" =~ ^[0-9]+([.][0-9]+)?x$ ]]; then
      MULT="${RAW_LC%x}"
      FILTER="volume=${MULT},alimiter=limit=0.95"
      LABEL="${MULT}x + limiter"
    elif [[ "${RAW_LC}" =~ ^[-+]?[0-9]+([.][0-9]+)?db$ ]]; then
      GAIN="${RAW_LC%db}dB"
      FILTER="volume=${GAIN},alimiter=limit=0.95"
      LABEL="${GAIN} + limiter"
    else
      echo "Invalid volume boost value '${RAW}'. Use a percentage like 150%, 200%, 300%, or auto." >&2
      exit 1
    fi
    while IFS= read -r -d '' SRC; do
      echo "Boosting volume (${LABEL}): ${SRC}"
      run_audio_filter "${SRC}" "${FILTER}"
    done < <(list_media_files)
    ;;

  enhance_voice)
    while IFS= read -r -d '' SRC; do
      echo "Enhancing voice recording: ${SRC}"
      run_audio_filter "${SRC}" "highpass=f=80,afftdn=nf=-25,acompressor=threshold=-20dB:ratio=3:attack=5:release=80,loudnorm=I=-16:TP=-1.5:LRA=11"
    done < <(list_media_files)
    ;;

  reduce_noise)
    MODE="$(printf '%s' "${EXTRA_PARAM:-medium}" | tr '[:upper:]' '[:lower:]' | tr -d ' ')"
    case "${MODE}" in
      light)  NF="-18" ;;
      medium|"") NF="-25" ;;
      strong) NF="-35" ;;
      *)
        if [[ "${MODE}" =~ ^-?[0-9]+([.][0-9]+)?$ ]]; then
          NF="${MODE}"
        else
          echo "Unsupported noise reduction value '${MODE}'. Use light, medium, strong, or a dB number like -30." >&2
          exit 1
        fi
        ;;
    esac
    while IFS= read -r -d '' SRC; do
      echo "Reducing background noise (nf=${NF}): ${SRC}"
      run_audio_filter "${SRC}" "highpass=f=80,lowpass=f=12000,afftdn=nf=${NF}"
    done < <(list_media_files)
    ;;

  audio_fade)
    FADE_SEC="${EXTRA_PARAM:-2}"
    while IFS= read -r -d '' SRC; do
      DUR="$(ffprobe -v error -show_entries format=duration -of csv=p=0 "${SRC}")"
      OUT_START="$(awk -v d="${DUR}" -v f="${FADE_SEC}" 'BEGIN { s = d - f; if (s < 0) s = 0; printf "%.3f", s }')"
      echo "Applying ${FADE_SEC}s fade-in/out: ${SRC}"
      run_audio_filter "${SRC}" "afade=t=in:st=0:d=${FADE_SEC},afade=t=out:st=${OUT_START}:d=${FADE_SEC}"
    done < <(list_media_files)
    ;;

  split_audio)
    MINS="${EXTRA_PARAM:-10}"
    SEG_SEC="$(awk -v m="${MINS}" 'BEGIN { s = (m + 0) * 60; if (s < 10) s = 60; printf "%d", s }')"
    while IFS= read -r -d '' SRC; do
      BASE="$(basename "${SRC%.*}")"
      EXT="${SRC##*.}"
      PART_DIR="${OUTPUT_DIR}/${BASE}"
      mkdir -p "${PART_DIR}"
      echo "Splitting ${SRC} into ${SEG_SEC}s (${MINS} min) parts..."
      ffmpeg -y -hide_banner -loglevel warning -i "${SRC}" \
        -f segment -segment_time "${SEG_SEC}" -segment_start_number 1 -c copy \
        "${PART_DIR}/${BASE}_part%02d.${EXT}"
    done < <(list_media_files)
    ;;

  remove_silence)
    THRESH="${EXTRA_PARAM:--35dB}"
    while IFS= read -r -d '' SRC; do
      echo "Removing silence (${THRESH}): ${SRC}"
      run_audio_filter "${SRC}" "silenceremove=start_periods=1:start_silence=0.3:start_threshold=${THRESH}:stop_periods=-1:stop_silence=0.5:stop_threshold=${THRESH}"
    done < <(list_media_files)
    ;;

  add_watermark)
    SRC="$(first_media_file)"
    BASE="$(basename "${SRC%.*}")"
    PARAM="${EXTRA_PARAM:-Watermarked}"
    if [ -f "${PARAM}" ]; then
      ffmpeg -y -hide_banner -loglevel warning -i "${SRC}" -i "${PARAM}" \
        -filter_complex "[1:v]format=rgba,colorchannelmixer=aa=0.75[wm];[0:v][wm]overlay=W-w-20:H-h-20" \
        -c:a copy "${OUTPUT_DIR}/${BASE}.mp4"
    else
      ESCAPED="${PARAM//:/\:}"
      ffmpeg -y -hide_banner -loglevel warning -i "${SRC}" \
        -vf "drawtext=text='${ESCAPED}':x=w-tw-24:y=h-th-24:fontsize=28:fontcolor=white@0.85:box=1:boxcolor=black@0.45:boxborderw=8" \
        -c:a copy "${OUTPUT_DIR}/${BASE}.mp4"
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
      -vf "subtitles='${SUB}'" -c:a copy "${OUTPUT_DIR}/${BASE}.mp4"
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
      "${OUTPUT_DIR}/${BASE}.mp4"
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
      "${OUTPUT_DIR}/${BASE}.mp4"
    ;;

  mute_or_replace_audio)
    SRC="$(first_media_file)"
    BASE="$(basename "${SRC%.*}")"
    if [ -n "${EXTRA_PARAM}" ] && [ -f "${EXTRA_PARAM}" ]; then
      ffmpeg -y -hide_banner -loglevel warning -i "${SRC}" -i "${EXTRA_PARAM}" \
        -map 0:v:0 -map 1:a:0 -c:v copy -c:a aac -b:a 192k -shortest \
        "${OUTPUT_DIR}/${BASE}.mp4"
    else
      ffmpeg -y -hide_banner -loglevel warning -i "${SRC}" \
        -c:v copy -an "${OUTPUT_DIR}/${BASE}.mp4"
    fi
    ;;

  strip_metadata)
    SRC="$(first_media_file)"
    BASE="$(basename "${SRC%.*}")"
    EXT="${SRC##*.}"
    ffmpeg -y -hide_banner -loglevel warning -i "${SRC}" \
      -map_metadata -1 -c copy "${OUTPUT_DIR}/${BASE}.${EXT}"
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
