import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseCsv,
  parseRwosReadme,
  compileRwosEntries,
  compileSecuredropEntries,
  mergeDirectories,
  validateDirectory,
  isHttpUrl,
  familyOf,
  CATEGORY_MAP,
} from "../tools/parse-sources.js";
import { parseOnion } from "../js/mirror.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "data", "directory.json");

const FIXTURE_README = `# Real-World Onion Sites
- licensed: cc-by-sa
- author/editor: alec muffett

## News

### [The New York Times](https://nytimesn7cgmftshazwhfgzm37qxb44r64ytbb2dj3x62d2lljsciiyd.onion/)
* transport: :closed_lock_with_key: **HTTPS**
* link: [https://nytimesn7cgmftshazwhfgzm37qxb44r64ytbb2dj3x62d2lljsciiyd.onion/](https://nytimesn7cgmftshazwhfgzm37qxb44r64ytbb2dj3x62d2lljsciiyd.onion/)
* plain: \`https://nytimesn7cgmftshazwhfgzm37qxb44r64ytbb2dj3x62d2lljsciiyd.onion/\`
* proof: :lock: see tls/ssl certificate

### [BBC](https://www.bbcnewsd73hkzno2ini43t4gblxvycyac5aw4gnv7t2rccijh7745uqd.onion/)
* transport: :closed_lock_with_key: **HTTPS**
* proof: [link](https://www.bbc.co.uk/news/technology-50150981)

### [BBC News /swahili | Swahili](https://www.bbcnewsd73hkzno2ini43t4gblxvycyac5aw4gnv7t2rccijh7745uqd.onion/swahili)
* transport: :closed_lock_with_key: **HTTPS**
* proof: :lock: see tls/ssl certificate

## Civil Society and Community

### [WikiFesad](https://hyfs2rd42ij4opqkdxzycb7dolzwjtbmmm4mbpohc57mm76u6iyurxqd.onion/)
* transport: :closed_lock_with_key: **HTTPS**
* proof: :crystal_ball: to be confirmed

## Search Engines

### [DuckDuckGo Search](https://duckduckgogg42xjoc72x3sjasowoarfbgcmvfimaftt6twagswzczad.onion/)
* transport: :closed_lock_with_key: **HTTPS**
* proof: :lock: see tls/ssl certificate

## Footnotes
ignore this section
`;

const FIXTURE_CSV = `category,flaky,site_name,onion_url,onion_name,proof_url,comment
News,,The New York Times,https://nytimesn7cgmftshazwhfgzm37qxb44r64ytbb2dj3x62d2lljsciiyd.onion/,,ssl,flagship
News,,BBC,https://www.bbcnewsd73hkzno2ini43t4gblxvycyac5aw4gnv7t2rccijh7745uqd.onion/,,https://www.bbc.co.uk/news/technology-50150981,
`;

const FIXTURE_SD = [
  {
    title: "New York Times",
    slug: "new-york-times",
    directory_url: "https://securedrop.org/directory/new-york-times/",
    landing_page_url: "https://www.nytimes.com/tips",
    onion_address: "ej3kv4ebuugcmuwxctx5ic7zxh73rnxt42soi3tdneu2c2em55thufqd.onion",
    onion_name: "nytimes.securedrop.tor.onion",
    organization_url: "https://www.nytimes.com/",
    organization_description: "The New York Times.",
    countries: ["United States"],
    languages: ["English"],
  },
];

test("parseCsv: reads header rows and quoted-safe fields", () => {
  const rows = parseCsv(FIXTURE_CSV);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].site_name, "The New York Times");
  assert.equal(rows[1].proof_url.startsWith("https://"), true);
});

test("parseRwosReadme: extracts names, onion urls, and proof kinds", () => {
  const entries = parseRwosReadme(FIXTURE_README);
  assert.equal(entries.length, 5);
  const bbc = entries.find((e) => e.name === "BBC");
  assert.equal(bbc.proofUrl, "https://www.bbc.co.uk/news/technology-50150981");
  const nyt = entries.find((e) => e.name === "The New York Times");
  assert.match(nyt.proofRaw, /tls|ssl/);
  const tbc = entries.find((e) => e.name === "WikiFesad");
  assert.match(tbc.proofRaw, /to be confirmed/);
  assert.equal(entries.some((e) => e.categoryRaw === "Footnotes"), false);
});

test("compileRwosEntries: BBC language edition inherits the BBC announcement", () => {
  const compiled = compileRwosEntries(parseRwosReadme(FIXTURE_README), parseCsv(FIXTURE_CSV));
  const swahili = compiled.find((e) => /Swahili/i.test(e.name));
  assert.ok(swahili);
  assert.equal(swahili.family, "BBC");
  assert.equal(swahili.proofUrl, "https://www.bbc.co.uk/news/technology-50150981");
  assert.equal(swahili.proofKind, "organization-family");
  const tbc = compiled.find((e) => e.name === "WikiFesad");
  assert.equal(tbc.proofKind, "unconfirmed");
  assert.ok(tbc.sourceUrl.includes("github.com/alecmuffett/real-world-onion-sites"));
});

test("compileSecuredropEntries: uses the official directory and landing page", () => {
  const [entry] = compileSecuredropEntries(FIXTURE_SD);
  assert.equal(entry.category, "SecureDrop");
  assert.equal(entry.onionName, "nytimes.securedrop.tor.onion");
  assert.equal(entry.proofUrl, "https://www.nytimes.com/tips");
  assert.equal(entry.sourceUrl, "https://securedrop.org/directory/new-york-times/");
  assert.equal(entry.key, "ej3kv4ebuugcmuwxctx5ic7zxh73rnxt42soi3tdneu2c2em55thufqd");
});

