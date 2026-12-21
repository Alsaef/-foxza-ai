// Create the first admin user with a salted PBKDF2 hash.
// Usage (local):  node scripts/create-user.mjs <username> <password> [admin|user]  (default admin)
// Prints an INSERT statement to run with:
//   npx wrangler d1 execute foxza-db --remote --command "<printed SQL>"
// Never commit a real password. Run this only on your own machine.
import { webcrypto } from "node:crypto";

const [username, password, roleArg] = process.argv.slice(2);
const role = roleArg === 'user' ? 'user' : 'admin'; // default: first account = admin
if (!username || !password) {
  console.error("Usage: node scripts/create-user.mjs <username> <password>");
  process.exit(1);
}
const enc = new TextEncoder();
const salt = webcrypto.getRandomValues(new Uint8Array(16));
const key = await webcrypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
const bits = await webcrypto.subtle.deriveBits(
  { name: "PBKDF2", hash: "SHA-256", salt, iterations: 100_000 }, key, 256,
);
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
console.log(
  `INSERT INTO users (username, password_hash, password_salt, role, enabled, created_at) VALUES ('${username.toLowerCase()}', '${hex(bits)}', '${hex(salt.buffer)}', '${role}', 1, ${Date.now()});`,
);
