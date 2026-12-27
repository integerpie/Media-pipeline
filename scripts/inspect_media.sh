#!/usr/bin/env bash
set -euo pipefail

INPUT_PATH="${1:-input}"
OUTPUT_DIR="${2:-output}"
mkdir -p "${OUTPUT_DIR}"

probe_one() {
  local f="$1"
  local base
  base="$(basename "${f%.*}")"
  local json_out="${OUTPUT_DIR}/${base}_metadata.json"

  ffprobe -v quiet -print_format json -show_format -show_streams "${f}" > "${json_out}"

  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    local fmt dur size vres vcodec acodec
    fmt="$(jq -r '.format.format_name // "n/a"' "${json_out}")"
    dur="$(jq -r '.format.duration // "0"' "${json_out}")"
    size="$(jq -r '.format.size // "0"' "${json_out}")"
    vcodec="$(jq -r '(.streams[] | select(.codec_type=="video") | .codec_name) // "none"' "${json_out}" | head -n1)"
    vres="$(jq -r '(.streams[] | select(.codec_type=="video") | "\(.width)x\(.height)") // "none"' "${json_out}" | head -n1)"
    acodec="$(jq -r '(.streams[] | select(.codec_type=="audio") | .codec_name) // "none"' "${json_out}" | head -n1)"
    {
      echo "### Probe: \`${f}\`"
      echo "| Format | Duration (s) | Bytes | Video | Resolution | Audio |"
      echo "| --- | ---: | ---: | --- | --- | --- |"
      echo "| ${fmt} | ${dur} | ${size} | ${vcodec} | ${vres} | ${acodec} |"
      echo ""
    } >> "${GITHUB_STEP_SUMMARY}"
  fi
  echo "Wrote metadata report: ${json_out}"
}

if [ -f "${INPUT_PATH}" ]; then
  probe_one "${INPUT_PATH}"
else
  while IFS= read -r file; do
    probe_one "${file}"
  done < <(find "${INPUT_PATH}" -type f \
    \( -iname "*.mp4" -o -iname "*.mov" -o -iname "*.mkv" -o -iname "*.webm" \
       -o -iname "*.avi" -o -iname "*.mp3" -o -iname "*.wav" -o -iname "*.flac" \
       -o -iname "*.m4a" -o -iname "*.ogg" -o -iname "*.opus" \) | sort)
fi
