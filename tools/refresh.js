#!/usr/bin/env node
/**
 * Refresh OnionSignet's directory from clearnet sources only.
 *
 * Sources:
 *   - Alec Muffett, Real-World Onion Sites (CC BY-SA)
 *     https://github.com/alecmuffett/real-world-onion-sites
 *   - Freedom of the Press Foundation, SecureDrop public directory API
 *     https://securedrop.org/api/v1/directory/
 *
 * Optional: --verify-headers issues HTTP HEAD requests to *clearnet*
 * proof URLs only, looking for an Onion-Location header. It never
 * connects to .onion hosts, never uses Tor, and never scans third
 * parties beyond the proof URLs already cited in those lists.
 *
 * Usage:
 *   node tools/refresh.js
 *   node tools/refresh.js --verify-headers
 *   node tools/refresh.js --readme path --csv path --securedrop path --out path
 */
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
} from "./parse-sources.js";
import { parseOnion } from "../js/mirror.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const RWOS_README =
  "https://raw.githubusercontent.com/alecmuffett/real-world-onion-sites/master/README.md";
const RWOS_CSV =
  "https://raw.githubusercontent.com/alecmuffett/real-world-onion-sites/master/master.csv";
const SECUREDROP_API = "https://securedrop.org/api/v1/directory/";

const USER_AGENT =
  "OnionSignet-refresh/1.0 (+https://forrest-jones.github.io/onionsignet/; clearnet sources only; never fetches .onion)";

function arg(name, fallback) {
  const idx = process.argv.indexOf(name);
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1];
  return fallback;
}

function hasFlag(name) {
  return process.argv.includes(name);
}

async function fetchText(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "text/plain, text/markdown, text/csv, application/json, */*" },
    redirect: "follow",
  });
  if (!res.ok) throw new Error(`GET ${url} failed: ${res.status} ${res.statusText}`);
  return res.text();
}

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    redirect: "follow",
  });
  if (!res.ok) throw new Error(`GET ${url} failed: ${res.status} ${res.statusText}`);
  return res.json();
}

function isOnionHost(hostname) {
  return String(hostname || "")
    .replace(/\.$/, "")
    .toLowerCase()
    .endsWith(".onion");
}

/**
 * HEAD (then GET if needed) a clearnet proof URL for Onion-Location.
 * Refuses to follow any redirect that would land on an .onion host.
 */
