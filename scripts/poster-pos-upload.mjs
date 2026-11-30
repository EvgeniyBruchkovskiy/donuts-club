// Sends the Poster terminal app («Стоп-лист QR-меню», web/posapp-dist/bundle.js) to Poster.
// Run in Cloud Shell from the repo root after `npm ci`:
//   npm --prefix web run build:posapp
//   POSTER_APP_ID=1234 POSTER_APP_SECRET="$(gcloud secrets versions access latest --secret POSTER_APP_SECRET)" node scripts/poster-pos-upload.mjs
// The secret stays in Secret Manager; it is only read into this process.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const URL = "https://platform.joinposter.com/api/application.uploadPOSPlatformBundle?format=json";
const FILE = new globalThis.URL("../web/posapp-dist/bundle.js", import.meta.url);
const md5 = (data) => createHash("md5").update(data).digest("hex");

const appId = process.env.POSTER_APP_ID?.trim();
const secret = process.env.POSTER_APP_SECRET?.trim();
if (!appId || !/^\d+$/.test(appId) || !secret) {
  process.stderr.write("Set POSTER_APP_ID (number) and POSTER_APP_SECRET.\n");
  process.exit(1);
}

const bundle = await readFile(FILE);
// Same signature as Poster's boilerplate: md5("appId:md5(bundle):secret").
const sign = md5([appId, md5(bundle), secret].join(":"));
const form = new FormData();
form.set("application_id", appId);
form.set("sign", sign);
form.set("bundle", new Blob([bundle], { type: "application/javascript" }), "bundle.js");

const res = await fetch(URL, { method: "POST", body: form });
const text = await res.text();
let body;
try {
  body = JSON.parse(text);
} catch {
  body = null;
}
if (!res.ok || !body || body.error) {
  process.stderr.write(`Poster refused the bundle (HTTP ${res.status}): ${text.slice(0, 300)}\n`);
  process.exit(1);
}
process.stdout.write(`Uploaded ${bundle.length} bytes. Terminals pick it up after the Poster app restarts.\n`);
