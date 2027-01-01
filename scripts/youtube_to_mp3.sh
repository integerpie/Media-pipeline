#!/usr/bin/env bash
set -euo pipefail

URL="${1:?Missing YouTube URL}"
OUTPUT_DIR="${2:-output}"

AUDIO_BITRATE="${AUDIO_BITRATE:-192k}"
SPLIT_MODE="${SPLIT_MODE:-none}"
SPLIT_VALUE="${SPLIT_VALUE:-10}"
ZIP_WHEN_SPLIT="${ZIP_WHEN_SPLIT:-true}"

WORK_DIR="$(mktemp -d)"
COOKIES_FILE=""

cleanup() {
  rm -rf "${WORK_DIR}"
  if [ -n "${COOKIES_FILE}" ] && [ -f "${COOKIES_FILE}" ]; then
    rm -f "${COOKIES_FILE}"
  fi
}
trap cleanup EXIT

mkdir -p "${OUTPUT_DIR}"

YTDLP_ARGS=(
  --no-playlist
  --windows-filenames
  --write-info-json
  --embed-metadata
  -f "bestaudio/best"
  -x
  --audio-format mp3
  --audio-quality "${AUDIO_BITRATE}"
  -o "${WORK_DIR}/%(title).120s.%(ext)s"
)

if yt-dlp --help 2>&1 | grep -q -- '--js-runtimes'; then
  if command -v node >/dev/null 2>&1; then
    YTDLP_ARGS+=(--js-runtimes node)
  fi
fi

if yt-dlp --help 2>&1 | grep -q -- '--remote-components'; then
  YTDLP_ARGS+=(--remote-components ejs:github)
fi

if [ -n "${YTDLP_COOKIES:-}" ]; then
  COOKIES_FILE="$(mktemp)"
  printf '%s\n' "${YTDLP_COOKIES}" | tr -d '\r' > "${COOKIES_FILE}"
  YTDLP_ARGS+=(--cookies "${COOKIES_FILE}")
  echo "Using YTDLP_COOKIES secret for authentication."
fi

echo "Downloading and converting to MP3 (${AUDIO_BITRATE})..."
if yt-dlp "${YTDLP_ARGS[@]}" "${URL}"; then
  :
