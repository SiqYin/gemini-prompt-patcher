#!/bin/bash
# control panel - double-click in Finder.
# macOS closes the Terminal window as soon as the script exits, so the `read`
# at the end is what keeps a failure message on screen.
cd "$(dirname "$0")" || exit 1

if ! command -v node >/dev/null 2>&1; then
  echo "[FAIL] Node.js 18+ not found on PATH."
  echo "       Install it from https://nodejs.org or via 'brew install node', then retry."
  read -r -p "Press Return to close..." _
  exit 1
fi

echo "=============================================================="
echo "  gemini-prompt-patcher - control panel"
echo "=============================================================="
echo

node tools/menu.mjs "$@"
code=$?

echo
if [ "$code" -eq 0 ]; then
  echo "[OK]   done."
else
  echo "[FAIL] exit $code - see the output above."
fi
read -r -p "Press Return to close..." _
exit "$code"