export async function readOnionLocation(proofUrl, { timeoutMs = 10000 } = {}) {
  if (!isHttpUrl(proofUrl)) return { skipped: true, reason: "not-clearnet-url" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const head = await fetch(proofUrl, {
      method: "HEAD",
      redirect: "manual",
      signal: controller.signal,
      headers: { "User-Agent": USER_AGENT, Accept: "text/html" },
    });
    const header =
      head.headers.get("onion-location") ||
      head.headers.get("Onion-Location");
    if (header) return { ok: true, header: header.trim(), status: head.status };
    // Some servers skip custom headers on HEAD; try a short GET.
    if (head.status === 405 || head.status === 501 || !header) {
      const getRes = await fetch(proofUrl, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: { "User-Agent": USER_AGENT, Accept: "text/html", Range: "bytes=0-4095" },
      });
      const loc =
        getRes.headers.get("onion-location") ||
        getRes.headers.get("Onion-Location");
      if (isOnionHost(new URL(getRes.url).hostname)) {
        return { ok: false, reason: "redirected-to-onion" };
      }
      if (loc) return { ok: true, header: loc.trim(), status: getRes.status };
      return { ok: false, reason: "no-header", status: getRes.status };
    }
    return { ok: false, reason: "no-header", status: head.status };
  } catch (err) {
    return { ok: false, reason: err.name === "AbortError" ? "timeout" : String(err.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

async function verifyHeaders(entries, { concurrency = 4 } = {}) {
  const unique = new Map();
  for (const e of entries) {
    if (!isHttpUrl(e.proofUrl)) continue;
    if (!unique.has(e.proofUrl)) unique.set(e.proofUrl, []);
    unique.get(e.proofUrl).push(e);
  }
  const urls = [...unique.keys()];
  let cursor = 0;
  let found = 0;
  async function worker() {
    while (cursor < urls.length) {
      const url = urls[cursor++];
      const result = await readOnionLocation(url);
      const group = unique.get(url);
      for (const entry of group) {
        if (result.ok && result.header) {
          entry.onionLocationHeader = result.header;
          const parsed = parseOnion(result.header);
          entry.onionLocationMatches =
            parsed.ok && parsed.key && parsed.key === entry.key;
          found += 1;
        }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, urls.length) }, () => worker()));
  return { checked: urls.length, found };
}

async function main() {
  const outPath = path.resolve(arg("--out", path.join(ROOT, "data", "directory.json")));
  const verify = hasFlag("--verify-headers");
  const readmePath = arg("--readme", null);
  const csvPath = arg("--csv", null);
  const sdPath = arg("--securedrop", null);

  let readmeText;
  let csvText;
  let sdJson;
  const sourceNotes = [];

  if (readmePath) {
    readmeText = fs.readFileSync(readmePath, "utf8");
    sourceNotes.push({ name: "real-world-onion-sites README", from: readmePath });
  } else {
    readmeText = await fetchText(RWOS_README);
    sourceNotes.push({ name: "real-world-onion-sites README", from: RWOS_README });
  }

  if (csvPath) {
    csvText = fs.readFileSync(csvPath, "utf8");
    sourceNotes.push({ name: "real-world-onion-sites master.csv", from: csvPath });
  } else {
    try {
      csvText = await fetchText(RWOS_CSV);
      sourceNotes.push({ name: "real-world-onion-sites master.csv", from: RWOS_CSV });
    } catch (err) {
      console.warn("CSV fetch failed, continuing with README only:", err.message);
      csvText = "";
    }
  }

  if (sdPath) {
    sdJson = JSON.parse(fs.readFileSync(sdPath, "utf8"));
    sourceNotes.push({ name: "SecureDrop directory", from: sdPath });
  } else {
    sdJson = await fetchJson(SECUREDROP_API);
    sourceNotes.push({ name: "SecureDrop directory API", from: SECUREDROP_API });
  }

  const rwosRaw = parseRwosReadme(readmeText);
  const csvRows = csvText ? parseCsv(csvText) : [];
  const rwos = compileRwosEntries(rwosRaw, csvRows);
  const securedrop = compileSecuredropEntries(sdJson);
  let entries = mergeDirectories(rwos, securedrop);

  let headerStats = null;
  if (verify) {
    headerStats = await verifyHeaders(entries);
    sourceNotes.push({
      name: "Onion-Location header check (clearnet proof URLs only)",
      from: "HEAD/GET of cited proof URLs",
      checked: headerStats.checked,
      found: headerStats.found,
    });
  }

  const errors = validateDirectory(entries);
  if (errors.length) {
    console.error("Directory validation failed:");
    for (const e of errors) console.error(" -", e);
    process.exit(1);
  }

  const generatedAt = new Date().toISOString();
  const payload = {
    generatedAt,
    attribution: {
      license: "CC BY-SA 4.0",
      notice:
        "The compiled directory is adapted from Real-World Onion Sites by Alec Muffett (CC BY-SA) and from the public SecureDrop directory published by Freedom of the Press Foundation. Changes: restructuring into a JSON register, category grouping, family labels, and mirror-check metadata. Share-alike applies to this compiled data.",
      sources: [
        {
          name: "Real-World Onion Sites",
          author: "Alec Muffett",
          url: "https://github.com/alecmuffett/real-world-onion-sites",
          license: "CC BY-SA",
        },
        {
          name: "SecureDrop directory",
          author: "Freedom of the Press Foundation",
          url: "https://securedrop.org/directory/",
          api: SECUREDROP_API,
        },
      ],
    },
    policy: {
      connectsToOnion: false,
      scansThirdParties: false,
      detectsHoneypots: false,
      includesMarketplaces: false,
    },
    counts: {
      total: entries.length,
      verified: entries.filter((e) => e.proofKind !== "unconfirmed").length,
      unconfirmed: entries.filter((e) => e.proofKind === "unconfirmed").length,
      securedrop: entries.filter((e) => e.category === "SecureDrop").length,
    },
    fetchLog: sourceNotes,
    headerStats,
    entries,
  };

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2) + "\n");
  console.log(
    `Wrote ${entries.length} entries (${payload.counts.verified} with proof, ${payload.counts.unconfirmed} unconfirmed) to ${path.relative(ROOT, outPath)}`
  );
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
