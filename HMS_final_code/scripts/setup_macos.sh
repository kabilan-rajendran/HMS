#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_ROOT"

log() { printf "\n==> %s\n" "$*"; }
warn() { printf "\n[warn] %s\n" "$*"; }
die() { printf "\n[error] %s\n" "$*"; exit 1; }

if [[ "$(uname -s)" != "Darwin" ]]; then
  die "This script is for macOS. For other OSes, install Node 20+ and run npm install in api/ and web/."
fi

log "Checking Command Line Tools (git) availability..."
if ! command -v git >/dev/null 2>&1; then
  warn "Apple Command Line Tools not found. A GUI prompt may appear."
  xcode-select --install || true
  echo "After installation completes, re-run this script."
  exit 1
fi

log "Ensuring Homebrew is installed..."
if ! command -v brew >/dev/null 2>&1; then
  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
fi

# Load Homebrew into this shell
if [[ -x "/opt/homebrew/bin/brew" ]]; then
  eval "$(/opt/homebrew/bin/brew shellenv)"
elif [[ -x "/usr/local/bin/brew" ]]; then
  eval "$(/usr/local/bin/brew shellenv)"
else
  die "Homebrew installation not found on expected paths. Please restart Terminal and re-run."
fi

log "Installing Node.js 20 via Homebrew..."
brew install node@20 || true
brew link --overwrite --force node@20 || true

log "Verifying Node/npm..."
command -v node >/dev/null 2>&1 || die "node not found on PATH after install"
command -v npm >/dev/null 2>&1 || die "npm not found on PATH after install"
node -v
npm -v

log "Installing API dependencies..."
pushd "$REPO_ROOT/api" >/dev/null
npm install
popd >/dev/null

log "Installing Web dependencies..."
pushd "$REPO_ROOT/web" >/dev/null
npm install
popd >/dev/null

log "Copying .env files from templates if missing..."
if [[ -f "$REPO_ROOT/HMS_Student_Dev_Kit/templates/api.env.example" && ! -f "$REPO_ROOT/api/.env" ]]; then
  cp "$REPO_ROOT/HMS_Student_Dev_Kit/templates/api.env.example" "$REPO_ROOT/api/.env"
fi
if [[ -f "$REPO_ROOT/HMS_Student_Dev_Kit/templates/web.env.example" && ! -f "$REPO_ROOT/web/.env" ]]; then
  cp "$REPO_ROOT/HMS_Student_Dev_Kit/templates/web.env.example" "$REPO_ROOT/web/.env"
fi

log "All set! Next steps:"
cat <<'EOS'

API:
  cd api
  npm run dev   # then GET http://localhost:4000/healthz

Web:
  cd web
  npm run dev   # opens http://localhost:5173

EOS





