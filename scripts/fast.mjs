// `npm run fast`: run AssistDesk locally in production mode, 5–8x faster page loads than
// `npm run dev` (no on-demand compiling, minified React, about 110 KB of JavaScript per page
// instead of about 2 MB). Use it for demos and day-to-day testing; use `npm run dev` while editing code.
//
//   npm run fast              build if the code changed since the last build, then start
//   npm run fast -- --rebuild always build first
//   npm run fast -- --port 3001
//
// The build goes to .next-prod, so it never disturbs the dev server's .next folder. A build
// needs about 3–4 GB of free memory for 2–3 minutes; starting an existing build is instant.
import { execSync, spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const DIST = ".next-prod";
const args = process.argv.slice(2);
const portIndex = args.indexOf("--port");
const port = portIndex >= 0 ? args[portIndex + 1] : process.env.PORT || "3000";

// Production refuses to start without an encryption key. Locally, fall back to the same
// development key `npm run dev` uses, so data saved in development still decrypts.
const env = { ...process.env, NEXT_DIST_DIR: DIST, PORT: port };
if (!env.ASSISTDESK_ENCRYPTION_KEY) {
  const devKey = /DEV_FALLBACK_SECRET\s*=\s*"([^"]+)"/.exec(readFileSync("src/lib/secrets.ts", "utf8"))?.[1];
  if (devKey) {
    env.ASSISTDESK_ENCRYPTION_KEY = devKey;
    console.log("[fast] ASSISTDESK_ENCRYPTION_KEY is not set; using the local development key.");
  }
}

/** Newest modification time of the source files a build depends on. */
function newestSource() {
  let newest = 0;
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name.startsWith(".next") || entry.name === "generated") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(tsx?|css|mjs|json|prisma)$/.test(entry.name)) newest = Math.max(newest, statSync(full).mtimeMs);
    }
  };
  for (const dir of ["app", "src", "prisma"]) if (existsSync(dir)) walk(dir);
  for (const file of ["package.json", "next.config.ts", "middleware.ts"]) if (existsSync(file)) newest = Math.max(newest, statSync(file).mtimeMs);
  return newest;
}

const buildIdFile = path.join(DIST, "BUILD_ID");
const needsBuild = args.includes("--rebuild") || !existsSync(buildIdFile) || newestSource() > statSync(buildIdFile).mtimeMs;

if (needsBuild) {
  console.log("[fast] Building the production version (about 2–3 minutes)…");
  execSync("npx prisma generate && npx next build", {
    stdio: "inherit",
    env: { ...env, NODE_OPTIONS: `${env.NODE_OPTIONS ?? ""} --max-old-space-size=4096`.trim() },
  });
} else {
  console.log("[fast] The last build is up to date; starting it.");
}

console.log(`[fast] Starting on http://localhost:${port}`);
const server = spawn("npx", ["next", "start", "-p", port], { stdio: "inherit", env, shell: true });
server.on("exit", (code) => process.exit(code ?? 0));
