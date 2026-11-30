/**
 * Parse curated clearnet sources into OnionSignet directory entries.
 * Never fetches or contacts .onion hosts.
 */
import { parseOnion, vanityPrefix } from "../js/mirror.js";

export const CATEGORY_MAP = {
  Blogs: "Blogs",
  "Civil Society and Community": "Civil Society",
  Education: "Education",
  Government: "Government",
  News: "News",
  "News BBC World Service": "News",
  "News Deutsche Welle World": "News",
  "News RFERL & VOA": "News",
  "Search Engines": "Search",
  "Social Networks": "Social",
  "Tech and Software": "Tech & Privacy",
  "Web and Internet": "Internet",
  SecureDrop: "SecureDrop",
  "Flaky Sites": "News",
};

export const CATEGORY_ORDER = [
  "News",
  "SecureDrop",
  "Search",
  "Tech & Privacy",
  "Civil Society",
  "Government",
  "Social",
  "Education",
  "Internet",
  "Blogs",
];

const FAMILY_RULES = [
  { family: "BBC", test: (e) => /^BBC\b/i.test(e.name) || /BBC World Service/i.test(e.categoryRaw) },
  { family: "Deutsche Welle", test: (e) => /Deutsche Welle|\bDW\b/i.test(e.categoryRaw) || /^DW\b|Deutsche Welle/i.test(e.name) },
  { family: "RFERL & VOA", test: (e) => /RFERL|Voice of America|\bVOA\b/i.test(e.categoryRaw + " " + e.name) },
  { family: "Bellingcat", test: (e) => /^Bellingcat/i.test(e.name) },
  { family: "Riseup", test: (e) => /^Riseup/i.test(e.name) },
  { family: "Systemli", test: (e) => /^Systemli/i.test(e.name) },
  { family: "Whonix", test: (e) => /^Whonix/i.test(e.name) },
  { family: "The New York Times", test: (e) => /New York Times/i.test(e.name) && e.category !== "SecureDrop" },
];

export function familyOf(entry) {
  for (const rule of FAMILY_RULES) {
    if (rule.test(entry)) return rule.family;
  }
  return entry.name;
}

export function isHttpUrl(value) {
  if (!value || typeof value !== "string") return false;
  try {
    const u = new URL(value);
    return (u.protocol === "http:" || u.protocol === "https:") && !u.hostname.endsWith(".onion");
  } catch {
    return false;
  }
}

export function parseCsv(text) {
  const lines = String(text).replace(/^\uFEFF/, "").split(/\r?\n/);
  if (!lines.length) return [];
  const header = splitCsvLine(lines[0]).map((h) => h.trim());
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const cols = splitCsvLine(lines[i]);
    const row = {};
    header.forEach((h, idx) => {
      row[h] = cols[idx] == null ? "" : cols[idx];
    });
    rows.push(row);
  }
  return rows;
}

