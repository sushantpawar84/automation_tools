#!/usr/bin/env bash
# Today Work Dashboard launcher (Linux / macOS)
# Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE)
cd "$(dirname "$0")" || exit 1
# Apps started from the Dock / app menu get a minimal PATH; add the usual Python install locations.
export PATH="/opt/homebrew/bin:/usr/local/bin:/Library/Frameworks/Python.framework/Versions/Current/bin:$HOME/.local/bin:$PATH"

PY=""
for c in python3 python; do
  if command -v "$c" >/dev/null 2>&1 && "$c" -c 'import sys; sys.exit(sys.version_info < (3,8))' 2>/dev/null; then PY="$c"; break; fi
done
# Prefer the app's own virtual environment when it exists (see docs/user-guide/SETUP_README.txt, Linux notes).
[ -x ".venv/bin/python" ] && PY=".venv/bin/python"

notify() {  # show the message in a window when started from an icon, otherwise in the terminal
  echo "$1"
  if [ "$(uname)" = "Darwin" ]; then osascript -e "display alert \"Today Work Dashboard\" message \"$1\"" >/dev/null 2>&1
  elif command -v zenity >/dev/null 2>&1; then zenity --error --title="Today Work Dashboard" --text="$1" 2>/dev/null
  elif command -v notify-send >/dev/null 2>&1; then notify-send "Today Work Dashboard" "$1"; fi
}

if [ -z "$PY" ]; then
  notify "Python 3.8 or newer is required but was not found. See docs/user-guide/SETUP_README.txt (step 1) for install instructions."
  exit 1
fi

if ! "$PY" scripts/check_prerequisites.py --install > /tmp/today_dashboard_check.log 2>&1; then
  cat /tmp/today_dashboard_check.log
  notify "Some prerequisites are missing. Run:  $PY scripts/check_prerequisites.py  in $(pwd) for details."
  exit 1
fi

# Run in the background so the terminal / icon launch returns immediately; output goes to a log file.
nohup "$PY" today_dashboard.py > /tmp/today_dashboard.log 2>&1 &
echo "Today Work Dashboard started: http://127.0.0.1:8765  (log: /tmp/today_dashboard.log)"
