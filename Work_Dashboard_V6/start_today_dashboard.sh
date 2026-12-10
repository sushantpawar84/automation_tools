#!/usr/bin/env bash
# ORQESTRA launcher (macOS / Linux) - startup checklist in the terminal
# Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE)
#
# Every requirement is listed with a tick (passed) or a cross (failed). ORQESTRA starts only when everything passed;
# it then opens in the default browser and can be stopped from this terminal.
#   macOS : missing Python can be installed without admin rights; Python packages are installed automatically.
#   Linux : requirements are only checked - the commands to fix them are shown and you confirm with C.
#           A Python install that needs no admin rights is offered too (only when you choose it).
# Any desktop spreadsheet app works: Microsoft Excel, LibreOffice, Apache OpenOffice, Numbers, ONLYOFFICE, Gnumeric, WPS.
#
#   ./start_today_dashboard.sh           startup checklist (macOS: double-click Start_Today_Dashboard.command)
#   ./start_today_dashboard.sh --check   checks only: one tab-separated line per requirement, exit 1 if any failed
# Environment:
#   ORQESTRA_PYTHON_DIR    folder for the no-admin Python (macOS default ~/Library/Application Support/ORQESTRA/Python,
#                          Linux default ~/.local/share/orqestra/python)
#   ORQESTRA_MIN_FREE_GB   free disk space required (default 2)
#   TODAY_DASHBOARD_PORT   port (default 8765);  TODAY_DASHBOARD_NO_BROWSER=1  do not open the browser
#   ORQESTRA_OS, ORQESTRA_INTERACTIVE=1   testing only: pretend to be Darwin / Linux; show the menu without a terminal
cd "$(dirname "$0")" || exit 1
APP="$(pwd)"
# Apps started from the Dock / app menu get a minimal PATH; add the usual Python install locations.
export PATH="/opt/homebrew/bin:/usr/local/bin:/Library/Frameworks/Python.framework/Versions/Current/bin:$HOME/.local/bin:$PATH"

OS="${ORQESTRA_OS:-$(uname -s)}"
PORT="${TODAY_DASHBOARD_PORT:-8765}"
URL="http://127.0.0.1:$PORT"
MIN_FREE_GB="${ORQESTRA_MIN_FREE_GB:-2}"
OPEN_BROWSER=1; [ "${TODAY_DASHBOARD_NO_BROWSER:-}" = 1 ] && OPEN_BROWSER=0
PY_VERSION=3.12.8
PY_BUILD=20241206   # python-build-standalone release (the Python builds used by uv)
if [ "$OS" = Darwin ]; then PY_HOME_DEFAULT="$HOME/Library/Application Support/ORQESTRA/Python"
else PY_HOME_DEFAULT="${XDG_DATA_HOME:-$HOME/.local/share}/orqestra/python"; fi
PY_HOME="${ORQESTRA_PYTHON_DIR:-$PY_HOME_DEFAULT}"
LOG_DIR="${TMPDIR:-/tmp}"; LOG_DIR="${LOG_DIR%/}/orqestra"
CHECK_ONLY=0; [ "${1:-}" = --check ] && CHECK_ONLY=1
INTERACTIVE=0
if [ $CHECK_ONLY = 0 ] && { [ -t 0 ] || [ "${ORQESTRA_INTERACTIVE:-}" = 1 ]; }; then INTERACTIVE=1; fi
if [ -t 1 ] && [ $CHECK_ONLY = 0 ]; then
  GREEN=$'\033[32m'; RED=$'\033[31m'; GOLD=$'\033[33m'; DIM=$'\033[2m'; BOLD=$'\033[1m'; RESET=$'\033[0m'
else
  GREEN=''; RED=''; GOLD=''; DIM=''; BOLD=''; RESET=''
fi
TICK='✔'; CROSS='✘'

PY=""; SERVER_PID=""; ALREADY=0; ATTEMPTED=0; PACKAGE_REPORT=""; LOG=""; SHEETS=""; INSTALL_ERROR=""
IDS=(); NAMES=(); OKS=(); DETAILS=(); FIXES=()

have() { command -v "$1" >/dev/null 2>&1; }
is_mac() { [ "$OS" = Darwin ]; }

ask() {  # prints the answer in lower case; end of input counts as Q
  local answer
  if ! read -r -p "$1" answer; then answer=q; fi
  printf '%s' "$answer" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]'
}

