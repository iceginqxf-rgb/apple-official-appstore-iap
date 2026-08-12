---
name: apple-official-appstore-iap
description: >-
  Collect App Store IAP/subscription tiers and regional prices from Apple public
  Catalog (top-in-apps) plus third-party supplements (e.g. appstoreprice.org), then
  merge for client delivery. Use when user needs package names, offerName/档位标识,
  CNY prices, coverage countries, or weekly multi-app price updates.
---

# App Store IAP multi-source collection

## Overview

Weekly-style job: collect public in-app purchase / subscription display data for one or more Apps, **merge sources**, deliver **one client workbook per App with exactly two sheets**.

| Layer | Role |
|-------|------|
| **官方** Apple Catalog `top-in-apps` | Authoritative current public display; has real `offerName`; **~10 tiers per storefront** |
| **三方** (extensible) | Long-tail tiers / extra regions Apple top-10 omits; must expose **Apple `offerName`** (or map to it) |
| **客户交付** | Single merged view — **do not** tell the client “官方 vs 三方” |

This is **not** App Store Connect full inventory. For owned-app completeness, use ASC API/export.

## Sources

### A. Official (required)

Endpoint per lowercase storefront:

```text
https://apps.apple.com/api/apps/v1/catalog/{storefront}/apps/{app_id}?platform=web&l={locale}&include=top-in-apps
```

- Region list: `assets/apple-storefronts.json` (175).
- `platform=web` for iPhone/iPad; **Mac apps need `platform=mac`** (separate Adam ID → separate App).
- Field map from `data[0].relationships["top-in-apps"].data[]`:
  - `attributes.name` → 套餐名称
  - `attributes.offerName` → **档位标识（App）**（客户常称 subscriptionId）
  - `attributes.offers[0].recurringSubscriptionPeriod` → 时长（`P1M`/`P3M`/`P1Y`/`P7D`…）
  - `attributes.offers[0].currencyCode` / `price` → 本地币种 / 当地价格
  - `id` → Apple 内购 Adam ID；**不要**当作 offerName

### B. Third parties (plug-in list; grow over time)

Default first party supplement:

| Source id | URL | Notes |
|-----------|-----|--------|
| `appstoreprice.org` | `https://appstoreprice.org/en/apps/{app_id}` | Next.js RSC HTML; field `subscriptionId` = **Apple offerName**; may keep delisted long-tail; public page only |

**Rules for any third party:**

1. Prefer sources that expose **Apple `offerName` / product id string**.
2. If only site-numeric ids (e.g. viewappprice.com): map by display name via official + appstoreprice; **unmapped → leave 档位标识 empty**; never ship `viewappprice:123` as 档位标识 unless user asks for internal debug.
3. New third parties: add a source id + parser; keep raw under workdir; merge with same keys below.
4. Do not login-wall bypass / CAPTCHA abuse.

### C. Rate limits (official)

- HTTP **429** ≠ empty region. Back off (tens of seconds), retry; mark failed only after sustained failure.
- After heavy 429, cool down (minutes) or slow to multi-second spacing; prefer resume-from-disk collectors.
- CDP collectors: **do not** `browser.close()` on a shared headless Chrome (kills the browser). Close the page only; kill Chrome when the whole job ends.
- 404 on catalog → treat as empty storefront (app not sold there), not a hard crash.

## Headless official collect

Separate temp Chrome + CDP (default port 9335); Playwright connectOverCDP; scripts in `scripts/`:

```bash
profile=$(mktemp -d /tmp/apple-iap-headless.XXXXXX)
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --headless=new --disable-gpu --no-first-run --no-default-browser-check \
  --user-data-dir="$profile" --remote-debugging-port=9335 about:blank &
# then:
node scripts/collect_top_in_apps.mjs <app_id> <raw_dir>
node scripts/retry_top_in_apps.mjs <app_id> <raw_dir>   # only failed storefronts
```

Playwright: from skill root run `npm i` (see `package.json`); collectors `import { chromium } from "playwright"`. Optionally `npx playwright install chromium`.

## Workdir layout (internal)

```text
docs/deliverables/<task>/
  _work/ or /tmp/.../          # raw dumps OK
    {App}/official-raw/*.json
    {App}/asp-raw/products.json   # per third-party folder as needed
  客户交付/                    # ONLY this goes to customer by default
    {App}-套餐汇总.xlsx          # single sheet
    {App}-明细.xlsx              # single sheet
    {App}-套餐汇总.csv
    {App}-明细.csv
  # optional internal QA (not for client):
  {App}-官方/  {App}-三方-appstoreprice/  ...
```

