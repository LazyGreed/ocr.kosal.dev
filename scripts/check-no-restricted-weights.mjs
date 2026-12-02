import { execFileSync } from "node:child_process";
import path from "node:path";

const RESTRICTED_BASENAMES = new Set(["rec_v6.onnx"]);
const RESTRICTED_EXTENSIONS = new Set([".safetensors", ".pt", ".pth", ".ckpt"]);

function runGit(args) {
  try {
    return execFileSync("git", args, { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

function isRestricted(filePath) {
  const normalized = filePath.replace(/\\/g, "/");
  const base = path.posix.basename(normalized).toLowerCase();
  const ext = path.posix.extname(normalized).toLowerCase();
  return RESTRICTED_BASENAMES.has(base) || RESTRICTED_EXTENSIONS.has(ext);
}

const tracked = runGit(["ls-files"]).split("\n").filter(Boolean);
const staged = runGit(["diff", "--cached", "--name-only"]).split("\n").filter(Boolean);
const violations = Array.from(new Set([...tracked, ...staged])).filter(isRestricted);

if (violations.length > 0) {
  console.error("Restricted model weights must not be tracked or staged:");
  for (const file of violations) {
    console.error(`  - ${file}`);
  }
  process.exit(1);
}

console.log("OK: no restricted model weights are tracked or staged.");