notify() {  # message window when started without a terminal (app icon / Dock), always echoed as well
  echo "$1"
  if is_mac; then osascript -e "display alert \"ORQESTRA\" message \"$1\"" >/dev/null 2>&1
  elif have zenity; then zenity --error --title="ORQESTRA" --text="$1" 2>/dev/null
  elif have notify-send; then notify-send "ORQESTRA" "$1"; fi
}

open_url() {
  if is_mac; then open "$1" >/dev/null 2>&1
  elif have xdg-open; then xdg-open "$1" >/dev/null 2>&1 &
  else echo "  Open $1 in your browser."; fi
}

http_get() {  # http_get URL [seconds]
  if have curl; then curl -fsS --max-time "${2:-3}" "$1" 2>/dev/null
  elif have wget; then wget -qO- -T "${2:-3}" "$1" 2>/dev/null
  else return 1; fi
}

port_open() { (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; }

port_pid() {
  if have lsof; then lsof -nP -t -iTCP:"$PORT" -sTCP:LISTEN 2>/dev/null | head -n 1
  elif have ss; then ss -ltnp "sport = :$PORT" 2>/dev/null | sed -n 's/.*pid=\([0-9]*\).*/\1/p' | head -n 1
  fi
}

record() {  # record ID NAME OK DETAIL [FIX]
  IDS+=("$1"); NAMES+=("$2"); OKS+=("$3"); DETAILS+=("$4"); FIXES+=("${5:-}")
  if [ $CHECK_ONLY = 1 ]; then printf '%s\t%s\t%s\t%s\t%s\n' "$1" "$3" "$2" "$4" "${5:-}"; return; fi
  if [ "$3" = 1 ]; then printf '  %s[%s]%s %-26s %s%s%s\n' "$GREEN" "$TICK" "$RESET" "$2" "$DIM" "$4" "$RESET"
  else printf '  %s[%s]%s %-26s %s%s%s\n' "$RED" "$CROSS" "$RESET" "$2" "$RED" "$4" "$RESET"; fi
}

failed_list() {
  local i out=""
  for ((i = 0; i < ${#IDS[@]}; i++)); do [ "${OKS[$i]}" = 1 ] || out="${out:+$out, }${NAMES[$i]}"; done
  printf '%s' "$out"
}

has_fix() {
  local i
  for ((i = 0; i < ${#IDS[@]}; i++)); do [ "${OKS[$i]}" != 1 ] && [ "${FIXES[$i]}" = "$1" ] && return 0; done
  return 1
}

# ---------------------------------------------------------------------------------------------------------- checks
check_os() {
  case "$OS" in
    Darwin)
      local v major minor; v="$(sw_vers -productVersion 2>/dev/null)"; major="${v%%.*}"; minor="$(printf '%s' "$v" | cut -d. -f2)"
      if [ "${major:-0}" -ge 11 ] 2>/dev/null || { [ "${major:-0}" -eq 10 ] 2>/dev/null && [ "${minor:-0}" -ge 15 ] 2>/dev/null; }; then
        record os "macOS 10.15 or later" 1 "macOS $v"
      else
        record os "macOS 10.15 or later" 0 "macOS ${v:-version unknown} is too old" os
      fi ;;
    Linux)
      local name; name="$(. /etc/os-release 2>/dev/null; printf '%s' "${PRETTY_NAME:-}")"
      record os "Linux" 1 "${name:-Linux $(uname -r)}" ;;
    *) record os "macOS or Linux" 0 "$OS is not supported by this launcher - on Windows use Start_Today_Dashboard.bat" os ;;
  esac
}

check_disk() {
  local name="Free disk space ($MIN_FREE_GB GB)" line kb mount gb
  line="$(df -Pk "$APP" 2>/dev/null | awk 'NR == 2')"
  kb="$(printf '%s' "$line" | awk '{print $4}')"
  mount="$(printf '%s' "$line" | awk '{for (i = 6; i <= NF; i++) printf "%s%s", $i, (i < NF ? " " : "")}')"
  case "$kb" in ''|*[!0-9]*) record disk "$name" 1 "free space could not be read - not checked"; return ;; esac
  gb="$(awk -v k="$kb" 'BEGIN {printf "%.1f", k / 1048576}')"
  if awk -v k="$kb" -v m="$MIN_FREE_GB" 'BEGIN {exit !(k >= m * 1048576)}'; then
    record disk "$name" 1 "$gb GB free on $mount"
  else
    record disk "$name" 0 "$gb GB free on $mount - at least $MIN_FREE_GB GB needed" space
  fi
}

add_sheet() { case ", $SHEETS, " in *", $1, "*) ;; *) SHEETS="${SHEETS:+$SHEETS, }$1" ;; esac; }

find_spreadsheets() {
  SHEETS=""
  if is_mac; then
    local app dir
    for app in "Microsoft Excel" "LibreOffice" "OpenOffice" "Numbers" "ONLYOFFICE"; do
      for dir in /Applications "$HOME/Applications"; do
        if [ -d "$dir/$app.app" ]; then add_sheet "$app"; break; fi
      done
    done
  else
    if have libreoffice || have localc || [ -x /snap/bin/libreoffice ]; then add_sheet "LibreOffice"; fi
    if have flatpak && flatpak info org.libreoffice.LibreOffice >/dev/null 2>&1; then add_sheet "LibreOffice"; fi
    if have openoffice4 || have openoffice || [ -d /opt/openoffice4 ]; then add_sheet "Apache OpenOffice"; fi
    if have soffice && [ -z "$SHEETS" ]; then add_sheet "LibreOffice / OpenOffice"; fi
    if have onlyoffice-desktopeditors || have desktopeditors; then add_sheet "ONLYOFFICE"; fi
    if have gnumeric; then add_sheet "Gnumeric"; fi
    if have wps; then add_sheet "WPS Office"; fi
    if have calligrasheets; then add_sheet "Calligra Sheets"; fi
  fi
}

check_spreadsheet() {
  find_spreadsheets
  if [ -n "$SHEETS" ]; then record spreadsheet "Spreadsheet app" 1 "$SHEETS"
  else record spreadsheet "Spreadsheet app" 0 "none found - Microsoft Excel, LibreOffice or another spreadsheet app is needed" spreadsheet; fi
}

check_python() {
  PY=""
  local candidate path out version exe too_old=""
  for candidate in "$APP/.venv/bin/python" "$PY_HOME/bin/python3" python3 python; do
    case "$candidate" in
      */*) [ -x "$candidate" ] || continue; path="$candidate" ;;
      *) have "$candidate" || continue; path="$(command -v "$candidate")" ;;
    esac
    # On macOS /usr/bin/python3 is only a stub until the Command Line Tools exist; running it opens an installer.
    if is_mac && [ "$path" = /usr/bin/python3 ] && ! xcode-select -p >/dev/null 2>&1; then continue; fi
    out="$("$path" -c 'import sys;print(sys.version.split()[0]);print(sys.executable);sys.exit(sys.version_info<(3,8))' 2>/dev/null)"
    local code=$?
    version="$(printf '%s\n' "$out" | sed -n 1p)"; exe="$(printf '%s\n' "$out" | sed -n 2p)"
    [ -n "$version" ] || continue
    if [ $code = 0 ]; then PY="${exe:-$path}"; break; fi
    [ -n "$too_old" ] || too_old="$version"
  done
  if [ -n "$PY" ]; then record python "Python 3.8 or newer" 1 "Python $version - $PY"
  elif [ -n "$too_old" ]; then record python "Python 3.8 or newer" 0 "Python $too_old is too old" python
  else record python "Python 3.8 or newer" 0 "not installed" python; fi
}

own_python() { case "$PY" in "$PY_HOME"/*) return 0 ;; esac; return 1; }

check_packages() {
  local name="Python packages" install="" out code missing
  if [ -z "$PY" ]; then record packages "$name" 0 "waiting for Python"; return; fi
  # macOS installs missing packages automatically; on Linux only into ORQESTRA's own Python.
  if [ $CHECK_ONLY = 0 ] && { is_mac || own_python; }; then install=--install; fi
  out="$("$PY" scripts/check_prerequisites.py $install 2>&1)"; code=$?
  if [ $code = 0 ]; then record packages "$name" 1 "openpyxl and file dialogs ready"; return; fi
  PACKAGE_REPORT="$out"
  missing="$(printf '%s\n' "$out" | sed -n 's/^\[MISSING\] *//p' | sed 's/ - .*//' | tr '\n' ',' | sed 's/,$//; s/,/, /g')"
  [ -n "$missing" ] || missing="check failed: $(printf '%s\n' "$out" | tail -n 1)"
  record packages "$name" 0 "missing: $missing" packages
}

check_files() {
  local file missing=""
  for file in today_dashboard.py dashboard/server.py static/index.html requirements.txt scripts/check_prerequisites.py; do
    [ -e "$file" ] || missing="${missing:+$missing, }$file"
  done
  if [ -n "$missing" ]; then record files "Application files" 0 "missing: $missing" files; return; fi
  if (: > .orqestra_write_test) 2>/dev/null; then rm -f .orqestra_write_test; record files "Application files" 1 "complete and writable"
  else record files "Application files" 0 "the ORQESTRA folder is read-only" files; fi
}

check_port() {
  local name="Port $PORT" pid owner
  if ! port_open; then record port "$name" 1 "free"; return; fi
  if http_get "$URL/api/config" | grep -q '"configured"'; then
    SERVER_PID="$(port_pid)"; ALREADY=1
    record port "$name" 1 "ORQESTRA is already running${SERVER_PID:+ (process $SERVER_PID)}"; return
  fi
  pid="$(port_pid)"; [ -n "$pid" ] && owner="$(ps -p "$pid" -o comm= 2>/dev/null)"
  record port "$name" 0 "in use${owner:+ by $owner}${pid:+ (process $pid)}" port
}

run_checks() {
  IDS=(); NAMES=(); OKS=(); DETAILS=(); FIXES=(); SERVER_PID=""; ALREADY=0; PACKAGE_REPORT=""
  check_os; check_disk; check_spreadsheet; check_python; check_packages; check_files; check_port
}

# ---------------------------------------------------------------------------------------------------------- fixes
hint() {
  case "$1" in
    os) echo "ORQESTRA needs macOS 10.15 (Catalina) or later." ;;
    disk) if is_mac; then echo "Choose D to open Storage settings, free at least $MIN_FREE_GB GB, then choose C."
          else echo "Choose D to see what uses the space, free at least $MIN_FREE_GB GB, then choose C."; fi ;;
    spreadsheet) if is_mac; then echo "Choose S to get LibreOffice (free) - or install Microsoft Excel - then choose C."
                 else echo "Choose S to see how to install LibreOffice or another spreadsheet app, install it, then choose C."; fi ;;
    python) echo "Choose P: Python $PY_VERSION is installed into $PY_HOME and added to your PATH - no admin rights needed." ;;
    packages) if is_mac; then echo "Packages install automatically: check the internet connection and choose C - or choose P to use ORQESTRA's own Python."
              else echo "Install them with the commands below and choose C - or choose P to install ORQESTRA's own Python (no admin), which includes them."; fi ;;
    files) echo "Copy the complete ORQESTRA folder to a folder you own, then start it again." ;;
    port) echo "Close the program that uses port $PORT, then choose C." ;;
  esac
}