function splitCsvLine(line) {
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else cur += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

/**
 * Parse the published RWOS README.md into entry records.
 */
export function parseRwosReadme(markdown) {
  const text = String(markdown);
  const entries = [];
  let currentCat = null;
  let cur = null;

  const skipHeadings = new Set([
    "Index",
    "Legend/Key for Symbols",
    "Regarding Updates and Suggestions",
    "Footnotes",
    "Real-World Onion Sites",
    "[Real-World Onion Sites](#index)",
  ]);

  const flush = () => {
    if (cur) entries.push(cur);
    cur = null;
  };

  for (const line of text.split(/\r?\n/)) {
    const heading = line.match(/^##\s+(.+?)\s*$/);
    if (heading) {
      flush();
      const title = heading[1].replace(/\[(.+?)\]\(.+?\)/, "$1").trim();
      if (skipHeadings.has(title) || title.startsWith("[")) {
        currentCat = null;
        if (title === "Footnotes") break;
        continue;
      }
      currentCat = title;
      continue;
    }
    const item = line.match(/^###\s+\[(.+?)\]\((.+?)\)\s*$/);
    if (item && currentCat) {
      flush();
      cur = {
        name: item[1],
        onionUrl: item[2],
        categoryRaw: currentCat,
        proofUrl: null,
        proofRaw: null,
        transport: null,
        comment: "",
        flaky: currentCat === "Flaky Sites",
      };
      continue;
    }
    if (!cur) continue;
    if (line.includes("transport:")) {
      cur.transport = /HTTPS/i.test(line) ? "https" : /HTTP/i.test(line) ? "http" : null;
    }
    const proofLink = line.match(/^\*\s+proof:\s+\[link\]\((.+?)\)/);
    if (proofLink) {
      cur.proofUrl = proofLink[1];
      continue;
    }
    const proofRaw = line.match(/^\*\s+proof:\s+(.+?)\s*$/);
    if (proofRaw) {
      cur.proofRaw = proofRaw[1]
        .replace(/:[a-z0-9_+-]+:/gi, "")
        .replace(/\*\*/g, "")
        .trim()
        .toLowerCase();
    }
  }
  flush();
  return entries;
}

export function proofKindFromRwos(entry) {
  if (isHttpUrl(entry.proofUrl)) return "organization";
  const raw = (entry.proofRaw || "").toLowerCase();
  if (raw.includes("to be confirmed") || raw === "tbc") return "unconfirmed";
  if (raw.includes("tls") || raw.includes("ssl") || raw.includes("certificate")) return "rwos-tls";
  return "curated";
}

/**
 * Inherit a parent organization's official announcement as additional proof
 * for language editions that RWOS annotated only as "see TLS/SSL certificate".
 */
export function inheritedProofs(entries) {
  // Only reuse an official announcement within a language/edition family
  // (BBC, DW, Bellingcat, ...). Never borrow a SecureDrop tips page as
  // proof for a news site, or vice versa.
  const byFamilyProof = new Map();
  for (const e of entries) {
    if (!isHttpUrl(e.proofUrl)) continue;
    if (e.categoryRaw === "SecureDrop") continue;
    const family = familyOf({
      name: e.name,
      categoryRaw: e.categoryRaw,
      category: CATEGORY_MAP[e.categoryRaw] || e.categoryRaw,
    });
    // Only inherit inside named language/edition families, including
    // the parent service whose name matches the family (e.g. "BBC").
    if (!FAMILY_RULES.some((rule) => rule.family === family)) continue;
    const key = family;
    if (!byFamilyProof.has(key)) byFamilyProof.set(key, e.proofUrl);
  }
  return byFamilyProof;
}

export function rwosEntryUrl(name) {
  const anchor = String(name)
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
  return `https://github.com/alecmuffett/real-world-onion-sites#${encodeURIComponent(anchor)}`;
}

export function compileRwosEntries(readmeEntries, csvRows = []) {
  const csvByKey = new Map();
  for (const row of csvRows) {
    const parsed = parseOnion(row.onion_url || row.onionUrl || "");
    if (parsed.ok && parsed.key) {
      csvByKey.set(parsed.key + "|" + (row.site_name || "").trim(), row);
    }
  }

  const compiled = [];
  const familyProofs = inheritedProofs(readmeEntries);

  for (const raw of readmeEntries) {
    const parsed = parseOnion(raw.onionUrl);
    if (!parsed.ok || parsed.version === 2) continue;

    const category = CATEGORY_MAP[raw.categoryRaw] || raw.categoryRaw;
    const entryStub = {
      name: raw.name,
      category,
      categoryRaw: raw.categoryRaw,
    };
    const family = familyOf(entryStub);
    const csv = csvByKey.get((parsed.key || "") + "|" + raw.name) || {};
    const flaky = raw.flaky || String(csv.flaky || "").toUpperCase() === "TRUE";

    let proofUrl = isHttpUrl(raw.proofUrl) ? raw.proofUrl : null;
    let proofKind = proofKindFromRwos(raw);
    if (!proofUrl && familyProofs.has(family) && proofKind === "rwos-tls") {
      proofUrl = familyProofs.get(family);
      proofKind = "organization-family";
    }
    const sourceUrl = rwosEntryUrl(raw.name);
    if (!proofUrl) proofUrl = sourceUrl;

    compiled.push({
      id: makeId("rwos", parsed.key || parsed.humanName, raw.name),
      name: raw.name,
      category,
      categoryRaw: raw.categoryRaw,
      family,
      onionUrl: `${parsed.scheme || raw.transport || "http"}://${parsed.host}${parsed.path === "/" || !parsed.path ? "/" : parsed.path}`,
      host: parsed.host,
      key: parsed.key || null,
      onionName: parsed.humanName || (csv.onion_name ? csv.onion_name.trim() : null) || null,
      scheme: parsed.scheme || raw.transport || "http",
      proofUrl,
      sourceUrl,
      proofKind,
      flaky,
      comment: (csv.comment || raw.comment || "").trim(),
      source: "real-world-onion-sites",
      description: "",
      vanity: vanityPrefix(parsed.key),
      onionLocationHeader: null,
    });
  }
  return compiled;
}

export function compileSecuredropEntries(apiList) {
  const out = [];
  for (const item of apiList || []) {
    const address = item.onion_address || item.onionAddress;
    if (!address) continue;
    const parsed = parseOnion(address);
    if (!parsed.ok || parsed.version === 2) continue;
    const onionName = item.onion_name || item.onionName || null;
    const directoryUrl = item.directory_url || item.directoryUrl;
    const landing = item.landing_page_url || item.landingPageUrl;
    const orgUrl = item.organization_url || item.organizationUrl;
    const proofUrl = isHttpUrl(landing)
      ? landing
      : isHttpUrl(directoryUrl)
        ? directoryUrl
        : isHttpUrl(orgUrl)
          ? orgUrl
          : null;
    if (!proofUrl) continue;
    out.push({
      id: makeId("securedrop", parsed.key, item.title || item.slug),
      name: item.title || item.slug || "SecureDrop",
      category: "SecureDrop",
      categoryRaw: "SecureDrop",
      family: item.title || "SecureDrop",
      onionUrl: `http://${parsed.host}/`,
      host: parsed.host,
      key: parsed.key,
      onionName,
      scheme: "http",
      proofUrl,
      sourceUrl: isHttpUrl(directoryUrl) ? directoryUrl : proofUrl,
      proofKind: "securedrop-directory",
      flaky: false,
      comment: "",
      source: "securedrop-directory",
      description: item.organization_description || item.organizationDescription || "",
      countries: item.countries || [],
      languages: item.languages || [],
      vanity: vanityPrefix(parsed.key),
      onionLocationHeader: null,
    });
  }
  return out;
}

export function entryIdentity(entry) {
  const host = (entry.host || "").toLowerCase();
  let path = "/";
  try {
    path = new URL(entry.onionUrl).pathname || "/";
  } catch {
    path = "/";
  }
  if (path !== "/" && path.endsWith("/")) path = path.slice(0, -1);
  return host + path;
}

export function mergeDirectories(rwos, securedrop) {
  const byId = new Map();
  const add = (entry) => {
    const ident = entryIdentity(entry);
    const existing = byId.get(ident);
    if (!existing) {
      byId.set(ident, entry);
      return;
    }
    if (existing.source === entry.source) return;
    if (entry.source === "securedrop-directory") {
      byId.set(ident, {
        ...entry,
        alsoListedIn: ["real-world-onion-sites"],
      });
    } else if (existing.source === "securedrop-directory") {
      existing.alsoListedIn = existing.alsoListedIn || [];
      if (!existing.alsoListedIn.includes("real-world-onion-sites")) {
        existing.alsoListedIn.push("real-world-onion-sites");
      }
    }
  };
  rwos.forEach(add);
  securedrop.forEach(add);
  const all = [...byId.values()];
  all.sort((a, b) => {
    const ca = CATEGORY_ORDER.indexOf(a.category);
    const cb = CATEGORY_ORDER.indexOf(b.category);
    const oa = ca === -1 ? 99 : ca;
    const ob = cb === -1 ? 99 : cb;
    if (oa !== ob) return oa - ob;
    const fa = (a.family || a.name).localeCompare(b.family || b.name, "en");
    if (fa) return fa;
    return a.name.localeCompare(b.name, "en");
  });
  return all;
}

export function validateDirectory(entries) {
  const errors = [];
  const ids = new Set();
  const keys = new Map();
  if (!Array.isArray(entries) || entries.length === 0) {
    errors.push("directory is empty");
    return errors;
  }
  for (const [i, e] of entries.entries()) {
    const where = e && e.name ? e.name : `#${i}`;
    if (!e || typeof e !== "object") {
      errors.push(`entry ${i} is not an object`);
      continue;
    }
    if (!e.id || typeof e.id !== "string") errors.push(`${where}: missing id`);
    if (e.id && ids.has(e.id)) errors.push(`${where}: duplicate id ${e.id}`);
    if (e.id) ids.add(e.id);
    if (!e.name) errors.push(`${where}: missing name`);
    if (!e.category) errors.push(`${where}: missing category`);
    if (!e.host || !String(e.host).endsWith(".onion")) errors.push(`${where}: bad host`);
    if (!isHttpUrl(e.proofUrl) && !String(e.proofUrl || "").startsWith("https://github.com/alecmuffett/real-world-onion-sites")) {
      errors.push(`${where}: missing clearnet proof/source URL`);
    }
    if (!e.sourceUrl) errors.push(`${where}: missing sourceUrl`);
    if (!e.proofKind) errors.push(`${where}: missing proofKind`);
    if (!e.source) errors.push(`${where}: missing source`);
    if (e.key && !/^[a-z2-7]{56}$/.test(e.key)) errors.push(`${where}: key is not a v3 label`);
    const ident = `${(e.host || "").toLowerCase()}|${e.onionUrl || ""}`;
    const prev = keys.get(ident);
    if (prev && prev !== e.id) errors.push(`${where}: duplicate host/url also used by ${prev}`);
    keys.set(ident, e.id);
    if (e.onionUrl && /\.onion/.test(e.proofUrl || "") && !isHttpUrl(e.proofUrl)) {
      errors.push(`${where}: proofUrl must be a clearnet URL, not an onion`);
    }
  }
  return errors;
}

function makeId(source, key, name) {
  const slug = (name || "entry")
    .toString()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 56);
  const keyPart = key ? String(key).slice(0, 12) : "nokey";
  return `${source}-${slug}-${keyPart}`;
}

export { makeId };
