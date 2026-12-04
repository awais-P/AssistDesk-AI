// What one page costs in the browser: requests, JavaScript downloaded, API calls made after
// load, and the slowest requests. Run against a running server (default http://localhost:3100).
//
//   node scripts/page-weight.mjs /dashboard/settings [baseUrl]
import { chromium } from "@playwright/test";
import { existsSync } from "node:fs";

if (existsSync(".env.demo")) process.loadEnvFile(".env.demo");
const path = process.argv[2] ?? "/dashboard";
const BASE = process.argv[3] ?? "http://localhost:3100";

const login = await fetch(`${BASE}/api/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.251" },
  body: JSON.stringify({ email: process.env.E2E_ADMIN_EMAIL ?? "admin@assistdesk.local", password: process.env.ASSISTDESK_DEMO_PASSWORD }),
});
const [name, value] = (login.headers.get("set-cookie") ?? "").split(";")[0].split("=");

const browser = await chromium.launch({ channel: "chrome" });
const context = await browser.newContext();
await context.addCookies([{ name, value, url: BASE }]);
const page = await context.newPage();

for (const round of ["warm-up", "measured"]) {
  const requests = [];
  page.removeAllListeners("requestfinished");
  page.on("requestfinished", async (request) => {
    const response = await request.response();
    const sizes = await request.sizes().catch(() => ({ responseBodySize: 0 }));
    const timing = request.timing();
    requests.push({
      url: request.url().replace(BASE, ""),
      type: request.resourceType(),
      status: response?.status() ?? 0,
      kb: Math.round((sizes.responseBodySize ?? 0) / 1024),
      ms: Math.round(timing.responseEnd > 0 ? timing.responseEnd : 0),
    });
  });
  const t0 = performance.now();
  await page.goto(`${BASE}${path}`, { waitUntil: "networkidle", timeout: 180_000 });
  const total = Math.round(performance.now() - t0);
  if (round === "warm-up") continue;

  const js = requests.filter((r) => r.type === "script");
  const api = requests.filter((r) => r.url.startsWith("/api/"));
  console.log(`${path}: ${total} ms until the network was idle, ${requests.length} requests`);
  console.log(`JavaScript: ${js.length} files, ${js.reduce((sum, r) => sum + r.kb, 0)} KB`);
  console.log(`API calls after load: ${api.map((r) => `${r.url.split("?")[0]} (${r.ms} ms)`).join(", ") || "none"}`);
  console.log("Slowest requests:");
  console.table([...requests].sort((a, b) => b.ms - a.ms).slice(0, 8));
}
await browser.close();
