import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const [, , appId, rawDir] = process.argv;
if (!appId || !rawDir) throw new Error("Usage: retry_top_in_apps.mjs <app-id> <raw-dir>");

const manifestPath = path.join(rawDir, "manifest.json");
const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
const failed = manifest.regions.filter((region) => region.status !== "ok");
if (!failed.length) {
  console.log("no failed regions");
  process.exit(0);
}

const cdpUrl = process.env.BU_CDP_URL || "http://127.0.0.1:9335";
const browser = await chromium.connectOverCDP(cdpUrl);
const context = browser.contexts()[0] ?? await browser.newContext();
const page = context.pages()[0] ?? await context.newPage();
await page.goto(`https://apps.apple.com/cn/app/id${appId}`, { waitUntil: "domcontentloaded", timeout: 60000 });
await page.waitForTimeout(1000);

for (const region of failed) {
  const result = await page.evaluate(async ({ region, appId }) => {
    const locale = region.storefront === "cn" ? "zh-CN" : "en-GB";
    const endpoint = `https://apps.apple.com/api/apps/v1/catalog/${region.storefront}/apps/${appId}?platform=web&l=${locale}&include=top-in-apps`;
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    let lastError = "";
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      try {
        const response = await fetch(endpoint, { credentials: "omit", cache: "no-store" });
        const text = await response.text();
        if (!response.ok) throw new Error(`HTTP ${response.status}: ${text.slice(0, 240)}`);
        const json = JSON.parse(text);
        const items = json.data?.[0]?.relationships?.["top-in-apps"]?.data ?? [];
        return { ...region, status: "ok", recordCount: items.length, error: "", endpoint, response: json, fetchedAt: new Date().toISOString() };
      } catch (error) {
        lastError = String(error);
        await sleep(5000 * attempt + Math.floor(Math.random() * 1200));
      }
    }
    return { ...region, status: "error", recordCount: 0, error: lastError, endpoint, response: null, fetchedAt: new Date().toISOString() };
  }, { region, appId });

  await fs.writeFile(path.join(rawDir, `${String(region.order).padStart(3, "0")}-${region.storefront}.json`), `${JSON.stringify(result, null, 2)}\n`, "utf8");
  const index = manifest.regions.findIndex((item) => item.storefront === region.storefront);
  manifest.regions[index] = { ...result, response: undefined };
  await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log(`${region.storefront}: ${result.status} (${result.recordCount})`);
  await page.waitForTimeout(1400 + Math.floor(Math.random() * 1200));
}

manifest.completedAt = new Date().toISOString();
await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ retried: failed.length, ok: manifest.regions.filter((region) => region.status === "ok").length, failed: manifest.regions.filter((region) => region.status !== "ok").length }));
try { await page.close({ runBeforeUnload: false }); } catch {}
