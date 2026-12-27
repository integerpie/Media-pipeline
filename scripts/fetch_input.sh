#!/usr/bin/env bash
set -euo pipefail

URL="${1:-}"
DEST_DIR="${2:-input}"
mkdir -p "${DEST_DIR}"

if [ -z "${URL}" ]; then
  exit 0
fi

if [[ "${URL}" != http://* && "${URL}" != https://* ]]; then
  echo "Only http:// and https:// URLs are supported." >&2
  exit 1
fi


FILENAME="$(basename "${URL%%?*}")"
if [ -z "${FILENAME}" ] || [ "${FILENAME}" = "/" ]; then
  FILENAME="remote_media_$(date +%s).mp4"
fi

echo "Downloading via curl: ${URL} -> ${DEST_DIR}/${FILENAME}"
curl -fSL --retry 3 -o "${DEST_DIR}/${FILENAME}" "${URL}"
