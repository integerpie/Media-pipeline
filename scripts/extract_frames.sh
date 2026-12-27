#!/usr/bin/env bash
set -euo pipefail

INPUT_PATH="${1:-input}"
OUT_ROOT="${2:-output/frames}"

FRAME_MODE="${FRAME_MODE:-interval}"
FRAME_VALUE="${FRAME_VALUE:-5}"
FRAME_FORMAT="${FRAME_FORMAT:-png}"
FRAME_JPEG_QUALITY="${FRAME_JPEG_QUALITY:-2}"
FRAME_SCALE_WIDTH="${FRAME_SCALE_WIDTH:-original}"
FRAME_NAMING="${FRAME_NAMING:-sequential_timestamp}"
FRAME_MANIFEST="${FRAME_MANIFEST:-true}"
START_TIME="${START_TIME:-}"
END_TIME="${END_TIME:-}"

mkdir -p "${OUT_ROOT}"

collect_videos() {
  local target="$1"
  if [ -f "${target}" ]; then
    printf '%s\n' "${target}"
    return
  fi
  find "${target}" -type f \
    \( -iname "*.mp4" -o -iname "*.mov" -o -iname "*.mkv" -o -iname "*.webm" \
       -o -iname "*.avi" -o -iname "*.m4v" -o -iname "*.flv" -o -iname "*.ts" \) | sort
}

quality_args() {
  if [ "${FRAME_FORMAT}" = "jpg" ]; then
    printf '%s\n' "-q:v" "${FRAME_JPEG_QUALITY}"
  elif [ "${FRAME_FORMAT}" = "webp" ]; then
    local q=$(( 100 - FRAME_JPEG_QUALITY * 4 ))
    [ "${q}" -lt 15 ] && q=15
    printf '%s\n' "-q:v" "${q}"
  else
    printf '%s\n' "-compression_level" "3"
  fi
}

