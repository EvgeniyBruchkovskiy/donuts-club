// Creates or updates a QR-menu admin login. Run in Cloud Shell from the repo root after
// `npm ci && npm --prefix functions run build`:
//   node scripts/admin-user.mjs <login> [owner|barista]
// The password is typed (hidden) and stored only as a scrypt hash in Firestore adminUsers/{login}.
import { createInterface } from "node:readline";
import { initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { hashPassword, passwordProblem } from "../functions/lib/admin/password.js";

const [login, role = "owner"] = process.argv.slice(2);
if (!login || !/^[a-z0-9._-]{2,40}$/.test(login) || !["owner", "barista"].includes(role)) {
  process.stderr.write("usage: node scripts/admin-user.mjs <login> [owner|barista]\n");
  process.exit(1);
}

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => rl.output.write(s.includes(question) ? s : "");
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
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
