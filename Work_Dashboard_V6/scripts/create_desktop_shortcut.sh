#!/usr/bin/env bash
# Today Work Dashboard - creates app shortcuts on Linux and macOS.
# Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE)
#
#   Linux : app-menu entry (~/.local/share/applications) + desktop icon.
#           Pin to the dock/taskbar: open the app menu, right-click "Today Work Dashboard" -> "Add to Favorites"/"Pin".
#   macOS : "Today Work Dashboard.app" in ~/Applications + alias on the Desktop.
#           Add it to the Dock with --dock, or drag the app from ~/Applications onto the Dock.
#
# Usage (from the app folder):
#   chmod +x scripts/create_desktop_shortcut.sh start_today_dashboard.sh
#   ./scripts/create_desktop_shortcut.sh            # create shortcuts
#   ./scripts/create_desktop_shortcut.sh --dock     # macOS: also add to the Dock
#   ./scripts/create_desktop_shortcut.sh --remove   # remove the shortcuts again
set -e
APP_NAME="Today Work Dashboard"
DIR="$(cd "$(dirname "$0")/.." && pwd)"  # app folder (this script lives in scripts/)
LAUNCHER="$DIR/start_today_dashboard.sh"
ICON="$DIR/assets/dashboard_icon.png"
REMOVE=0; DOCK=0
for a in "$@"; do case "$a" in --remove) REMOVE=1;; --dock) DOCK=1;; *) echo "Unknown option: $a"; exit 1;; esac; done

[ -f "$LAUNCHER" ] || { echo "start_today_dashboard.sh not found in $DIR"; exit 1; }
chmod +x "$LAUNCHER"

desktop_dir() {
  if command -v xdg-user-dir >/dev/null 2>&1; then xdg-user-dir DESKTOP; else echo "$HOME/Desktop"; fi
}

if [ "$(uname)" = "Darwin" ]; then
  APP="$HOME/Applications/$APP_NAME.app"
  ALIAS="$HOME/Desktop/$APP_NAME"
  if [ $REMOVE = 1 ]; then rm -rf "$APP" "$ALIAS"; echo "Removed $APP and the Desktop alias (remove it from the Dock by dragging it off)."; exit 0; fi

  mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
  cat > "$APP/Contents/MacOS/launcher" <<EOF
#!/usr/bin/env bash
# Opens Terminal with the ORQESTRA startup checklist.
open -a Terminal "$LAUNCHER"
EOF
  chmod +x "$APP/Contents/MacOS/launcher"
  ICON_KEY=""
  if [ -f "$ICON" ] && command -v sips >/dev/null && command -v iconutil >/dev/null; then
    SET="$(mktemp -d)/icon.iconset"; mkdir -p "$SET"
    for s in 16 32 128 256; do
      sips -z $s $s "$ICON" --out "$SET/icon_${s}x${s}.png" >/dev/null
      sips -z $((s*2)) $((s*2)) "$ICON" --out "$SET/icon_${s}x${s}@2x.png" >/dev/null
    done
    iconutil -c icns "$SET" -o "$APP/Contents/Resources/AppIcon.icns" && ICON_KEY="<key>CFBundleIconFile</key><string>AppIcon</string>"
  fi
  cat > "$APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>$APP_NAME</string>
  <key>CFBundleDisplayName</key><string>$APP_NAME</string>
  <key>CFBundleIdentifier</key><string>local.today-work-dashboard</string>
  <key>CFBundleExecutable</key><string>launcher</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>6</string>
  $ICON_KEY
</dict></plist>
EOF
  touch "$APP"   # make Finder pick up the new icon
  rm -f "$ALIAS"; ln -s "$APP" "$ALIAS"
  echo "Created $APP"
  echo "Created Desktop shortcut: $ALIAS"
  if [ $DOCK = 1 ]; then
    defaults write com.apple.dock persistent-apps -array-add \
      "<dict><key>tile-data</key><dict><key>file-data</key><dict><key>_CFURLString</key><string>$APP</string><key>_CFURLStringType</key><integer>0</integer></dict></dict></dict>"
    killall Dock
    echo "Added to the Dock."
  else
    echo "To add it to the Dock: run again with --dock, or drag the app from ~/Applications onto the Dock."
  fi
else
  ENTRY="$HOME/.local/share/applications/today-work-dashboard.desktop"
  DESK="$(desktop_dir)/today-work-dashboard.desktop"
  if [ $REMOVE = 1 ]; then rm -f "$ENTRY" "$DESK"; echo "Removed the app-menu entry and desktop icon."; exit 0; fi

  mkdir -p "$(dirname "$ENTRY")"
  cat > "$ENTRY" <<EOF
[Desktop Entry]
Type=Application
Name=$APP_NAME
Comment=Plan and track today's work from your Excel task tracker
Exec="$LAUNCHER"
Path=$DIR
Icon=$ICON
Terminal=true
Categories=Office;ProjectManagement;
StartupNotify=false
EOF
  chmod +x "$ENTRY"
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$(dirname "$ENTRY")" >/dev/null 2>&1 || true
  echo "Created app-menu entry: $ENTRY"

  if [ -d "$(dirname "$DESK")" ]; then
    cp "$ENTRY" "$DESK"; chmod +x "$DESK"
    # GNOME needs desktop launchers to be marked trusted before they can be double-clicked.
    command -v gio >/dev/null 2>&1 && gio set "$DESK" metadata::trusted true 2>/dev/null || true
    echo "Created desktop icon: $DESK"
    echo "  (GNOME: if the icon shows a warning, right-click it -> \"Allow Launching\".)"
  fi
  echo "To pin to the dock/taskbar: open the app menu, search \"$APP_NAME\", right-click -> \"Add to Favorites\" / \"Pin to Task Manager\"."
fi
