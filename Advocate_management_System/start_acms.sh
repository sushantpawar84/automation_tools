#!/usr/bin/env bash
# ACMS launcher (macOS / Linux) - startup checklist in the terminal
# Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE)
# Checks every requirement and starts ACMS only when everything is ready. When Python is missing, macOS offers to
# download the official installer from python.org (signature verified) and install it; Linux shows the package-manager
# command. A failed package check offers to install requirements.txt with pip.
#
#   ./start_acms.sh           startup checklist (macOS: double-click Start_ACMS.command)
#   ./start_acms.sh --check   checks only: one tab-separated line per requirement, exit 1 if any failed
#   ./start_acms.sh --python-installer-info   macOS: the python.org installer that [P] would use (url<TAB>file)
# Environment:
#   ACMS_MIN_FREE_GB   free disk space required (default 2)
#   ACMS_PYTHON_VERSION   python.org version installed by [P] (default 3.12.10)
#   TODAY_DASHBOARD_PORT   port (default 8765);  TODAY_DASHBOARD_NO_BROWSER=1  do not open the browser
#   ACMS_OS, ACMS_INTERACTIVE=1   testing only: pretend to be Darwin / Linux; show the menu without a terminal
cd "$(dirname "$0")" || exit 1
APP="$(pwd)"
# Apps started from the Dock / app menu get a minimal PATH; add the usual Python install locations.
export PATH="/opt/homebrew/bin:/usr/local/bin:/Library/Frameworks/Python.framework/Versions/Current/bin:$HOME/.local/bin:$PATH"

OS="${ACMS_OS:-$(uname -s)}"
PORT="${TODAY_DASHBOARD_PORT:-8765}"
URL="http://127.0.0.1:$PORT"
MIN_FREE_GB="${ACMS_MIN_FREE_GB:-2}"
PY_VERSION="${ACMS_PYTHON_VERSION:-3.12.10}"
OPEN_BROWSER=1; [ "${TODAY_DASHBOARD_NO_BROWSER:-}" = 1 ] && OPEN_BROWSER=0
LOG_DIR="${TMPDIR:-/tmp}"; LOG_DIR="${LOG_DIR%/}/acms"
CHECK_ONLY=0; [ "${1:-}" = --check ] && CHECK_ONLY=1
INTERACTIVE=0
if [ $CHECK_ONLY = 0 ] && { [ -t 0 ] || [ "${ACMS_INTERACTIVE:-}" = 1 ]; }; then INTERACTIVE=1; fi
if [ -t 1 ] && [ $CHECK_ONLY = 0 ]; then
  GREEN=$'\033[32m'; RED=$'\033[31m'; GOLD=$'\033[33m'; DIM=$'\033[2m'; BOLD=$'\033[1m'; RESET=$'\033[0m'
else
  GREEN=''; RED=''; GOLD=''; DIM=''; BOLD=''; RESET=''
fi
TICK='✔'; CROSS='✘'

PY=""; SERVER_PID=""; ALREADY=0; ATTEMPTED=0; PACKAGE_REPORT=""; LOG=""
IDS=(); NAMES=(); OKS=(); DETAILS=(); FIXES=()

have() { command -v "$1" >/dev/null 2>&1; }
is_mac() { [ "$OS" = Darwin ]; }

ask() {
  local answer
  if ! read -r -p "$1" answer; then answer=q; fi
  printf '%s' "$answer" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]'
}

notify() {
  echo "$1"
  if is_mac; then osascript -e "display alert \"ACMS\" message \"$1\"" >/dev/null 2>&1
  elif have zenity; then zenity --error --title="ACMS" --text="$1" 2>/dev/null
  elif have notify-send; then notify-send "ACMS" "$1"; fi
}

open_url() {
  if is_mac; then open "$1" >/dev/null 2>&1
  elif have xdg-open; then xdg-open "$1" >/dev/null 2>&1 &
  else echo "  Open $1 in your browser."; fi
}

