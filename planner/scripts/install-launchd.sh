#!/bin/bash
set -euo pipefail

HERE="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="$HERE/.env"
[ -f "$ENV_FILE" ] || { echo "Немає $ENV_FILE — скопіюйте .env.example і заповніть."; exit 1; }
set -a
source "$ENV_FILE"
set +a

NODE="${NODE_BIN:-/opt/homebrew/bin/node}"
TG_SERVER="${TG_SERVER_BIN:-$HOME/.local/bin/telegram-bot-api}"
DATA="${DATA_DIR:-$HOME/Library/Application Support/DonutsPlanner}"
AGENTS="$HOME/Library/LaunchAgents"
LOGS="$DATA/logs"
PATH_VALUE="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
mkdir -p "$AGENTS" "$LOGS" "$DATA/tgapi" "$DATA/tgapi-tmp"

for v in TG_BOT_TOKEN TG_API_ID TG_API_HASH PLANNER_PIN PLANNER_CMD; do
  [ -n "${!v:-}" ] || { echo "У .env не заповнено $v"; exit 1; }
done
[ -x "$TG_SERVER" ] || { echo "Немає $TG_SERVER — зберіть telegram-bot-api (docs/autopost-setup.md)."; exit 1; }

(cd "$HERE" && npm run build >/dev/null)

if [ ! -f "$DATA/.bot-moved" ]; then
  curl -fsS "https://api.telegram.org/bot${TG_BOT_TOKEN}/logOut" >/dev/null && touch "$DATA/.bot-moved"
fi

esc() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }

write_agent() {
  local label="$1" keepalive="$2" calendar="$3"; shift 3
  local file="$AGENTS/$label.plist"
  {
    echo '<?xml version="1.0" encoding="UTF-8"?>'
    echo '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">'
    echo '<plist version="1.0"><dict>'
    echo "  <key>Label</key><string>$label</string>"
    echo '  <key>ProgramArguments</key><array>'
    for a in "$@"; do echo "    <string>$(esc "$a")</string>"; done
    echo '  </array>'
    echo "  <key>WorkingDirectory</key><string>$(esc "$HERE")</string>"
    echo "  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$PATH_VALUE</string></dict>"
    echo "  <key>StandardOutPath</key><string>$(esc "$LOGS/$label.log")</string>"
    echo "  <key>StandardErrorPath</key><string>$(esc "$LOGS/$label.log")</string>"
    if [ "$keepalive" = yes ]; then echo '  <key>KeepAlive</key><true/><key>RunAtLoad</key><true/><key>ThrottleInterval</key><integer>30</integer>'; fi
    if [ -n "$calendar" ]; then echo "  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>${calendar%%:*}</integer><key>Minute</key><integer>${calendar##*:}</integer></dict>"; fi
    echo '</dict></plist>'
  } > "$file"
  chmod 600 "$file"
  launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$file"
  echo "запущено: $label"
}

write_agent ua.kr.donutsclub.tgapi yes "" "$TG_SERVER" --local "--api-id=$TG_API_ID" "--api-hash=$TG_API_HASH" --http-ip-address=127.0.0.1 --http-port=8081 "--dir=$DATA/tgapi" "--temp-dir=$DATA/tgapi-tmp"
write_agent ua.kr.donutsclub.ingest yes "" "$NODE" "$HERE/lib/cli.js" ingest
write_agent ua.kr.donutsclub.planner no "${PLAN_AT:-09:00}" "$NODE" "$HERE/lib/cli.js" plan

echo "Логи: $LOGS"
