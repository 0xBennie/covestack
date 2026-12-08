#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUILT_APP="$ROOT_DIR/src-tauri/target/release/bundle/macos/CoveStack.app"

OPEN_APP=1
SKIP_BUILD=0
INSTALL_DIR=""

usage() {
  cat <<'EOF'
Usage: ./scripts/install-macos-app.sh [options]

Build and install CoveStack.app on macOS.

Options:
  --no-open       Install without launching CoveStack.app
  --skip-build    Skip npm install and tauri build, install existing bundle
  --dir <path>    Install into a custom directory (default: /Applications or ~/Applications)
  -h, --help      Show this help message
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --no-open)
      OPEN_APP=0
      shift
      ;;
    --skip-build)
      SKIP_BUILD=1
      shift
      ;;
    --dir)
      if [ $# -lt 2 ] || [ -z "${2:-}" ]; then
        echo "Error: --dir requires a directory path." >&2
        usage >&2
        exit 1
      fi
      INSTALL_DIR="$2"
      shift 2
      ;;
    --dir=*)
      INSTALL_DIR="${1#--dir=}"
      if [ -z "$INSTALL_DIR" ]; then
        echo "Error: --dir requires a directory path." >&2
        usage >&2
        exit 1
      fi
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Error: Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if [ "$(uname -s)" != "Darwin" ]; then
  echo "Error: This installer only supports macOS (Darwin)." >&2
  exit 1
fi

setup_path() {
  if [ -f "$HOME/.cargo/env" ]; then
    # shellcheck disable=SC1091
    . "$HOME/.cargo/env"
  elif [ -d "$HOME/.cargo/bin" ]; then
    case ":$PATH:" in
      *":$HOME/.cargo/bin:"*) ;;
      *) PATH="$HOME/.cargo/bin:$PATH" ;;
    esac
  fi

  for dir in /opt/homebrew/bin /usr/local/bin; do
    if [ -d "$dir" ]; then
      case ":$PATH:" in
        *":$dir:"*) ;;
        *) PATH="$PATH:$dir" ;;
      esac
    fi
  done

  if ! command -v node >/dev/null 2>&1 && [ -d "$HOME/.nvm/versions/node" ]; then
    local latest_node_bin=""
    local d
    for d in "$HOME/.nvm/versions/node"/*/bin; do
      if [ -x "$d/node" ]; then
        latest_node_bin="$d"
      fi
    done
    if [ -n "$latest_node_bin" ]; then
      PATH="$latest_node_bin:$PATH"
    fi
  fi

  export PATH
}

setup_path

if [ "$SKIP_BUILD" -eq 0 ]; then
  if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
    echo "Error: Node.js and npm are required. Install with Homebrew (brew install node) or from https://nodejs.org." >&2
    exit 1
  fi

  if ! xcode-select -p >/dev/null 2>&1; then
    echo "Error: Xcode Command Line Tools are required. Run 'xcode-select --install' first." >&2
    exit 1
  fi

  if ! command -v cargo >/dev/null 2>&1 || ! command -v rustc >/dev/null 2>&1; then
    echo "Error: Rust toolchain (cargo/rustc) not found." >&2
    echo "Install it via: curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh" >&2
    echo "Then restart your terminal or run 'source \"\$HOME/.cargo/env\"' and re-run this script." >&2
    exit 1
  fi

  cd "$ROOT_DIR"

  if [ ! -d "$ROOT_DIR/node_modules" ] || [ "$ROOT_DIR/package-lock.json" -nt "$ROOT_DIR/node_modules/.package-lock.json" ]; then
    echo "Installing npm dependencies..."
    npm install
  fi

  echo "Building CoveStack.app..."
  npm run tauri:build
fi

if [ ! -d "$BUILT_APP" ]; then
  echo "Error: Built app not found at $BUILT_APP" >&2
  echo "Run without --skip-build to build CoveStack.app first." >&2
  exit 1
fi

if [ -z "$INSTALL_DIR" ]; then
  if [ -w /Applications ]; then
    INSTALL_DIR="/Applications"
  else
    INSTALL_DIR="$HOME/Applications"
  fi
fi

mkdir -p "$INSTALL_DIR"
TARGET_APP="$INSTALL_DIR/CoveStack.app"

if [ -d "$TARGET_APP" ] && pgrep -x CoveStack >/dev/null 2>&1; then
  echo "Closing running CoveStack..."
  osascript -e 'tell application "CoveStack" to quit' >/dev/null 2>&1 || true
  sleep 1
  if pgrep -x CoveStack >/dev/null 2>&1; then
    pkill -x CoveStack >/dev/null 2>&1 || true
    sleep 0.5
  fi
fi

echo "Installing CoveStack.app to $TARGET_APP..."
rm -rf "$TARGET_APP"
ditto "$BUILT_APP" "$TARGET_APP"
xattr -dr com.apple.quarantine "$TARGET_APP" 2>/dev/null || true

if [ "$OPEN_APP" -eq 1 ]; then
  open "$TARGET_APP"
fi

echo ""
echo "Installed CoveStack.app to: $TARGET_APP"
echo "Reopen later via Spotlight, 应用程序, or: open \"$TARGET_APP\""
echo "Note: Do not delete or move $ROOT_DIR — CoveStack.app launches the local Daemon from this repo."
