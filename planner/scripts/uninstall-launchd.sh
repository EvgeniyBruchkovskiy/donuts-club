#!/bin/bash
set -uo pipefail
for label in ua.kr.donutsclub.planner ua.kr.donutsclub.ingest ua.kr.donutsclub.tgapi; do
  launchctl bootout "gui/$(id -u)/$label" 2>/dev/null && echo "зупинено: $label"
  rm -f "$HOME/Library/LaunchAgents/$label.plist"
done
