import { randomBytes } from "node:crypto";
import { createPasswordHash } from "./security/password.ts";

if (process.argv.includes("--password-hash")) {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== "function") {
    throw new Error("Run `npm run admin:hash` in an interactive terminal so the password is not echoed.");
  }

  process.stdout.write("Enter a new administrator password (12+ characters): ");
  process.stdin.setRawMode(true);
  process.stdin.setEncoding("utf8");
  process.stdin.resume();
  let password = "";
  let confirmation = "";
  let confirming = false;
  const cleanup = () => {
    process.stdin.setRawMode(false);
    process.stdin.pause();
  };
  process.stdin.on("data", (character: string) => {
    if (character === "\u0003") {
      cleanup();
      process.stdout.write("\nCancelled.\n");
      process.exitCode = 1;
      return;
    }
    if (character === "\u007f" || character === "\b") {
      if (confirming) confirmation = confirmation.slice(0, -1);
      else password = password.slice(0, -1);
      return;
    }
    if (character === "\r" || character === "\n") {
      if (!confirming) {
        confirming = true;
        process.stdout.write("\nConfirm the new password: ");
        return;
      }
      cleanup();
      if (password !== confirmation) {
        process.stderr.write("\nPasswords do not match.\n");
        process.exitCode = 1;
      } else {
        try {
          process.stdout.write(`\nADMIN_PASSWORD_HASH=${createPasswordHash(password)}\n`);
        } catch (error) {
          process.stderr.write(`${error instanceof Error ? error.message : "Password could not be hashed."}\n`);
          process.exitCode = 1;
        }
      }
      password = "";
      confirmation = "";
      return;
    }
    if (Buffer.byteLength(confirming ? confirmation : password, "utf8") < 1024) {
      if (confirming) confirmation += character;
      else password += character;
    }
  });
} else {
  process.stdout.write(`ADMIN_SESSION_SECRET=${randomBytes(48).toString("base64url")}\n`);
}