get_spreadsheet() {
  if is_mac; then
    open "https://www.libreoffice.org/download/download-libreoffice/" >/dev/null 2>&1
    echo "  The LibreOffice download page is open in your browser. Install LibreOffice (free) - or Microsoft Excel"
    echo "  from office.com, or Numbers from the App Store - then choose C."
  else
    echo "  Install one spreadsheet app, then choose C. For example:"
    echo "    Ubuntu / Debian / Mint : sudo apt install libreoffice-calc"
    echo "    Fedora / RHEL          : sudo dnf install libreoffice-calc"
    echo "    openSUSE               : sudo zypper install libreoffice-calc"
    echo "    Arch / Manjaro         : sudo pacman -S libreoffice-fresh"
    echo "    No admin rights        : flatpak install --user flathub org.libreoffice.LibreOffice"
    echo "  Apache OpenOffice, ONLYOFFICE, Gnumeric and WPS Office work too."
  fi
}

free_space() {
  local mount; mount="$(df -Pk "$APP" 2>/dev/null | awk 'NR == 2 {print $6}')"
  if is_mac; then
    open "x-apple.systempreferences:com.apple.settings.Storage" >/dev/null 2>&1 || open -b com.apple.systempreferences >/dev/null 2>&1
    echo "  Storage settings are open: empty the Bin and remove large files you no longer need,"
    echo "  until at least $MIN_FREE_GB GB is free on $mount, then choose C."
  else
    echo "  Largest folders in your home folder:"
    du -xsh "$HOME"/* "$HOME"/.cache "$HOME"/.local/share/Trash 2>/dev/null | sort -rh 2>/dev/null | head -n 8 | sed 's/^/    /'
    echo "  Empty the Trash, clear ~/.cache and delete files you no longer need until at least $MIN_FREE_GB GB is free"
    echo "  on $mount, then choose C."
  fi
}

add_to_profiles() {  # add_to_profiles FOLDER - puts FOLDER on the PATH of new terminals
  local line="export PATH=\"$1:\$PATH\"  # added by ORQESTRA" profile
  local profiles
  if is_mac; then profiles=("$HOME/.zprofile" "$HOME/.bash_profile"); else profiles=("$HOME/.profile" "$HOME/.bashrc"); fi
  for profile in "${profiles[@]}"; do
    # The first file is the default shell's profile and is created when missing; the second only when it exists.
    [ "$profile" = "${profiles[0]}" ] || [ -e "$profile" ] || continue
    grep -qF "$1" "$profile" 2>/dev/null && continue
    printf '\n%s\n' "$line" >> "$profile"
  done
}

py_install() {
  local arch plat file url tmp
  case "$(uname -m)" in
    x86_64|amd64) arch=x86_64 ;;
    arm64|aarch64) arch=aarch64 ;;
    *) INSTALL_ERROR="no portable Python for this processor ($(uname -m))"; return 1 ;;
  esac
  if is_mac; then plat=apple-darwin
  else
    if ldd --version 2>&1 | grep -qi musl; then INSTALL_ERROR="this Linux uses musl (e.g. Alpine) - install Python with your package manager"; return 1; fi
    plat=unknown-linux-gnu
  fi
  file="cpython-$PY_VERSION+$PY_BUILD-$arch-$plat-install_only.tar.gz"
  url="https://github.com/astral-sh/python-build-standalone/releases/download/$PY_BUILD/$file"
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/orqestra-python.XXXXXX")" || { INSTALL_ERROR="could not create a temporary folder"; return 1; }
  echo "  1/4 Downloading $file"
  if have curl; then curl -fL --progress-bar -o "$tmp/$file" "$url"
  elif have wget; then wget -q --show-progress -O "$tmp/$file" "$url"
  else INSTALL_ERROR="neither curl nor wget is installed"; rm -rf "$tmp"; return 1; fi
  [ $? = 0 ] && [ -s "$tmp/$file" ] || { INSTALL_ERROR="download failed: $url"; rm -rf "$tmp"; return 1; }
  echo "  2/4 Unpacking into $PY_HOME"
  if [ -e "$PY_HOME" ]; then
    if [ -x "$PY_HOME/bin/python3" ] || [ -z "$(ls -A "$PY_HOME" 2>/dev/null)" ]; then rm -rf "$PY_HOME"
    else INSTALL_ERROR="$PY_HOME is not empty - choose an empty folder with ORQESTRA_PYTHON_DIR"; rm -rf "$tmp"; return 1; fi
  fi
  if ! tar -xzf "$tmp/$file" -C "$tmp" || ! mkdir -p "$(dirname "$PY_HOME")" || ! mv "$tmp/python" "$PY_HOME"; then
    INSTALL_ERROR="the download could not be unpacked into $PY_HOME"; rm -rf "$tmp"; return 1
  fi
  rm -rf "$tmp"
  is_mac && xattr -dr com.apple.quarantine "$PY_HOME" 2>/dev/null
  local py="$PY_HOME/bin/python3"
  echo "  3/4 Installing the Python packages"
  "$py" -m pip --version >/dev/null 2>&1 || "$py" -m ensurepip --upgrade >/dev/null 2>&1
  if ! "$py" -m pip install --disable-pip-version-check --no-warn-script-location -q -r requirements.txt; then
    INSTALL_ERROR="the Python packages could not be installed"; return 1
  fi
  echo "  4/4 Adding $PY_HOME/bin to your PATH"
  add_to_profiles "$PY_HOME/bin"
  export PATH="$PY_HOME/bin:$PATH"
}

install_python() {
  echo
  echo "  ORQESTRA will download Python $PY_VERSION (about 70 MB) from GitHub (python-build-standalone,"
  echo "  the Python builds used by uv) and set it up WITHOUT admin rights:"
  echo "    1. Unpack it into $PY_HOME"
  echo "    2. Install the Python packages ORQESTRA needs"
  echo "    3. Add $PY_HOME/bin to your PATH (shell profile)"
  if [ "$(ask "  Continue? [y/N] ")" != y ]; then echo "  Python was not installed."; return 1; fi
  echo
  if ! py_install; then
    printf '  %s[%s]%s %s\n' "$RED" "$CROSS" "$RESET" "$INSTALL_ERROR"
    echo "  Python could not be installed automatically. Check the internet connection or proxy, or install Python 3.8+"
    if is_mac; then echo "  from https://www.python.org/downloads/macos/ (or: brew install python python-tk), then choose C."
    else echo "  with your package manager (e.g. sudo apt install python3 python3-pip python3-tk), then choose C."; fi
    return 1
  fi
  printf '  %s[%s]%s Python %s is ready - checking again...\n' "$GREEN" "$TICK" "$RESET" "$PY_VERSION"
  sleep 1
}

# ---------------------------------------------------------------------------------------------------------- server
start_server() {
  mkdir -p "$LOG_DIR"
  find "$LOG_DIR" -name 'server_*.log' -mtime +7 -exec rm -f {} + 2>/dev/null
  LOG="$LOG_DIR/server_$(date +%Y%m%d_%H%M%S).log"
  echo "  Starting ORQESTRA..."
  # nohup: ORQESTRA keeps running if this terminal is closed; this script opens the browser once the server answers.
  TODAY_DASHBOARD_NO_BROWSER=1 nohup "$PY" today_dashboard.py > "$LOG" 2>&1 &
  SERVER_PID=$!
  local i
  for ((i = 0; i < 90; i++)); do
    http_get "$URL/" 2 >/dev/null && break
    kill -0 "$SERVER_PID" 2>/dev/null || break
    sleep 0.5
  done
  if http_get "$URL/" 2 >/dev/null; then
    record server "ORQESTRA server" 1 "running at $URL (process $SERVER_PID)"
    [ $OPEN_BROWSER = 1 ] && open_url "$URL"
    return 0
  fi
  kill "$SERVER_PID" 2>/dev/null
  SERVER_PID=""
  local why; why="$(grep -v '^[[:space:]]*$' "$LOG" 2>/dev/null | tail -n 1)"
  record server "ORQESTRA server" 0 "did not start: ${why:-it did not answer within 45 seconds}"
  return 1
}

stop_server() {
  if [ -z "$SERVER_PID" ]; then
    echo "  The ORQESTRA process could not be identified. Stop it with:  kill \$(lsof -t -iTCP:$PORT -sTCP:LISTEN)"
    return 1
  fi
  kill "$SERVER_PID" 2>/dev/null
  local i
  for ((i = 0; i < 20; i++)); do kill -0 "$SERVER_PID" 2>/dev/null || break; sleep 0.5; done
  kill -0 "$SERVER_PID" 2>/dev/null && kill -9 "$SERVER_PID" 2>/dev/null
  SERVER_PID=""
  printf '  %s[%s]%s ORQESTRA server stopped\n' "$GREEN" "$TICK" "$RESET"
}

# ---------------------------------------------------------------------------------------------------------- menus
banner() {
  printf '\n  %sORQESTRA%s  %sOrchestrate Your Work. Own Your Outcomes.%s\n' "$BOLD" "$RESET" "$GOLD" "$RESET"
  printf '  %sStartup checklist  -  %s%s\n\n' "$DIM" "$APP" "$RESET"
}

fail_menu() {  # returns to check again; exits on Q
  local i
  echo
  for ((i = 0; i < ${#IDS[@]}; i++)); do
    [ "${OKS[$i]}" = 1 ] || printf '  %s->%s %s\n' "$GOLD" "$RESET" "$(hint "${IDS[$i]}")"
  done
  [ -n "$PACKAGE_REPORT" ] && printf '%s\n' "$PACKAGE_REPORT" | grep '^\[MISSING\]' | sed 's/^/       /'
  echo
  if [ $ATTEMPTED = 1 ]; then
    printf '  %s%sStartup failed.%s Still missing: %s. ORQESTRA cannot start until every requirement is ticked.\a\n' \
      "$RED" "$BOLD" "$RESET" "$(failed_list)"
  else
    printf '  %sAction needed:%s fix the items marked %s, then choose C.\n' "$GOLD" "$RESET" "$CROSS"
  fi
  ATTEMPTED=1
  while true; do
    echo
    if has_fix python || has_fix packages; then echo "   [P] Install Python $PY_VERSION (no admin rights needed)"; fi
    if has_fix spreadsheet; then
      if is_mac; then echo "   [S] Install a spreadsheet app (LibreOffice is free; Excel and Numbers work too)"
      else echo "   [S] Show how to install a spreadsheet app"; fi
    fi
    if has_fix space; then
      if is_mac; then echo "   [D] Free up disk space (opens Storage settings)"
      else echo "   [D] Free up disk space (shows what uses the space)"; fi
    fi
    echo "   [C] Continue - check again"
    echo "   [Q] Close"
    case "$(ask "  Choose: ")" in
      p) if has_fix python || has_fix packages; then install_python && return; fi ;;
      s) has_fix spreadsheet && get_spreadsheet ;;
      d) has_fix space && free_space ;;
      c) return ;;
      q) echo "  ORQESTRA was not started."; exit 1 ;;
      *) echo "  Please choose one of the letters shown." ;;
    esac
  done
}

close_prompt() {
  echo
  echo "  ORQESTRA is still running."
  echo "   [Y] Stop the server and close"
  echo "   [N] Keep ORQESTRA running in the background and close"
  echo "   [C] Cancel - stay here"
  case "$(ask "  Choose: ")" in
    y) stop_server; exit 0 ;;
    n) echo "  ORQESTRA keeps running at $URL. Start this launcher again to stop it."; exit 0 ;;
  esac
}

running_menu() {  # returns after Stop server + Start again; exits on Close
  local browser=""; [ $OPEN_BROWSER = 1 ] && browser=" and is open in your default browser"
  printf '\n  %s%sApplication started.%s ORQESTRA is running at %s%s.\n' "$GREEN" "$BOLD" "$RESET" "$URL" "$browser"
  trap 'echo; stop_server; exit 0' INT
  while true; do
    echo
    echo "   [S] Stop server"
    echo "   [O] Open in browser"
    echo "   [Q] Close"
    case "$(ask "  Choose: ")" in
      s) stop_server; trap - INT; break ;;
      o) open_url "$URL" ;;
      q) close_prompt ;;
      *) echo "  Please choose one of the letters shown." ;;
    esac
  done
  echo "  Server stopped. ORQESTRA is no longer running."
  while true; do
    echo
    echo "   [R] Start again"
    echo "   [Q] Close"
    case "$(ask "  Choose: ")" in
      r) ATTEMPTED=0; return ;;
      q) exit 0 ;;
      *) echo "  Please choose one of the letters shown." ;;
    esac
  done
}

server_failed_menu() {
  printf '\n  %s%sStartup failed:%s the ORQESTRA server did not start. Details: %s\a\n' "$RED" "$BOLD" "$RESET" "$LOG"
  while true; do
    echo
    echo "   [C] Try again"
    echo "   [Q] Close"
    case "$(ask "  Choose: ")" in
      c) return ;;
      q) exit 1 ;;
      *) echo "  Please choose one of the letters shown." ;;
    esac
  done
}

# ---------------------------------------------------------------------------------------------------------- main
if [ $CHECK_ONLY = 1 ]; then
  run_checks
  [ -z "$(failed_list)" ]
  exit $?
fi

if [ $INTERACTIVE = 0 ]; then  # started from an icon without a terminal: no questions possible
  banner; run_checks
  if [ -n "$(failed_list)" ]; then
    notify "Startup failed. Missing: $(failed_list). Open a terminal and run ./start_today_dashboard.sh in $APP to fix them."
    exit 1
  fi
  if [ $ALREADY = 1 ]; then [ $OPEN_BROWSER = 1 ] && open_url "$URL"; exit 0; fi
  start_server || { notify "Startup failed: the ORQESTRA server did not start. Details: $LOG"; exit 1; }
  echo "Application started. ORQESTRA is running at $URL (log: $LOG)"
  exit 0
fi

while true; do
  banner
  run_checks
  if [ -n "$(failed_list)" ]; then fail_menu; continue; fi
  if [ $ALREADY = 1 ]; then
    echo
    echo "  ORQESTRA was already running - opening it in your browser."
    [ $OPEN_BROWSER = 1 ] && open_url "$URL"
    running_menu; continue
  fi
  if start_server; then running_menu; else server_failed_menu; fi
done
