/**
 * BISVEDA: create a staff account, or change an existing one's password and role.
 *
 * Usage (from prototype/):
 *   npm run user:create -- --username asha --role officer
 * The password is asked for without being shown, or read as one line from stdin when piped.
 */

import { loadEnv } from "../kb/env";
loadEnv();
import { closePool, query } from "../../src/lib/db/client";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, hashPassword } from "../../src/lib/auth/password";
import { ROLES, type Role } from "../../src/lib/auth/session";

const USAGE = `Usage: npm run user:create -- --username <name> --role ${ROLES.join("|")}`;

function parseArgs(argv: string[]): { username: string; role: Role } {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 2) {
    // Anything else, including a password, is refused. The argument itself is not printed back.
    if ((argv[i] !== "--username" && argv[i] !== "--role") || !argv[i + 1]) throw new Error(USAGE);
    out[argv[i].slice(2)] = argv[i + 1];
  }
  const username = (out.username ?? "").trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,64}$/.test(username)) {
    throw new Error(`The username needs 3 to 64 letters, digits, dots, dashes or underscores.\n${USAGE}`);
  }
  if (!ROLES.includes(out.role as Role)) throw new Error(USAGE);
  return { username, role: out.role as Role };
}

/** One line typed at the terminal, with nothing echoed. */
function askHidden(prompt: string): Promise<string> {
  const stdin = process.stdin;
  process.stdout.write(prompt);
  stdin.setRawMode(true);
  stdin.setEncoding("utf8");
  stdin.resume();
  return new Promise((resolve, reject) => {
    let value = "";
    const done = () => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stdout.write("\n");
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n" || ch === "\u0004") {
          done();
          return resolve(value);
        }
        if (ch === "\u0003") {
          done();
          return reject(new Error("Cancelled."));
        }
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

async function readPassword(): Promise<string> {
  if (process.stdin.isTTY) {
    const first = await askHidden("Password: ");
    if ((await askHidden("Repeat password: ")) !== first) throw new Error("The passwords do not match.");
    return first;
  }
  let input = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) input += chunk;
  return input.replace(/^\uFEFF/, "").split(/\r?\n/)[0];
}

async function main() {
  const { username, role } = parseArgs(process.argv.slice(2));
  const password = await readPassword();
  if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
    throw new Error(`The password needs at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
  const [row] = await query<{ created: boolean }>(
    `INSERT INTO users (username, password_hash, role) VALUES ($1, $2, $3)
     ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = EXCLUDED.role
     RETURNING (xmax = 0) AS created`,
    [username, await hashPassword(password), role],
  );
  console.log(`${row.created ? "Created" : "Updated"} ${username} (${role}).`);
}

main()
  .catch((err) => {
    console.error((err as Error).message);
    process.exitCode = 1;
  })
  .finally(closePool);
