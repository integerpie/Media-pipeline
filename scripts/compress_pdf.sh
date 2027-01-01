#!/usr/bin/env bash
set -euo pipefail

INPUT_PATH="${1:-input}"
OUTPUT_DIR="${2:-output}"
RAW_PRESET="${EXTRA_PARAM:-strong}"
PRESET="$(printf '%s' "${RAW_PRESET}" | tr '[:upper:]' '[:lower:]' | tr -d ' ')"

mkdir -p "${OUTPUT_DIR}"

if ! command -v gs >/dev/null 2>&1; then
  echo "Ghostscript not found — installing..."
  export DEBIAN_FRONTEND=noninteractive
  export NEEDRESTART_MODE=l
  APT_OPTS=(-o Acquire::Retries=3 -o Acquire::http::Timeout=20 -o Acquire::https::Timeout=20 -o Dpkg::Use-Pty=0 -o Dpkg::Options::="--force-confdef" -o Dpkg::Options::="--force-confold")
  for attempt in 1 2 3; do
    if timeout 120 sudo -E apt-get "${APT_OPTS[@]}" update && \
       timeout 180 sudo -E apt-get "${APT_OPTS[@]}" install -y --no-install-recommends ghostscript; then
      break
    fi
    if [ "${attempt}" -eq 3 ]; then
      echo "Failed to install Ghostscript after 3 attempts." >&2
      exit 1
    fi
    sudo dpkg --configure -a || true
    sleep 8
  done
fi

GS_ARGS=()
case "${PRESET}" in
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
    echo "Unrecognized PDF preset '${RAW_PRESET}' — falling back to 'strong' (100 DPI). Valid: extreme, strong, balanced, grayscale, high."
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
  if [ -f "${INPUT_PATH}" ]; then
    printf '%s\0' "${INPUT_PATH}"
  else
    find "${INPUT_PATH}" -maxdepth 3 -type f -iname "*.pdf" -print0 | sort -z
  fi
}

COUNT=0
while IFS= read -r -d '' SRC; do
  COUNT=$((COUNT + 1))
  BASE="$(basename "${SRC%.*}")"
  OUT="${OUTPUT_DIR}/${BASE}.pdf"
  TMP="$(mktemp --suffix=.pdf)"
  BEFORE="$(stat -c%s "${SRC}")"

  echo "Compressing PDF [${LABEL}]: ${SRC}"
  gs -sDEVICE=pdfwrite -dCompatibilityLevel=1.4 -dNOPAUSE -dQUIET -dBATCH -dSAFER \
    "${GS_ARGS[@]}" -sOutputFile="${TMP}" "${SRC}"

  AFTER="$(stat -c%s "${TMP}")"
  if [ "${AFTER}" -lt "${BEFORE}" ] && [ "${AFTER}" -gt 0 ]; then
    mv "${TMP}" "${OUT}"
    echo "  Saved ${OUT}: $(awk -v b="${BEFORE}" -v a="${AFTER}" 'BEGIN { printf "%.2fMB -> %.2fMB (%.1f%% smaller)", b/1048576, a/1048576, (1 - a/b) * 100 }')"
  else
    rm -f "${TMP}"
    cp "${SRC}" "${OUT}"
    echo "  Already optimal — kept original (${OUT}, $(awk -v b="${BEFORE}" 'BEGIN { printf "%.2fMB", b/1048576 }'))"
  fi
done < <(list_pdfs)

if [ "${COUNT}" -eq 0 ]; then
  echo "No PDF files found in '${INPUT_PATH}'." >&2
  exit 1
fi
