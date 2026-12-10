// Writes one Codex key file per process from the env. Never prints the key.
import fs from "node:fs";

const k = process.env.OPENAI_API_KEY;
if (!k) {
  console.error("no key in env");
  process.exit(1);
}
for (const ref of process.argv.slice(2)) {
  const f = `/tmp/branches-b0/keys/${ref}.json`;
  fs.writeFileSync(f, JSON.stringify({ auth_mode: "apikey", OPENAI_API_KEY: k }), { mode: 0o600 });
  fs.chmodSync(f, 0o600);
  console.log("wrote", f);
}
