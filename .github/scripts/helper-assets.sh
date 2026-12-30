#!/bin/sh
set -eu

case "$1" in
  binary)
    directory=$2
    asset=$3
    mkdir -p "$directory"
    cp helper/dist/layby-helper "$directory/$asset"
    cd "$directory"
    if command -v sha256sum >/dev/null 2>&1; then
      sha256sum "$asset" > "$asset.sha256"
    else
      shasum -a 256 "$asset" > "$asset.sha256"
    fi
    ;;
  installer)
    node - "$2" "$3" <<'JS'
    const { mkdirSync, readFileSync, writeFileSync } = require("node:fs");
    const { join } = require("node:path");
    const [, , directory, url] = process.argv;
    const source = readFileSync("install.sh", "utf8");
    const installer = source.replace("@LAYBY_RELEASE_URL@", () => url);
    if (installer === source) throw new Error("Missing release URL placeholder in install.sh");
    mkdirSync(directory, { recursive: true });
    // End at the call's closing quote so every truncated prefix leaves the call incomplete.
    writeFileSync(join(directory, "install.sh"), installer.trimEnd());
JS
    ;;
  *) exit 2 ;;
esac
