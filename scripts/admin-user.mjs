// Creates or updates a QR-menu admin login. Run in Cloud Shell from the repo root after
// `npm ci && npm --prefix functions run build`:
//   node scripts/admin-user.mjs <login> [owner|barista]
// The password is typed (hidden) and stored only as a scrypt hash in Firestore adminUsers/{login}.
import { initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { hashPassword, passwordProblem } from "../functions/lib/admin/password.js";

const [login, role = "owner"] = process.argv.slice(2);
if (!login || !/^[a-z0-9._-]{2,40}$/.test(login) || !["owner", "barista"].includes(role)) {
  process.stderr.write("usage: node scripts/admin-user.mjs <login> [owner|barista]\n");
  process.exit(1);
}

/** Reads one line without echoing it: raw mode, so nothing typed ever reaches the screen. */
function askHidden(question) {
  return new Promise((resolve) => {
    const input = process.stdin;
    process.stdout.write(question);
    if (!input.isTTY) {
      process.stderr.write("Run this in a terminal.\n");
      process.exit(1);
    }
    let value = "";
    input.setRawMode(true);
    input.resume();
    input.setEncoding("utf8");
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          input.setRawMode(false);
          input.pause();
          input.off("data", onData);
          process.stdout.write("\n");
          resolve(value);
          return;
        }
        if (ch === "\u0003") {
          input.setRawMode(false);
          process.stdout.write("\n");
          process.exit(130);
        }
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else if (ch >= " ") value += ch;
      }
    };
    input.on("data", onData);
  });
}

const password = await askHidden(`Password for ${login}: `);
const problem = passwordProblem(password);
if (problem) {
  process.stderr.write(problem === "short" ? "At least 10 characters, please.\n" : "Too long.\n");
  process.exit(1);
}
if ((await askHidden("Repeat: ")) !== password) {
  process.stderr.write("Passwords differ.\n");
  process.exit(1);
}

initializeApp({ projectId: process.env.GOOGLE_CLOUD_PROJECT || "named-vine-322614" });
await getFirestore().doc(`adminUsers/${login}`).set({ login, role, passwordHash: await hashPassword(password), createdAt: Timestamp.now() });
process.stdout.write(`Saved ${role} "${login}".\n`);
