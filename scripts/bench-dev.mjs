// Times how long the dev server takes to show the main pages: first visit (compile) and
// second visit (already compiled). Starts its own `next dev` on a spare port with a cold
// build folder, signs in as the demo admin, then stops the server.
//
//   node scripts/bench-dev.mjs [--turbopack] [--label name]
//
// Needs the demo/test database running and settings from .env.demo.
import { execSync, spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";

if (existsSync(".env.demo")) process.loadEnvFile(".env.demo");

const turbopack = process.argv.includes("--turbopack");
// --prod: time the production build in .next-prod (made with NEXT_DIST_DIR=.next-prod next build).
const production = process.argv.includes("--prod");
const labelIndex = process.argv.indexOf("--label");
const label = labelIndex > 0 ? process.argv[labelIndex + 1] : turbopack ? "turbopack" : "webpack";
const PORT = 3200;
const BASE = `http://localhost:${PORT}`;
const distDir = production ? ".next-prod" : `.next-bench-${label}`;
// Production refuses to run without an encryption key; locally, use the same development key
// the dev server falls back to, so the test data's encrypted secrets still decrypt.
if (production && !process.env.ASSISTDESK_ENCRYPTION_KEY) {
  const devKey = /DEV_FALLBACK_SECRET\s*=\s*"([^"]+)"/.exec(readFileSync("src/lib/secrets.ts", "utf8"))?.[1];
  if (devKey) process.env.ASSISTDESK_ENCRYPTION_KEY = devKey;
}
if (!production) rmSync(distDir, { recursive: true, force: true });

const onlyIndex = process.argv.indexOf("--only");
const ONLY = onlyIndex > 0 ? process.argv[onlyIndex + 1].split(",") : null;
const ALL_PAGES = [
  "/login",
  "/dashboard",
  "/dashboard/tickets",
  "/dashboard/chats",
  "/dashboard/analytics",
  "/dashboard/knowledge-base",
  "/dashboard/ai-agents",
  "/dashboard/escalations",
  "/dashboard/leads",
  "/dashboard/settings",
];
const PAGES = ONLY ?? ALL_PAGES;

const server = spawn("npx", production ? ["next", "start", "-p", String(PORT)] : ["next", "dev", "-p", String(PORT), ...(turbopack ? ["--turbopack"] : [])], {
  shell: true,
  env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL, NEXT_DIST_DIR: distDir, PORT: String(PORT) },
  stdio: ["ignore", "pipe", "pipe"],
});
let log = "";
server.stdout.on("data", (chunk) => (log += chunk));
server.stderr.on("data", (chunk) => (log += chunk));

const started = Date.now();
while (!/Ready in|ready started/i.test(log)) {
  if (Date.now() - started > 120_000) throw new Error(`server did not start:\n${log}`);
  await new Promise((resolve) => setTimeout(resolve, 250));
}
const readyMs = Date.now() - started;

/** Stops the dev server and its child processes (on Windows `kill` leaves the child running). */
function stopServer() {
  if (process.platform === "win32") {
    try {
      execSync(`taskkill /pid ${server.pid} /T /F`, { stdio: "ignore" });
    } catch {
      // already stopped
    }
  } else {
    server.kill();
  }
}

for (const event of ["uncaughtException", "unhandledRejection"]) process.on(event, (error) => {
  console.error(error);
  console.error(`--- server log (last 4000 chars) ---\n${log.slice(-4000)}`);
  server.kill();
  process.exit(1);
});

async function timed(path, init) {
  const t0 = performance.now();
  const response = await fetch(`${BASE}${path}`, { redirect: "manual", signal: AbortSignal.timeout(180_000), ...init });
  await response.arrayBuffer();
  return { status: response.status, ms: Math.round(performance.now() - t0) };
}

const login = await fetch(`${BASE}/api/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.250" },
  body: JSON.stringify({ email: process.env.E2E_ADMIN_EMAIL ?? "admin@assistdesk.local", password: process.env.ASSISTDESK_DEMO_PASSWORD }),
});
const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
if (!cookie) throw new Error(`login failed: ${login.status}`);

const rows = [];
if (process.argv.includes("--browser")) {
  // What a person sees: the page in Chrome until it has loaded and React has taken over
  // (includes compiling and downloading the page's JavaScript).
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch({ channel: "chrome" });
  const context = await browser.newContext();
  const [name, value] = cookie.split("=");
  await context.addCookies([{ name, value, url: BASE }]);
  const page = await context.newPage();
  const visit = async (path) => {
    const t0 = performance.now();
    const response = await page.goto(`${BASE}${path}`, { waitUntil: "load", timeout: 180_000 });
    await page.waitForFunction(() => {
      const main = document.querySelector("main") ?? document.body;
      return Object.keys(main).some((key) => key.startsWith("__reactFiber"));
    }, null, { timeout: 180_000 });
    return { status: response?.status() ?? 0, ms: Math.round(performance.now() - t0) };
  };
  for (const path of PAGES) {
    const first = await visit(path);
    const second = await visit(path);
    rows.push({ path, status: first.status, firstMs: first.ms, secondMs: second.ms });
  }
  await browser.close();
} else {
  for (const path of PAGES) {
    const first = await timed(path, { headers: { cookie } });
    const second = await timed(path, { headers: { cookie } });
    rows.push({ path, status: first.status, firstMs: first.ms, secondMs: second.ms });
  }
}

stopServer();

const total = (key) => rows.reduce((sum, row) => sum + row[key], 0);
console.log(`\n${label}: server ready in ${readyMs} ms`);
console.table(rows);
console.log(`${label}: first visits ${total("firstMs")} ms in total, second visits ${total("secondMs")} ms in total`);
if (process.argv.includes("--show-log")) console.log(`--- server log ---
${log.slice(-15000)}`);
if (!production) rmSync(distDir, { recursive: true, force: true });
process.exit(0);
