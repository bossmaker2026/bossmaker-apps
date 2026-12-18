#!/bin/bash
# FaceTime bridge setup for the cloud Mac (v1.0.0, Dec 18, 2026).
#
#   bash setup.sh            install what the helper needs and point the Mac's sound at the two BlackHole devices
#   bash setup.sh keys       type the three desk keys into this Mac (they are saved only in ~/.facetime-bridge/config.json)
#   bash setup.sh start      run the helper in this window (leave the window open)
#   bash setup.sh autostart  start the helper by itself whenever this Mac user logs in
#   bash setup.sh stop       stop the auto-started helper
#
# It never asks for an Apple account password, and nothing typed here leaves this Mac.
# The only password it can ask for is this Mac's own (once, for Homebrew and the sound devices), typed by you
# into this Terminal window.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$HOME/.facetime-bridge"
CFG="$APP/config.json"
PLIST="$HOME/Library/LaunchAgents/com.bossmaker.facetime-bridge.plist"
DESK_URL="https://closingdesk.thebossmaker.com"
step() { printf '\n== %s\n' "$*"; }

[ "$(uname)" = "Darwin" ] || { echo "This script is for the Mac."; exit 1; }
for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do [ -x "$b" ] && eval "$("$b" shellenv)"; done
mkdir -p "$APP"; chmod 700 "$APP"

write_cfg() { # write_cfg key value [key value ...]  (values come in as arguments, never echoed)
  node -e '
    const fs = require("fs"), p = process.argv[1]; let c = {};
    try { c = JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) {}
    for (let i = 2; i < process.argv.length; i += 2) { let v = process.argv[i + 1]; c[process.argv[i]] = v === "true" ? true : v === "false" ? false : v; }
    fs.writeFileSync(p, JSON.stringify(c, null, 2) + "\n", { mode: 0o600 });
  ' "$CFG" "$@"
}

case "${1:-install}" in
install)
  step "1 of 5  Homebrew (the Mac may ask for its own password here)"
  if ! command -v brew >/dev/null 2>&1; then
    /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)" || { echo "Homebrew did not install. Nothing else was changed."; exit 1; }
    for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do [ -x "$b" ] && eval "$("$b" shellenv)"; done
  fi
  step "2 of 5  Node, the sound switcher and the two sound devices"
  command -v node >/dev/null 2>&1 || brew install node
  command -v SwitchAudioSource >/dev/null 2>&1 || brew install switchaudio-osx
  brew list --cask blackhole-2ch >/dev/null 2>&1 || brew install --cask blackhole-2ch
  brew list --cask blackhole-16ch >/dev/null 2>&1 || brew install --cask blackhole-16ch
  [ -d "/Applications/Google Chrome.app" ] || brew install --cask google-chrome
  step "3 of 5  Settings file"
  if [ ! -f "$CFG" ]; then write_cfg desk "$DESK_URL" token "" accessId "" accessSecret "" soundcheck false; echo "Made $CFG (no keys in it yet)."; else echo "Kept the existing $CFG."; fi
  step "4 of 5  Point the Mac's sound at the two devices"
  if SwitchAudioSource -a 2>/dev/null | grep -q "BlackHole 2ch" && SwitchAudioSource -a 2>/dev/null | grep -q "BlackHole 16ch"; then
    SwitchAudioSource -t output -s "BlackHole 2ch" >/dev/null && echo "Sound output: BlackHole 2ch (FaceTime's speaker)"
    SwitchAudioSource -t input -s "BlackHole 16ch" >/dev/null && echo "Sound input:  BlackHole 16ch (FaceTime's microphone)"
    osascript -e 'set volume output volume 100' >/dev/null 2>&1
  else
    echo "The sound devices do not show yet. Restart the Mac (Apple menu > Restart), then run this script again."
  fi
  step "5 of 5  Check"
  node "$HERE/agent.mjs" check
  cat <<'EOF'

What is left, and who does it:
  A. Allow button presses: System Settings > Privacy & Security > Accessibility > switch on Terminal.
     (The first FaceTime test asks for it. This click has to be made on the Mac's screen.)
  B. The first time the sound window opens, the Mac asks to let Chrome use the microphone. Click Allow.
  C. Sign in to FaceTime: open the FaceTime app and sign in there only. Do NOT sign in under System Settings.
     Do not open Messages. In FaceTime > Settings: untick "Calls from iPhone", untick phone numbers under
     "You can be reached at", and pick the email address under "Start new calls from".
  D. Sound test with no desk and no Apple account:   node agent.mjs soundtest
  E. See how this Mac names FaceTime's buttons:        node agent.mjs probe   (with FaceTime open)
EOF
  ;;
keys)
  command -v node >/dev/null 2>&1 || { echo "Run 'bash setup.sh' first."; exit 1; }
  echo "Paste each key and press Return. Nothing shows while you paste."
  printf "Bridge token (FACETIME_BRIDGE_TOKEN): "; read -rs T; echo
  printf "Cloudflare Access service token id (CF-Access-Client-Id): "; read -rs I; echo
  printf "Cloudflare Access service token secret (CF-Access-Client-Secret): "; read -rs S; echo
  [ ${#T} -ge 24 ] || { echo "The bridge token must be at least 24 characters. Nothing was saved."; exit 1; }
  write_cfg token "$T" accessId "$I" accessSecret "$S"
  unset T I S
  echo "Saved in $CFG (only this Mac user can read it)."
  node "$HERE/agent.mjs" check
  ;;
start)
  exec caffeinate -dimsu node "$HERE/agent.mjs"
  ;;
autostart)
  NODE="$(command -v node)"; [ -n "$NODE" ] || { echo "Run 'bash setup.sh' first."; exit 1; }
  mkdir -p "$HOME/Library/LaunchAgents"
  cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.bossmaker.facetime-bridge</string>
  <key>ProgramArguments</key><array><string>/usr/bin/caffeinate</string><string>-dimsu</string><string>$NODE</string><string>$HERE/agent.mjs</string></array>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
  <key>LimitLoadToSessionType</key><string>Aqua</string>
  <key>StandardOutPath</key><string>$APP/helper.log</string><key>StandardErrorPath</key><string>$APP/helper.log</string>
</dict></plist>
EOF
  launchctl bootout "gui/$(id -u)/com.bossmaker.facetime-bridge" 2>/dev/null
  launchctl bootstrap "gui/$(id -u)" "$PLIST" && echo "The helper now starts by itself at login. Log: $APP/helper.log"
  echo "Started this way, the Accessibility permission is asked for 'node' rather than Terminal. Allow it once on the Mac's screen."
  ;;
stop)
  launchctl bootout "gui/$(id -u)/com.bossmaker.facetime-bridge" 2>/dev/null; rm -f "$PLIST"; echo "Auto-start is off."
  ;;
*)
  echo "Use: bash setup.sh [install | keys | start | autostart | stop]"; exit 1
  ;;
esac
