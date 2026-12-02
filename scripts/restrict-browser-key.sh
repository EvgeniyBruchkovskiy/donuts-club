#!/usr/bin/env bash
# Narrows the public browser API key (web/src/config.ts, projector cloud.properties) to the APIs the site and
# the projector actually call. Its website restrictions stay as they are. The key is public by design, so the
# API list is what limits abuse: a forged Referer gets past the website check.
# Saves the previous API list first. Run in Cloud Shell:
#   bash scripts/restrict-browser-key.sh            # narrow
#   bash scripts/restrict-browser-key.sh restore    # put back the saved list
set -euo pipefail
P=named-vine-322614
KEY=e2e0099c-11f2-4f76-bd76-bd2c3a02e0de
URL="https://apikeys.googleapis.com/v2/projects/$P/locations/global/keys/$KEY"
BACKUP="$HOME/browser-key-api-targets.json"
TOKEN=$(gcloud auth print-access-token)
api() { curl -sS -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" "$@"; }

if [ "${1:-}" = "restore" ]; then
  body=$(jq -c '{restrictions: {apiTargets: .}}' "$BACKUP")
else
  current=$(api "$URL")
  [ -f "$BACKUP" ] || echo "$current" | jq '.restrictions.apiTargets' > "$BACKUP"
  echo "previous API list saved to $BACKUP ($(jq length "$BACKUP") APIs)"
  # Auth (sign-in, SMS, tokens), App Check, Firestore (projector), Installations (Firebase SDK).
  body=$(jq -nc '{restrictions: {apiTargets: [
    {service: "identitytoolkit.googleapis.com"},
    {service: "securetoken.googleapis.com"},
    {service: "firebaseappcheck.googleapis.com"},
    {service: "firestore.googleapis.com"},
    {service: "firebaseinstallations.googleapis.com"}]}}')
fi

op=$(api -X PATCH "$URL?updateMask=restrictions.apiTargets" -d "$body")
echo "$op" | jq -r '.name // .error.message'
sleep 5
api "$URL" | jq '{allowedApis: [.restrictions.apiTargets[].service], referrers: .restrictions.browserKeyRestrictions.allowedReferrers}'
