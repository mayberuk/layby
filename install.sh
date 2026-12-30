#!/bin/sh

install_layby() (
  set -eu
  umask 077

  fail() {
    printf 'Layby: %s\n' "$*" >&2
    exit 1
  }

  release=$1
  case "$(uname -s):$(uname -m)" in
    Darwin:arm64) asset=layby-helper-macos-arm64 ;;
    Darwin:x86_64) asset=layby-helper-macos-x64 ;;
    Linux:x86_64) asset=layby-helper-linux-x64 ;;
    *) fail 'This system is not supported. Use macOS or 64-bit Intel or AMD Linux.' ;;
  esac
  case "$release" in
    https://github.com/mayberuk/layby/releases/download/*|file://*) ;;
    *) fail 'Get install.sh from a Layby release.' ;;
  esac

  directory="${HOME:?Set HOME to your home folder.}/.layby"
  program="$directory/layby-helper"
  work="$directory/.install"
  mkdir -p "$directory"
  if ! mkdir "$work"; then
    if [ -d "$work" ]; then
      fail "Could not reserve $work. If no install is running, delete that folder and try again. Keep a copy of any previous helper saved in it before deleting it."
    fi
    fail "Could not reserve $work for this install."
  fi

  replacing=no
  trap '
    trap - 0
    trap "" HUP INT TERM
    if [ "$replacing" = yes ] && [ ! -e "$work/helper" ]; then
      if [ -e "$work/previous" ] || [ -L "$work/previous" ]; then
        mv -f "$work/previous" "$program" ||
          fail "Could not restore the previous helper. It is saved at $work/previous."
      else
        rm -f "$program"
      fi
    fi
    rm -rf "$work"
  ' 0
  trap 'exit 1' HUP INT TERM

  download() {
    curl -q -fsSL --proto '=https,file' --proto-redir '=https' --output "$2" -- "$release/$1"
  }

  download "$asset.sha256" "$work/checksum" || fail 'Could not download the checksum.'
  download "$asset" "$work/helper" || fail 'Could not download the helper.'
  read -r expected name < "$work/checksum" || fail 'Could not read the checksum.'
  if command -v sha256sum >/dev/null 2>&1; then
    digest=$(sha256sum < "$work/helper")
  else
    digest=$(shasum -a 256 < "$work/helper")
  fi
  if [ "$name" != "$asset" ] || [ "$expected" != "${digest%% *}" ]; then
    fail 'The downloaded helper did not match its SHA-256 checksum.'
  fi
  chmod 700 "$work/helper"

  if [ -d "$program" ]; then
    fail "$program is a directory."
  elif [ -L "$program" ]; then
    cp -P "$program" "$work/previous"
  elif [ -e "$program" ]; then
    [ -f "$program" ] || fail "$program is not a file."
    ln "$program" "$work/previous"
  fi

  replacing=yes
  mv -f "$work/helper" "$program"
  "$program" install || fail 'Could not register the helper with your browser.'
  replacing=no
)

# The last line must be complete before a piped download can start the install.
install_layby '@LAYBY_RELEASE_URL@'
