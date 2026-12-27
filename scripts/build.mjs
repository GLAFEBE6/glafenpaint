import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const indexHtml = readFileSync(join(root, "index.html"));
const offlineHtml = readFileSync(join(root, "GlafenPaint.html"));

if (!indexHtml.equals(offlineHtml)) {
  console.error("index.html and GlafenPaint.html must stay identical.");
  process.exit(1);
}

const html = indexHtml.toString("utf8");
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
if (!scripts.length) {
  console.error("No inline scripts found in index.html.");
  process.exit(1);
}

for (const [i, src] of scripts.entries()) {
  const tmp = join(root, `.build-script-${i}.js`);
  const { writeFileSync, unlinkSync } = await import("node:fs");
  writeFileSync(tmp, src);
  const result = spawnSync(process.execPath, ["--check", tmp], { encoding: "utf8" });
  unlinkSync(tmp);
  if (result.status !== 0) {
    console.error(result.stderr || `Script ${i} failed syntax check.`);
    process.exit(result.status ?? 1);
  }
}

if (!html.includes('id="opt-line"') || !html.includes("function gpThick(")) {
  console.error("Line thickness slider markup or drawing helper is missing.");
  process.exit(1);
}

console.log("Production build check passed: HTML copies match and scripts parse.");
