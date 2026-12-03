#!/usr/bin/env bash
set -euo pipefail

URL="${COVE_URL:-http://localhost:4321}"

if [ -d "/Applications/Google Chrome.app" ]; then
  exec open -na "/Applications/Google Chrome.app" --args --app="$URL"
elif [ -d "/Applications/Microsoft Edge.app" ]; then
  exec open -na "/Applications/Microsoft Edge.app" --args --app="$URL"
else
  exec open "$URL"
fi