test("mergeDirectories: SecureDrop and news site of the same org stay distinct", () => {
  const rwos = compileRwosEntries(parseRwosReadme(FIXTURE_README), parseCsv(FIXTURE_CSV));
  const sd = compileSecuredropEntries(FIXTURE_SD);
  const merged = mergeDirectories(rwos, sd);
  const nytNews = merged.filter((e) => /New York Times/i.test(e.name));
  assert.ok(nytNews.length >= 2);
  const keys = new Set(nytNews.map((e) => e.key));
  assert.ok(keys.size >= 2, "news onion and SecureDrop onion must not collapse");
});

test("mergeDirectories: language editions that share a v3 key stay distinct", () => {
  const merged = mergeDirectories(
    compileRwosEntries(parseRwosReadme(FIXTURE_README), parseCsv(FIXTURE_CSV)),
    compileSecuredropEntries(FIXTURE_SD)
  );
  const bbc = merged.filter((e) => e.family === "BBC");
  assert.ok(bbc.length >= 2);
  const keys = new Set(bbc.map((e) => e.key));
  assert.equal(keys.size, 1, "fixture BBC editions share one key");
  const paths = new Set(bbc.map((e) => e.onionUrl));
  assert.equal(paths.size, bbc.length);
  const swahili = bbc.find((e) => /Swahili/i.test(e.name));
  assert.equal(swahili.proofKind, "organization-family");
  assert.equal(swahili.proofUrl, "https://www.bbc.co.uk/news/technology-50150981");
});

test("validateDirectory: fixture compile is clean", () => {
  const merged = mergeDirectories(
    compileRwosEntries(parseRwosReadme(FIXTURE_README), parseCsv(FIXTURE_CSV)),
    compileSecuredropEntries(FIXTURE_SD)
  );
  const errors = validateDirectory(merged);
  assert.deepEqual(errors, []);
});

test("validateDirectory: catches missing proof and bad keys", () => {
  const errors = validateDirectory([
    {
      id: "x",
      name: "Bad",
      category: "News",
      host: "not-onion.example",
      key: "short",
      proofUrl: "ftp://x",
      sourceUrl: "",
      proofKind: "",
      source: "",
    },
  ]);
  assert.ok(errors.length >= 4);
});

test("validateDirectory: empty list fails", () => {
  assert.ok(validateDirectory([]).length > 0);
});

test("isHttpUrl: accepts clearnet http(s) and rejects onions or junk", () => {
  assert.equal(isHttpUrl("https://www.bbc.co.uk/news"), true);
  assert.equal(isHttpUrl("http://example.com"), true);
  assert.equal(isHttpUrl("https://foo.onion/"), false);
  assert.equal(isHttpUrl("ssl"), false);
  assert.equal(isHttpUrl(""), false);
});

test("familyOf and CATEGORY_MAP cover the advertised groups", () => {
  assert.equal(CATEGORY_MAP["News BBC World Service"], "News");
  assert.equal(CATEGORY_MAP.SecureDrop, "SecureDrop");
  assert.equal(
    familyOf({ name: "BBC News /swahili | Swahili", categoryRaw: "News BBC World Service", category: "News" }),
    "BBC"
  );
  assert.equal(
    familyOf({ name: "Riseup Home", categoryRaw: "Civil Society and Community", category: "Civil Society" }),
    "Riseup"
  );
});

test("shipped directory.json exists, validates, and never points proof at an onion", () => {
  assert.equal(fs.existsSync(DATA), true, "data/directory.json must be built before tests; run node tools/refresh.js");
  const payload = JSON.parse(fs.readFileSync(DATA, "utf8"));
  assert.ok(payload.generatedAt);
  assert.equal(payload.policy.connectsToOnion, false);
  assert.equal(payload.policy.detectsHoneypots, false);
  assert.equal(payload.policy.includesMarketplaces, false);
  assert.ok(payload.entries.length >= 100);
  const errors = validateDirectory(payload.entries);
  assert.deepEqual(errors, []);
  for (const e of payload.entries) {
    const parsed = parseOnion(e.onionUrl);
    assert.equal(parsed.ok, true, e.name);
    assert.notEqual(parsed.version, 2, e.name);
    if (e.proofUrl) {
      assert.equal(/\.onion(\/|$)/i.test(new URL(e.proofUrl).hostname), false, e.name);
    }
  }
  const categories = new Set(payload.entries.map((e) => e.category));
  for (const needed of ["News", "SecureDrop", "Search", "Tech & Privacy", "Government"]) {
    assert.ok(categories.has(needed), "missing category " + needed);
  }
});

test("shipped directory attributes Alec Muffett and SecureDrop, under share-alike", () => {
  const payload = JSON.parse(fs.readFileSync(DATA, "utf8"));
  assert.match(payload.attribution.license, /CC BY-SA/);
  const names = payload.attribution.sources.map((s) => s.name).join(" ");
  assert.match(names, /Real-World Onion Sites/);
  assert.match(names, /SecureDrop/);
});

test("shipped directory includes well-known official services", () => {
  const payload = JSON.parse(fs.readFileSync(DATA, "utf8"));
  const blob = payload.entries.map((e) => e.name).join(" | ");
  assert.match(blob, /New York Times/);
  assert.match(blob, /BBC/);
  assert.match(blob, /DuckDuckGo/);
  assert.match(blob, /ProPublica/);
  assert.match(blob, /CIA|Central Intelligence Agency/);
});