elif [ -z "${COOKIES_FILE}" ]; then
  SUCCEEDED="false"
  for CLIENT in "android" "ios" "mweb" "tv_embedded" "web_safari"; do
    echo "Default client failed. Retrying with YouTube player client: ${CLIENT}..."
    rm -rf "${WORK_DIR}"/*
    if yt-dlp "${YTDLP_ARGS[@]}" --extractor-args "youtube:player_client=${CLIENT}" "${URL}"; then
      SUCCEEDED="true"
      break
    fi
  done
  if [ "${SUCCEEDED}" != "true" ]; then
    echo "All unauthenticated YouTube clients were blocked by YouTube's bot check on this GitHub runner IP." >&2
    exit 1
  fi
else
  SUCCEEDED="false"
  for CLIENT in "web_safari" "web" "mweb"; do
    echo "Default client failed with cookies. Retrying with YouTube player client: ${CLIENT}..."
    rm -rf "${WORK_DIR}"/*
    if yt-dlp "${YTDLP_ARGS[@]}" --extractor-args "youtube:player_client=${CLIENT}" "${URL}"; then
      SUCCEEDED="true"
      break
    fi
  done
  if [ "${SUCCEEDED}" != "true" ]; then
    echo "Failed to download an audio format even with cookies and EJS enabled." >&2
    exit 1
  fi
fi

SRC_MP3="$(find "${WORK_DIR}" -maxdepth 1 -type f -iname "*.mp3" | head -n 1 || true)"
if [ -z "${SRC_MP3}" ] || [ ! -f "${SRC_MP3}" ]; then
  echo "No MP3 file was produced by yt-dlp." >&2
  exit 1
fi

TITLE="$(basename "${SRC_MP3%.mp3}")"
SAFE_NAME="$(printf '%s' "${TITLE}" | tr '/\\:"<>|*?' '_')"
INFO_JSON="$(find "${WORK_DIR}" -maxdepth 1 -type f -iname "*.info.json" | head -n 1 || true)"

SPLIT_DIR="${WORK_DIR}/parts"
mkdir -p "${SPLIT_DIR}"
DID_SPLIT="false"

case "${SPLIT_MODE}" in
  none)
    ;;

  by_duration)
    MINS="${SPLIT_VALUE:-10}"
    SEG_SEC="$(awk -v m="${MINS}" 'BEGIN { s = (m + 0) * 60; if (s < 10) s = 60; printf "%d", s }')"
    echo "Splitting every ${SEG_SEC}s (${MINS} min)..."
    ffmpeg -y -hide_banner -loglevel warning -i "${SRC_MP3}" \
      -f segment -segment_time "${SEG_SEC}" -segment_start_number 1 -c copy \
      "${SPLIT_DIR}/${TITLE}_part%02d.mp3"
    DID_SPLIT="true"
    ;;

  by_parts)
    PARTS="${SPLIT_VALUE:-2}"
    DURATION="$(ffprobe -v error -show_entries format=duration -of csv=p=0 "${SRC_MP3}")"
    SEG_SEC="$(awk -v d="${DURATION}" -v n="${PARTS}" 'BEGIN {
      p = int(n + 0); if (p < 1) p = 1;
      v = d / p; if (v < 1) v = 1;
      printf "%.3f", v
    }')"
    echo "Splitting ${DURATION}s audio into ${PARTS} equal parts (~ ${SEG_SEC}s each)..."
    ffmpeg -y -hide_banner -loglevel warning -i "${SRC_MP3}" \
      -f segment -segment_time "${SEG_SEC}" -segment_start_number 1 -c copy \
      "${SPLIT_DIR}/${TITLE}_part%02d.mp3"
    DID_SPLIT="true"
    ;;

  by_chapters)
    CHAPTER_COUNT=0
    if [ -n "${INFO_JSON}" ] && [ -f "${INFO_JSON}" ]; then
      CHAPTER_COUNT="$(jq '(.chapters // []) | length' "${INFO_JSON}")"
    fi
    if [ "${CHAPTER_COUNT}" -gt 0 ]; then
      echo "Found ${CHAPTER_COUNT} chapter(s). Splitting..."
      IDX=1
      while IFS= read -r ch; do
        START="$(echo "${ch}" | jq -r '.start_time')"
        END="$(echo "${ch}" | jq -r '.end_time')"
        CH_TITLE="$(echo "${ch}" | jq -r '.title // "chapter"' | tr '/\\:"<>|*?' '_' | cut -c1-60)"
        PADDED="$(printf '%02d' "${IDX}")"
        ffmpeg -y -hide_banner -loglevel warning -i "${SRC_MP3}" \
          -ss "${START}" -to "${END}" -c copy \
          "${SPLIT_DIR}/${TITLE}_part${PADDED}_${CH_TITLE}.mp3" </dev/null
        IDX=$((IDX + 1))
      done < <(jq -c '.chapters[]' "${INFO_JSON}")
      DID_SPLIT="true"
    else
      echo "No chapters found on this video — keeping as a single MP3."
    fi
    ;;

  *)
    echo "Unsupported split_mode: ${SPLIT_MODE}" >&2
    exit 1
    ;;
esac

PART_COUNT="$(find "${SPLIT_DIR}" -maxdepth 1 -type f -iname "*.mp3" | wc -l | tr -d ' ')"

if [ "${DID_SPLIT}" = "true" ] && [ "${PART_COUNT}" -gt 1 ]; then
  if [ "${ZIP_WHEN_SPLIT}" = "true" ]; then
    ARCHIVE="${OUTPUT_DIR}/${TITLE}.zip"
    ABS_ARCHIVE="$(realpath -m "${ARCHIVE}")"
    (cd "${SPLIT_DIR}" && zip -r -9 -q "${ABS_ARCHIVE}" . -x "*.zip")
    echo "Created split archive: ${ARCHIVE} (${PART_COUNT} parts)"
    if [ -n "${GITHUB_ENV:-}" ]; then
      echo "PUBLISH_PATH=${ARCHIVE}" >> "$GITHUB_ENV"
      echo "PUBLISH_NAME=${SAFE_NAME}" >> "$GITHUB_ENV"
    fi
  else
    cp "${SPLIT_DIR}"/*.mp3 "${OUTPUT_DIR}/"
    echo "Saved ${PART_COUNT} split MP3 files to ${OUTPUT_DIR}/"
    if [ -n "${GITHUB_ENV:-}" ]; then
      echo "PUBLISH_PATH=${OUTPUT_DIR}/*.mp3" >> "$GITHUB_ENV"
      echo "PUBLISH_NAME=${SAFE_NAME}" >> "$GITHUB_ENV"
    fi
  fi
else
  DST="${OUTPUT_DIR}/${TITLE}.mp3"
  cp "${SRC_MP3}" "${DST}"
  echo "Saved single MP3: ${DST}"
  if [ -n "${GITHUB_ENV:-}" ]; then
    echo "PUBLISH_PATH=${DST}" >> "$GITHUB_ENV"
    echo "PUBLISH_NAME=${SAFE_NAME}" >> "$GITHUB_ENV"
  fi
fi