Keep per-source raw/QA separate while collecting. **Customer pack = merged only; two files per App (no multi-sheet).**

## Merge rules

Identity:

- Tier key: **`offerName` / 档位标识（App）** — never dedupe by display name alone.
- Detail key: **`(offerName, 国家代码)`**.

Conflict:

- Detail: **official wins** on same `(offerName, country)`; third-party-only rows append.
- Multiple third parties: define priority order (default: official > appstoreprice.org > others); document if user overrides.

Pricing split (important):

| Sheet | Money columns | Rule |
|-------|----------------|------|
| **明细** | `本地币种` + `当地价格` only | **Keep local currency amounts.** Do **not** put RMB on the detail sheet for client delivery. |
| **套餐汇总** | `人民币价格` only (single number per tier) | **Convert to RMB** here. |

CNY rules **only for 套餐汇总**:

1. Have `cn` observation → use CN local price (already CNY).
2. Else `us` → convert with FX.
3. Else any successful storefront → convert.
4. FX: `https://open.er-api.com/v6/latest/CNY` → `cny = local / rate[currency]`. SSL flaky on some Python → try curl/certifi; don’t block whole job.
5. Customer RMB numbers: **pure number**, no “换算自XX” unless user asks.

Internal QA may still compute RMB on detail if useful — **strip it before client pack.**

Coverage countries: union of Chinese region names actually observed this run;顿号 join.

## Client delivery (default — what customer sees)

**One App → two separate `.xlsx` files (one sheet each).**  
Many clients struggle with multiple sheets in one workbook — **do not pack 汇总+明细 into one multi-sheet file** unless the user explicitly wants that.

No 来源 column. No “官方/三方” wording.

| File | Sheet name | Content |
|------|------------|---------|
| `{App}-套餐汇总.xlsx` | `套餐汇总` | One row per tier; countries merged; **RMB only** |
| `{App}-明细.xlsx` | `明细` | Full region×tier rows; **local currency only** |

Optional CSV twins: `{App}-套餐汇总.csv` / `{App}-明细.csv` (`utf-8-sig`).

Batch of N apps → **2N Excel files**. Avoid a multi-app multi-sheet “总表” for the same audience unless asked.

### Sheet 1 file — `套餐汇总`（按套餐，国家合并）

| 列 | 规则 |
|----|------|
| 套餐名称 | Prefer `cn` name; else most common name |
| 档位标识（App） | `offerName` |
| 人民币价格 | **RMB only** — CNY rules above |
| 覆盖国家 | Merged country names |
| 更新时间 | One timestamp for the table (latest fetch this run) |

### Sheet 2 file — `明细`（完整明细）

| 列 |
|----|
| 序号、套餐名称、时长、国家/地区、国家代码、本地币种、当地价格、档位标识（App）、抓取时间 |

- 明细保留 **当地币种金额**（`本地币种` + `当地价格`）。
- **不要**客户明细里的 `人民币价格` 列。
- 明细 **omit** 来源 for client (keep 来源 only in internal QA files if needed).

时长 map: `P1M`→1个月, `P3M`→3个月, `P1Y`/`P12M`→1年, `P7D`/`P1W`→1周; else raw or empty.

## Country names (Chinese)

Use Chinese names in outputs, not English storefront table names. Common map:

`af=阿富汗, al=阿尔巴尼亚, dz=阿尔及利亚, ao=安哥拉, ar=阿根廷, am=亚美尼亚, au=澳大利亚, at=奥地利, az=阿塞拜疆, bh=巴林, bd=孟加拉国, bb=巴巴多斯, by=白俄罗斯, be=比利时, bz=伯利兹, bj=贝宁, bt=不丹, bo=玻利维亚, ba=波黑, bw=博茨瓦纳, br=巴西, bn=文莱, bg=保加利亚, bf=布基纳法索, kh=柬埔寨, cm=喀麦隆, ca=加拿大, cv=佛得角, ky=开曼群岛, cl=智利, cn=中国, co=哥伦比亚, cd=刚果（金）, cg=刚果（布）, cr=哥斯达黎加, ci=科特迪瓦, hr=克罗地亚, cy=塞浦路斯, cz=捷克, dk=丹麦, dm=多米尼克, do=多米尼加, ec=厄瓜多尔, eg=埃及, sv=萨尔瓦多, ee=爱沙尼亚, sz=斯威士兰, fj=斐济, fi=芬兰, fr=法国, ga=加蓬, gm=冈比亚, ge=格鲁吉亚, de=德国, gh=加纳, gr=希腊, gt=危地马拉, gw=几内亚比绍, gy=圭亚那, hn=洪都拉斯, hk=中国香港, hu=匈牙利, is=冰岛, id=印度尼西亚, iq=伊拉克, ie=爱尔兰, il=以色列, it=意大利, jm=牙买加, jp=日本, jo=约旦, kz=哈萨克斯坦, ke=肯尼亚, xk=科索沃, kw=科威特, kg=吉尔吉斯斯坦, la=老挝, lv=拉脱维亚, lb=黎巴嫩, lr=利比里亚, ly=利比亚, lt=立陶宛, lu=卢森堡, mo=中国澳门, mg=马达加斯加, mw=马拉维, my=马来西亚, mv=马尔代夫, ml=马里, mt=马耳他, mr=毛里塔尼亚, mu=毛里求斯, mx=墨西哥, fm=密克罗尼西亚, md=摩尔多瓦, mn=蒙古, me=黑山, ms=蒙特塞拉特, ma=摩洛哥, mz=莫桑比克, mm=缅甸, na=纳米比亚, nr=瑙鲁, np=尼泊尔, nl=荷兰, nz=新西兰, ni=尼加拉瓜, ne=尼日尔, ng=尼日利亚, mk=北马其顿, no=挪威, om=阿曼, pk=巴基斯坦, pw=帕劳, pa=巴拿马, pg=巴布亚新几内亚, py=巴拉圭, pe=秘鲁, ph=菲律宾, pl=波兰, pt=葡萄牙, qa=卡塔尔, kr=韩国, ro=罗马尼亚, ru=俄罗斯, rw=卢旺达, sa=沙特阿拉伯, sn=塞内加尔, rs=塞尔维亚, sc=塞舌尔, sl=塞拉利昂, sg=新加坡, sk=斯洛伐克, si=斯洛文尼亚, sb=所罗门群岛, za=南非, es=西班牙, lk=斯里兰卡, kn=圣基茨和尼维斯, lc=圣卢西亚, vc=圣文森特和格林纳丁斯, sr=苏里南, se=瑞典, ch=瑞士, tw=中国台湾, tj=塔吉克斯坦, tz=坦桑尼亚, th=泰国, to=汤加, tt=特立尼达和多巴哥, tn=突尼斯, tr=土耳其, tm=土库曼斯坦, tc=特克斯和凯科斯群岛, ug=乌干达, ua=乌克兰, ae=阿联酋, gb=英国, us=美国, uy=乌拉圭, uz=乌兹别克斯坦, vu=瓦努阿图, ve=委内瑞拉, vn=越南, ye=也门, zm=赞比亚, zw=津巴布韦`

Unknown storefront → English fallback, then extend map.

## appstoreprice.org parse notes

- Wait **domcontentloaded + settle** (e.g. 10–15s); **avoid `networkidle`**.
- HTML often escapes JSON as `\"` — unescape before extracting `"subscriptions"` arrays.
- Shape: `subscriptionId`, `name`/`nameZh`, `period`, `prices[{region, regionName, currency, price, priceCny, observedAt}]`.
- Some apps only have CN on that site (e.g. 醒图) while others have 30+ regions — accept site coverage as-is.

## Default job checklist

1. Resolve App Adam IDs (iTunes lookup / App Store URL).
2. Official collect (slow/resume if 429) → raw.
3. Each configured third party → raw.
4. Merge → **客户交付/** `{App}-套餐汇总.xlsx` + `{App}-明细.xlsx`（各单 sheet）.
5. Smoke: tier counts, cn price sanity, non-empty 档位标识 rate.
6. Kill headless Chrome.

## Dual-maintain (temporary)

Until Hermes-only is stable, patch local trees after GitHub updates:

- `~/.agents/skills/apple-official-appstore-iap/`
- `~/.codex/skills/apple-official-appstore-iap/`
- `$HERMES_HOME/skills/research/apple-official-appstore-iap/`

**Published source of truth:** https://github.com/iceginqxf-rgb/apple-official-appstore-iap  
Other devices install from this repo (see `README.md`).

## Reference runs

- `docs/deliverables/iap-20260812/客户交付/` — 醒图 / Wink / 美颜相机 client pack
- `docs/deliverables/meitu-iap-prices/` — earlier dual-source
- Droid session: `d51932a4-8dc5-4b18-80ab-8ebdaee84a4d`

## Limits and authorization

Public data or authorized apps only. No login-wall / CAPTCHA / attestation bypass. If exact completeness matters, use App Store Connect — do not present public+third-party merge as ASC-complete.