http_get() {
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

record() {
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

# ---------------------------------------- checks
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
    *) record os "macOS or Linux" 0 "$OS is not supported by this launcher - on Windows use Start_ACMS.bat" os ;;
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
    record disk "$name" 0 "$gb GB free on $mount - at least $MIN_FREE_GB GB needed" disk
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
  for candidate in "$APP/.venv/bin/python" python3 python; do
    case "$candidate" in
      */*) [ -x "$candidate" ] || continue; path="$candidate" ;;
      *) have "$candidate" || continue; path="$(command -v "$candidate")" ;;
    esac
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

check_packages() {
  local name="Python packages"
  if [ -z "$PY" ]; then record packages "$name" 0 "waiting for Python"; return; fi
  out="$("$PY" scripts/check_prerequisites.py 2>&1)"; code=$?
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
  if (: > .acms_write_test) 2>/dev/null; then rm -f .acms_write_test; record files "Application files" 1 "complete and writable"
  else record files "Application files" 0 "the ACMS folder is read-only" files; fi
}

check_port() {
  local name="Port $PORT" pid owner
  if ! port_open; then record port "$name" 1 "free"; return; fi
  if http_get "$URL/api/config" | grep -q '"configured"'; then
    SERVER_PID="$(port_pid)"; ALREADY=1
    record port "$name" 1 "ACMS is already running${SERVER_PID:+ (process $SERVER_PID)}"; return
  fi
  pid="$(port_pid)"; [ -n "$pid" ] && owner="$(ps -p "$pid" -o comm= 2>/dev/null)"
  record port "$name" 0 "in use${owner:+ by $owner}${pid:+ (process $pid)}" port
}

run_checks() {
  IDS=(); NAMES=(); OKS=(); DETAILS=(); FIXES=(); SERVER_PID=""; ALREADY=0; PACKAGE_REPORT=""
  check_os; check_disk; check_spreadsheet; check_python; check_packages; check_files; check_port
}

# ---------------------------------------- fixes
hint() {
  case "$1" in
    os) echo "ACMS needs macOS 10.15 (Catalina) or later." ;;
    disk) if is_mac; then echo "Open Storage settings, free at least $MIN_FREE_GB GB, then choose C."
          else echo "Free at least $MIN_FREE_GB GB, then choose C."; fi ;;
    spreadsheet) if is_mac; then echo "Install LibreOffice (free), Microsoft Excel, or Numbers, then choose C."
                 else echo "Install a spreadsheet app - see the guide below - then choose C."; fi ;;
    python) if is_mac; then echo "Choose P to download and install Python $PY_VERSION from python.org, or install Python 3.8+ yourself, then choose C."
            else echo "Install Python 3.8+ with your package manager (choose P to see how), then choose C."; fi ;;
    packages) echo "Choose K to install the Python packages (or run:  python3 -m pip install -r requirements.txt), then choose C." ;;
    files) echo "Copy the complete ACMS folder to a folder you own, then start it again." ;;
    port) echo "Close the program that uses port $PORT, then choose C." ;;
  esac
}

get_spreadsheet() {
  if is_mac; then
    open "https://www.libreoffice.org/download/download-libreoffice/" >/dev/null 2>&1
    echo "  The LibreOffice download page is open in your browser. Install LibreOffice (free), Microsoft Excel,"
    echo "  or Numbers, then choose C."
  else
    echo "  Install a spreadsheet app:"
    echo "    Ubuntu / Debian / Mint : sudo apt install libreoffice-calc"
    echo "    Fedora / RHEL          : sudo dnf install libreoffice-calc"
    echo "    openSUSE               : sudo zypper install libreoffice-calc"
    echo "    Arch / Manjaro         : sudo pacman -S libreoffice-fresh"
    echo "    No admin rights        : flatpak install --user flathub org.libreoffice.LibreOffice"
    echo "  Then choose C."
  fi
}

# ---------------------------------------- Python from python.org (macOS) / package manager (Linux)
python_installer() {  # url<TAB>file of the official macOS installer (universal2: Apple Silicon and Intel)
  local file="python-$PY_VERSION-macos11.pkg"
  printf '%s\t%s\n' "https://www.python.org/ftp/python/$PY_VERSION/$file" "$file"
}

install_python() {
  if ! is_mac; then
    echo "  Install Python 3 with your package manager:"
    echo "    Ubuntu / Debian / Mint : sudo apt install python3 python3-pip python3-tk"
    echo "    Fedora / RHEL          : sudo dnf install python3 python3-pip python3-tkinter"
    echo "    openSUSE               : sudo zypper install python3 python3-pip python3-tk"
    echo "    Arch / Manjaro         : sudo pacman -S python python-pip tk"
    echo "  Then choose C."
    return
  fi
  local info url file pkg
  info="$(python_installer)"; url="${info%%$'\t'*}"; file="${info#*$'\t'}"
  mkdir -p "$LOG_DIR"; pkg="$LOG_DIR/$file"
  echo "  Downloading $url ..."
  if ! curl -fL --progress-bar --retry 2 -o "$pkg" "$url"; then
    rm -f "$pkg"; python_manual "the download from python.org failed"; return
  fi
  # Only install a package signed by the Python Software Foundation.
  if ! pkgutil --check-signature "$pkg" 2>/dev/null | grep -q "Python Software Foundation"; then
    rm -f "$pkg"; python_manual "the installer signature could not be verified"; return
  fi
  echo "  Signature verified: Python Software Foundation"
  echo "  Installing Python $PY_VERSION - macOS asks for an administrator password ..."
  if osascript -e "do shell script \"installer -pkg \" & quoted form of \"$pkg\" & \" -target /\" with administrator privileges" >/dev/null 2>&1; then
    rm -f "$pkg"
    local mm="${PY_VERSION%.*}" fw
    [ -x "/Applications/Python $mm/Install Certificates.command" ] && "/Applications/Python $mm/Install Certificates.command" >/dev/null 2>&1
    hash -r
    fw="/Library/Frameworks/Python.framework/Versions/$mm/bin/python3"
    if [ -x "$fw" ] && "$fw" -c 'import sys' 2>/dev/null; then
      PY="$fw"
      printf '  %s[%s]%s Python %s installed (%s)\n' "$GREEN" "$TICK" "$RESET" "$PY_VERSION" "$PY"
      install_packages
      echo "  Choose C to check again."
    else python_manual "Python was installed but cannot be started"; fi
  else
    echo "  The installation was cancelled or needs another administrator. Opening the installer instead -"
    echo "  finish it in the window that opens (or ask your IT team), then choose C."
    open "$pkg" >/dev/null 2>&1
  fi
}

python_manual() {
  printf '  %s[%s]%s Python could not be installed automatically: %s\n' "$RED" "$CROSS" "$RESET" "$1"
  echo "  The python.org download page is open in your browser: install Python 3.8 or newer, then choose C."
  open_url "https://www.python.org/downloads/macos/"
}

install_packages() {
  local py="${PY:-}"
  [ -n "$py" ] || { echo "  Install Python first."; return 1; }
  local user source index ok=1
  user="$("$py" -c 'import os,sys;print("" if os.access(sys.prefix,os.W_OK) or sys.prefix!=sys.base_prefix else "--user")' 2>/dev/null)"
  index="$(grep -E '^[[:space:]]*https?://' acms_package_index.txt 2>/dev/null | head -n 1 | tr -d '[:space:]')"
  echo "  Installing Python packages (requirements.txt) ..."
  for source in "" ${index:+"--index-url $index"}; do
    # shellcheck disable=SC2086
    if "$py" -m pip install --disable-pip-version-check $user $source -r requirements.txt; then ok=0; break; fi
  done
  if [ $ok = 0 ]; then printf '  %s[%s]%s Python packages installed\n' "$GREEN" "$TICK" "$RESET"
  else
    printf '  %s[%s]%s pip could not install the packages (see above)\n' "$RED" "$CROSS" "$RESET"
    [ "$OS" = Linux ] && echo "  On Ubuntu / Debian 23+ use:  sudo apt install python3-openpyxl  (or a virtual environment: python3 -m venv .venv)"
  fi
  return $ok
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

# ---------------------------------------- server
start_server() {
  mkdir -p "$LOG_DIR"
  find "$LOG_DIR" -name 'server_*.log' -mtime +7 -exec rm -f {} + 2>/dev/null
  LOG="$LOG_DIR/server_$(date +%Y%m%d_%H%M%S).log"
  echo "  Starting ACMS..."
  TODAY_DASHBOARD_NO_BROWSER=1 nohup "$PY" today_dashboard.py > "$LOG" 2>&1 &
  SERVER_PID=$!
  local i
  for ((i = 0; i < 90; i++)); do
    http_get "$URL/" 2 >/dev/null && break
    kill -0 "$SERVER_PID" 2>/dev/null || break
    sleep 0.5
  done
  if http_get "$URL/" 2 >/dev/null; then
    record server "ACMS server" 1 "running at $URL (process $SERVER_PID)"
    [ $OPEN_BROWSER = 1 ] && open_url "$URL"
    return 0
  fi
  kill "$SERVER_PID" 2>/dev/null
  SERVER_PID=""
  local why; why="$(grep -v '^[[:space:]]*$' "$LOG" 2>/dev/null | tail -n 1)"
  record server "ACMS server" 0 "did not start: ${why:-it did not answer within 45 seconds}"
  return 1
}

stop_server() {
  if [ -z "$SERVER_PID" ]; then
    echo "  The ACMS process could not be identified. Stop it with:  kill \$(lsof -t -iTCP:$PORT -sTCP:LISTEN)"
    return 1
  fi
  kill "$SERVER_PID" 2>/dev/null
  local i
  for ((i = 0; i < 20; i++)); do kill -0 "$SERVER_PID" 2>/dev/null || break; sleep 0.5; done
  kill -0 "$SERVER_PID" 2>/dev/null && kill -9 "$SERVER_PID" 2>/dev/null
  SERVER_PID=""
  printf '  %s[%s]%s ACMS server stopped\n' "$GREEN" "$TICK" "$RESET"
}

# ---------------------------------------- menus
banner() {
  printf '\n  %sACMS%s  %sAdvocate Client Management System%s\n' "$BOLD" "$RESET" "$GOLD" "$RESET"
  printf '  %sStartup checklist  -  %s%s\n\n' "$DIM" "$APP" "$RESET"
}

fail_menu() {
  local i
  echo
  for ((i = 0; i < ${#IDS[@]}; i++)); do
    [ "${OKS[$i]}" = 1 ] || printf '  %s->%s %s\n' "$GOLD" "$RESET" "$(hint "${IDS[$i]}")"
  done
  [ -n "$PACKAGE_REPORT" ] && printf '%s\n' "$PACKAGE_REPORT" | grep '^\[MISSING\]' | sed 's/^/       /'
  echo
  if [ $ATTEMPTED = 1 ]; then
    printf '  %s%sStartup failed.%s Still missing: %s. ACMS cannot start until every requirement is ticked.\a\n' \
      "$RED" "$BOLD" "$RESET" "$(failed_list)"
  else
    printf '  %sAction needed:%s fix the items marked %s, then choose C.\n' "$GOLD" "$RESET" "$CROSS"
  fi
  ATTEMPTED=1
  while true; do
    echo
    if has_fix python; then
      if is_mac; then echo "   [P] Install Python $PY_VERSION from python.org (administrator password needed)"
      else echo "   [P] Show how to install Python"; fi
    fi
    if has_fix packages && [ -n "$PY" ]; then echo "   [K] Install the Python packages"; fi
    if has_fix spreadsheet; then
      if is_mac; then echo "   [S] Install a spreadsheet app (LibreOffice is free; Excel and Numbers work too)"
      else echo "   [S] Show how to install a spreadsheet app"; fi
    fi
    if has_fix disk; then
      if is_mac; then echo "   [D] Free up disk space (opens Storage settings)"
      else echo "   [D] Free up disk space (shows what uses the space)"; fi
    fi
    echo "   [C] Continue - check again"
    echo "   [Q] Close"
    case "$(ask "  Choose: ")" in
      p) has_fix python && install_python ;;
      k) has_fix packages && [ -n "$PY" ] && install_packages ;;
      s) has_fix spreadsheet && get_spreadsheet ;;
      d) has_fix disk && free_space ;;
      c) return ;;
      q) echo "  ACMS was not started."; exit 1 ;;
      *) echo "  Please choose one of the letters shown." ;;
    esac
  done
}

close_prompt() {
  echo
  echo "  ACMS is still running."
  echo "   [Y] Stop the server and close"
  echo "   [N] Keep ACMS running in the background and close"
  echo "   [C] Cancel - stay here"
  case "$(ask "  Choose: ")" in
    y) stop_server; exit 0 ;;
    n) echo "  ACMS keeps running at $URL. Start this launcher again to stop it."; exit 0 ;;
  esac
}

running_menu() {
  local browser=""; [ $OPEN_BROWSER = 1 ] && browser=" and is open in your default browser"
  printf '\n  %s%sApplication started.%s ACMS is running at %s%s.\n' "$GREEN" "$BOLD" "$RESET" "$URL" "$browser"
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
  echo "  Server stopped. ACMS is no longer running."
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
  printf '\n  %s%sStartup failed:%s the ACMS server did not start. Details: %s\a\n' "$RED" "$BOLD" "$RESET" "$LOG"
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

# ---------------------------------------- main
if [ "${1:-}" = --python-installer-info ]; then python_installer; exit 0; fi

if [ $CHECK_ONLY = 1 ]; then
  run_checks
  [ -z "$(failed_list)" ]
  exit $?
fi

if [ $INTERACTIVE = 0 ]; then
  banner; run_checks
  if [ -n "$(failed_list)" ]; then
    notify "Startup failed. Missing: $(failed_list). Open a terminal and run ./start_acms.sh in $APP to fix them."
    exit 1
  fi
  if [ $ALREADY = 1 ]; then [ $OPEN_BROWSER = 1 ] && open_url "$URL"; exit 0; fi
  start_server || { notify "Startup failed: the ACMS server did not start. Details: $LOG"; exit 1; }
  echo "Application started. ACMS is running at $URL (log: $LOG)"
  exit 0
fi

while true; do
  banner
  run_checks
  if [ -n "$(failed_list)" ]; then fail_menu; continue; fi
  if [ $ALREADY = 1 ]; then
    echo
    echo "  ACMS was already running - opening it in your browser."
    [ $OPEN_BROWSER = 1 ] && open_url "$URL"
    running_menu; continue
  fi
  if start_server; then running_menu; else server_failed_menu; fi
done
