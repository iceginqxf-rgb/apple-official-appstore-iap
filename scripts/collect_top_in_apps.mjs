import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const [, , appId, outputDir, storefrontPath = new URL("../assets/apple-storefronts.json", import.meta.url).pathname] = process.argv;
if (!appId || !outputDir) {
  console.error("Usage: collect_top_in_apps.mjs <app-id> <output-dir> [storefront-json]");
  process.exit(2);
}

const cdpUrl = process.env.BU_CDP_URL || "http://127.0.0.1:9335";
const storefronts = JSON.parse(await fs.readFile(storefrontPath, "utf8")).rows;
await fs.mkdir(outputDir, { recursive: true });
const startedAt = new Date().toISOString();
const browser = await chromium.connectOverCDP(cdpUrl);
const context = browser.contexts()[0] ?? await browser.newContext();
const page = context.pages()[0] ?? await context.newPage();
await page.goto(`https://apps.apple.com/cn/app/id${appId}`, { waitUntil: "domcontentloaded", timeout: 60000 });
await page.waitForTimeout(1000);

const rows = [];
for (let offset = 0; offset < storefronts.length; offset += 8) {
  const batch = storefronts.slice(offset, offset + 8);
  const results = await page.evaluate(async ({ appId, batch }) => {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const fetchOne = async (region) => {
      const locale = region.storefront === "cn" ? "zh-CN" : "en-GB";
      const endpoint = `https://apps.apple.com/api/apps/v1/catalog/${region.storefront}/apps/${appId}?platform=web&l=${locale}&include=top-in-apps`;
      let error = "";
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          const response = await fetch(endpoint, { credentials: "omit", cache: "no-store" });
          const text = await response.text();
          if (!response.ok) throw new Error(`HTTP ${response.status}: ${text.slice(0, 240)}`);
          const json = JSON.parse(text);
          const items = json.data?.[0]?.relationships?.["top-in-apps"]?.data ?? [];
          return { ...region, status: "ok", recordCount: items.length, error: "", endpoint, response: json, fetchedAt: new Date().toISOString() };
        } catch (caught) {
          error = String(caught);
          await sleep(2000 * attempt + Math.floor(Math.random() * 500));
        }
      }
      return { ...region, status: "error", recordCount: 0, error, endpoint, response: null, fetchedAt: new Date().toISOString() };
    };
    const results = [];
    for (const region of batch) {
      results.push(await fetchOne(region));
      await sleep(120 + Math.floor(Math.random() * 160));
    }
    return results;
  }, { appId, batch });

  for (const result of results) {
    const filename = `${String(result.order).padStart(3, "0")}-${result.storefront}.json`;
    await fs.writeFile(path.join(outputDir, filename), `${JSON.stringify(result, null, 2)}\n`, "utf8");
    rows.push({ ...result, response: undefined });
  }
  console.log(`processed ${Math.min(offset + batch.length, storefronts.length)}/${storefronts.length}`);
}

const manifest = {
  appId,
  source: "Apple public App Store Catalog",
  mode: "top-in-apps",
  startedAt,
  completedAt: new Date().toISOString(),
  endpointTemplate: `https://apps.apple.com/api/apps/v1/catalog/{storefront}/apps/${appId}?platform=web&l={locale}&include=top-in-apps`,
  regions: rows,
};
await fs.writeFile(path.join(outputDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ requested: rows.length, ok: rows.filter((r) => r.status === "ok").length, failed: rows.filter((r) => r.status !== "ok").length, returnedRecords: rows.reduce((sum, r) => sum + (r.recordCount || 0), 0) }));
// CDP attach: do not browser.close() — that kills the shared headless Chrome.
try { await page.close({ runBeforeUnload: false }); } catch {}