extract_one() {
  local src="$1"
  local base
  base="$(basename "${src%.*}")"
  local dest="${OUT_ROOT}/${base}"
  mkdir -p "${dest}"

  local duration
  duration="$(ffprobe -v error -show_entries format=duration -of csv=p=0 "${src}" || echo "0")"
  if [ -z "${duration}" ] || [ "${duration}" = "N/A" ]; then
    duration="0"
  fi

  local trim_args=()
  [ -n "${START_TIME}" ] && trim_args+=(-ss "${START_TIME}")
  [ -n "${END_TIME}" ] && trim_args+=(-to "${END_TIME}")

  local scale_suffix=""
  if [ "${FRAME_SCALE_WIDTH}" != "original" ]; then
    scale_suffix=",scale=${FRAME_SCALE_WIDTH}:-1"
  fi

  mapfile -t QARGS < <(quality_args)
  local pattern="${dest}/${base}_%05d.${FRAME_FORMAT}"

  echo "Extracting (${FRAME_MODE}) from ${src} [duration=${duration}s] -> ${dest}/"

  case "${FRAME_MODE}" in
    all)
      if [ "${FRAME_SCALE_WIDTH}" != "original" ]; then
        ffmpeg -y -hide_banner -loglevel warning "${trim_args[@]}" -i "${src}" \
          -vf "scale=${FRAME_SCALE_WIDTH}:-1" -vsync 0 "${QARGS[@]}" "${pattern}"
      else
        ffmpeg -y -hide_banner -loglevel warning "${trim_args[@]}" -i "${src}" \
          -vsync 0 "${QARGS[@]}" "${pattern}"
      fi
      ;;

    interval)
      local step="${FRAME_VALUE:-5}"
      ffmpeg -y -hide_banner -loglevel warning "${trim_args[@]}" -i "${src}" \
        -vf "fps=1/${step}${scale_suffix}" "${QARGS[@]}" "${pattern}"
      ;;

    count)
      local n="${FRAME_VALUE:-12}"
      local fps_val
      fps_val="$(awk -v d="${duration}" -v n="${n}" 'BEGIN { if (d <= 0) d = 1; printf "%.6f", n / d }')"
      ffmpeg -y -hide_banner -loglevel warning "${trim_args[@]}" -i "${src}" \
        -vf "fps=${fps_val}${scale_suffix}" -frames:v "${n}" "${QARGS[@]}" "${pattern}"
      ;;

    timestamps)
      local idx=1
      IFS=',' read -ra TS_ARRAY <<< "${FRAME_VALUE}"
      for raw_ts in "${TS_ARRAY[@]}"; do
        local ts
        ts="$(echo "${raw_ts}" | xargs)"
        [ -z "${ts}" ] && continue
        local safe_ts="${ts//:/-}"
        local out_file
        if [ "${FRAME_NAMING}" = "timestamp" ]; then
          out_file="${dest}/${base}_${safe_ts}.${FRAME_FORMAT}"
        else
          out_file="${dest}/${base}_$(printf '%04d' "${idx}")_${safe_ts}.${FRAME_FORMAT}"
        fi
        local vf_opt=()
        [ "${FRAME_SCALE_WIDTH}" != "original" ] && vf_opt=(-vf "scale=${FRAME_SCALE_WIDTH}:-1")
        ffmpeg -y -hide_banner -loglevel warning -ss "${ts}" -i "${src}" \
          -frames:v 1 "${vf_opt[@]}" "${QARGS[@]}" "${out_file}"
        idx=$((idx + 1))
      done
      ;;

    scene)
      local threshold="${FRAME_VALUE:-0.35}"
      ffmpeg -y -hide_banner -loglevel warning "${trim_args[@]}" -i "${src}" \
        -vf "select='gt(scene\,${threshold})'${scale_suffix}" -vsync vfr "${QARGS[@]}" "${pattern}"
      ;;

    keyframes)
      local vf_opt=()
      [ "${FRAME_SCALE_WIDTH}" != "original" ] && vf_opt=(-vf "scale=${FRAME_SCALE_WIDTH}:-1")
      ffmpeg -y -hide_banner -loglevel warning "${trim_args[@]}" -skip_frame nokey -i "${src}" \
        "${vf_opt[@]}" -vsync vfr "${QARGS[@]}" "${pattern}"
      ;;

    contact_sheet)
      local grid="${FRAME_VALUE:-4x3}"
      local cols="${grid%x*}"
      local rows="${grid#*x}"
      local total=$((cols * rows))
      local cell_w="${FRAME_SCALE_WIDTH}"
      [ "${cell_w}" = "original" ] && cell_w="480"
      local step_fps
      step_fps="$(awk -v d="${duration}" -v n="${total}" 'BEGIN { if (d <= 0) d = 1; printf "%.6f", n / d }')"
      ffmpeg -y -hide_banner -loglevel warning "${trim_args[@]}" -i "${src}" \
        -vf "fps=${step_fps},scale=${cell_w}:-1,tile=${cols}x${rows}:padding=4:margin=8" \
        -frames:v 1 "${QARGS[@]}" "${dest}/${base}_contact_sheet.${FRAME_FORMAT}"
      ;;

    *)
      echo "Unknown FRAME_MODE: ${FRAME_MODE}" >&2
      exit 1
      ;;
  esac

  if [ "${FRAME_MANIFEST}" = "true" ]; then
    local count
    count="$(find "${dest}" -maxdepth 1 -type f -name "*.${FRAME_FORMAT}" | wc -l | tr -d ' ')"
    jq -n \
      --arg source "${src}" \
      --arg mode "${FRAME_MODE}" \
      --arg value "${FRAME_VALUE}" \
      --arg format "${FRAME_FORMAT}" \
      --arg duration "${duration}" \
      --argjson frameCount "${count}" \
      --argjson files "$(find "${dest}" -maxdepth 1 -type f -name "*.${FRAME_FORMAT}" | sort | jq -R . | jq -s .)" \
      '{source: $source, mode: $mode, parameter: $value, format: $format, durationSeconds: ($duration | tonumber), frameCount: $frameCount, files: $files}' \
      > "${dest}/manifest.json"
  fi
}

mapfile -t VIDEOS < <(collect_videos "${INPUT_PATH}")
if [ "${#VIDEOS[@]}" -eq 0 ]; then
  echo "No video files found in ${INPUT_PATH}" >&2
  exit 1
fi

for v in "${VIDEOS[@]}"; do
  extract_one "${v}"
done
