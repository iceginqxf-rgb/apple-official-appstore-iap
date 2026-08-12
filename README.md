# apple-official-appstore-iap

Agent skill: collect App Store IAP / subscription tiers from **Apple public Catalog** (`top-in-apps`) plus third-party supplements (default: [appstoreprice.org](https://appstoreprice.org)), merge, and deliver client Excel packs.

## Install

### Hermes

```bash
# from GitHub skill identifier / URL (after push)
hermes skills install https://raw.githubusercontent.com/iceginqxf-rgb/apple-official-appstore-iap/main/SKILL.md --category research -y
# or clone whole skill tree:
git clone https://github.com/iceginqxf-rgb/apple-official-appstore-iap.git \
  ~/.hermes/profiles/<profile>/skills/research/apple-official-appstore-iap
```

### Codex / Claude Code / Factory (skills folder)

```bash
git clone https://github.com/iceginqxf-rgb/apple-official-appstore-iap.git \
  ~/.codex/skills/apple-official-appstore-iap
# Factory / agents tree:
git clone https://github.com/iceginqxf-rgb/apple-official-appstore-iap.git \
  ~/.agents/skills/apple-official-appstore-iap
```

Then install Node deps once (for collectors):

```bash
cd <skill-dir> && npm i
# first-time Playwright browsers if needed:
npx playwright install chromium
```

## Client deliverable convention

Per App → **two single-sheet Excel files** (clients often cannot use multi-sheet workbooks):

| File | Money |
|------|--------|
| `{App}-套餐汇总.xlsx` | RMB only; countries merged |
| `{App}-明细.xlsx` | Local currency only (`本地币种` + `当地价格`) |

Do not label “官方/三方” on customer files.

## Runtime notes

- Official collector: headless Chrome CDP (default `9335`) + `scripts/collect_top_in_apps.mjs`
- Respect HTTP 429; do not `browser.close()` on shared CDP Chrome
- Mac apps: Catalog `platform=mac`
- Full workflow: see `SKILL.md`

## License

MIT (skill content for agent use). Public App Store data only; no ASC auth bypass.
