#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NATIVE_DIR="${ROOT_DIR}/native"

echo "==> Preparing upstream TinyTranslate & TinyASR crates..."

TR_SRC="${NATIVE_DIR}/tinytranslate-src"
if [[ ! -d "${TR_SRC}" ]]; then
  git clone --depth 1 --filter=blob:none --sparse https://github.com/dkaraush/tinytranslate.git "${TR_SRC}"
  (cd "${TR_SRC}" && git sparse-checkout set src)
fi

ASR_SRC="${NATIVE_DIR}/tinyasr-src"
if [[ ! -d "${ASR_SRC}" ]]; then
  git clone --depth 1 https://github.com/dkaraush/tinyasr.git "${ASR_SRC}"
fi

echo "==> Building tinytranslate-cli (release)..."
(cd "${NATIVE_DIR}/tinytranslate-cli" && cargo build --release)

echo "==> Building tinyasr-cli (release)..."
(cd "${NATIVE_DIR}/tinyasr-cli" && cargo build --release)

echo "==> Done! Native binaries are ready."
