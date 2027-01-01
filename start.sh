#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ -x "${ROOT_DIR}/.venv/bin/python" ]]; then
  exec "${ROOT_DIR}/.venv/bin/python" "${ROOT_DIR}/scripts/smart_launch.py" "$@"
elif command -v python3 >/dev/null 2>&1; then
  exec python3 "${ROOT_DIR}/scripts/smart_launch.py" "$@"
else
  echo "[ERROR] Python 3.12+ is required. Please install python3 first." >&2
  exit 1
fi
