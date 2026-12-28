import { spawn } from "node:child_process";
import { appendFileSync, existsSync, unlinkSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const [folder, origin] = args;
if (!folder || !origin) process.exit(2);

if (folder.startsWith("--user-data-dir=")) {
  const data = folder.slice("--user-data-dir=".length);
  appendFileSync(join(data, "starts"), JSON.stringify(args) + "\n");
  if (
    args.length !== 3 ||
    !origin.startsWith("--profile-directory=") ||
    existsSync(join(data, "fail"))
  ) {
    process.exit(1);
  }
} else {
  if (process.execPath === join(folder, "vanishing-browser")) unlinkSync(process.execPath);
  const helper = spawn(join(folder, "Layby/start"), [origin], { stdio: "inherit" });
  process.on("SIGINT", () => helper.kill("SIGINT"));
  process.on("SIGTERM", () => helper.kill("SIGTERM"));
  helper.on("exit", (code) => process.exit(code ?? 1));
}
