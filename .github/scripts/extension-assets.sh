#!/bin/sh
set -eu

version=$1
directory=$2

set -- extension/.output/*-chrome.zip
if [ "$#" -ne 1 ] || [ ! -s "$1" ]; then
  echo "Expected one extension zip in extension/.output, got: $*" >&2
  exit 1
fi

mkdir -p "$directory"
# The README links to the fixed name, so releases/latest/download keeps working.
cp "$1" "$directory/layby-chrome.zip"
cp "$1" "$directory/layby-$version-chrome.zip"
cd "$directory"
sha256sum "layby-$version-chrome.zip" > "layby-$version-chrome.zip.sha256"
