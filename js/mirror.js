/**
 * OnionSignet — address parsing and mirror-check logic.
 * Runs in the browser and in Node tests. Never contacts .onion hosts.
 */

const V3_LEN = 56;
const V2_LEN = 16;
const BASE32 = "a-z2-7";
const V3_RE = new RegExp(`^[${BASE32}]{${V3_LEN}}$`);
const V2_RE = new RegExp(`^[${BASE32}]{${V2_LEN}}$`);
const ONION_TAIL = /\.onion$/i;

/** Generic leading runs that should not trigger a vanity-clone warning on their own. */
const VANITY_DENY = new Set([
  "search",
  "forums",
  "forum",
  "official",
  "secure",
  "server",
  "service",
  "services",
  "internet",
  "online",
  "public",
  "index",
  "about",
  "https",
  "http",
  "onion",
  "hidden",
  "website",
  "pages",
]);

export function normalizeInput(raw) {
  if (raw == null) return "";
  let s = String(raw).trim();
  // Zero-width and bidi marks sometimes used in lookalike pastes
  s = s.replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, "");
  s = s.replace(/^\s*onion:\/\//i, "http://");
  return s;
}

/**
 * Extract the v3/v2 onion key, host, and any onion-name from a pasted string.
 * Does not perform any network I/O.
 */
export function parseOnion(raw) {
  const original = raw == null ? "" : String(raw);
  const normalized = normalizeInput(raw);
  if (!normalized) {
    return { ok: false, status: "invalid", reason: "empty", original };
  }

  let candidate = normalized;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
    candidate = "http://" + candidate;
  }

  let url;
  try {
    url = new URL(candidate);
  } catch {
    return { ok: false, status: "invalid", reason: "not-a-url", original };
  }

  const host = (url.hostname || "").replace(/\.$/, "").toLowerCase();
  if (!ONION_TAIL.test(host)) {
    return {
      ok: false,
      status: "invalid",
      reason: "not-onion",
      original,
      host,
    };
  }

  const labels = host.split(".");
  const onionIndex = labels.lastIndexOf("onion");
  const beforeOnion = onionIndex > 0 ? labels[onionIndex - 1] : "";

  let key = null;
  let version = null;
  if (V3_RE.test(beforeOnion)) {
    key = beforeOnion;
    version = 3;
  } else if (V2_RE.test(beforeOnion)) {
    key = beforeOnion;
    version = 2;
  }

  // Human-readable onion names such as nytimes.securedrop.tor.onion
  // have several short labels and no 56-char key. A single label that
  // is not a valid v3 or v2 key is a typo, not an onion name.
  const labelsBefore = labels.slice(0, onionIndex);
  const humanName = !key &&
    labelsBefore.length >= 2 &&
    labelsBefore.every((l) => /^[a-z0-9-]{1,63}$/.test(l) && l.length < V3_LEN)
      ? host
      : null;
  const subdomains = key ? labels.slice(0, labels.indexOf(key)) : [];

  if (!key && !humanName) {
    return { ok: false, status: "invalid", reason: "bad-label", original, host };
  }

  if (key && version === 2) {
    return {
      ok: true,
      deprecated: true,
      status: "deprecated-v2",
      reason: "v2-onion",
      original,
      host,
      key,
      version,
      scheme: (url.protocol || "http:").replace(":", ""),
      path: url.pathname + url.search + url.hash,
      subdomains,
      humanName: null,
    };
  }

  return {
    ok: true,
    deprecated: false,
    status: "parsed",
    original,
    host,
    key,
    version: key ? version : null,
    scheme: (url.protocol || "http:").replace(":", ""),
    path: url.pathname + url.search + url.hash,
    subdomains,
    humanName,
  };
}

export function vanityCandidates(key, { min = 7 } = {}) {
  if (!key) return [];
  const match = String(key).toLowerCase().match(/^[a-z]+/);
  if (!match) return [];
  const run = match[0];
  const denied = [...VANITY_DENY];
  const out = [];
  for (let len = run.length; len >= min; len--) {
    const prefix = run.slice(0, len);
    if (denied.some((d) => prefix === d || (d.length >= 5 && prefix.startsWith(d)))) continue;
    out.push(prefix);
  }
  return out;
}

export function vanityPrefix(key, options = {}) {
  const candidates = vanityCandidates(key, options);
  return candidates[0] || null;
}

export function hamming(a, b) {
  if (a == null || b == null) return Infinity;
  if (a.length !== b.length) return Infinity;
  let d = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++;
  return d;
}

export function levenshtein(a, b, max = 8) {
  if (a == null || b == null) return Infinity;
  if (a === b) return 0;
  const s = String(a);
  const t = String(b);
  if (Math.abs(s.length - t.length) > max) return Infinity;
  const rows = s.length + 1;
  const cols = t.length + 1;
  let prev = new Array(cols);
  let curr = new Array(cols);
  for (let j = 0; j < cols; j++) prev[j] = j;
  for (let i = 1; i < rows; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j < cols; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > max) return Infinity;
    [prev, curr] = [curr, prev];
  }
  return prev[t.length];
}

export function commonPrefixLength(a, b) {
  if (!a || !b) return 0;
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i] === b[i]) i++;
  return i;
}

/**
 * Compare a parsed address to a compiled directory.
 * entries: array of { id, name, host, key, onionName, proofUrl, sourceUrl, proofKind, family, category, ... }
 */
export function checkMirror(raw, entries, options = {}) {
  const prefixLen = options.prefixLen ?? 7;
  const hammingMax = options.hammingMax ?? 12;
  const nameDistanceMax = options.nameDistanceMax ?? 2;
  const list = Array.isArray(entries) ? entries : [];

  const parsed = parseOnion(raw);
  if (!parsed.ok) {
    return {
      status: "invalid",
      title: "Not a valid onion address",
      detail:
        "This does not look like a v3 onion address or an onion name (for example, org.securedrop.tor.onion). Check for missing characters or a typo in .onion.",
      parsed,
      matches: [],
    };
  }

  if (parsed.deprecated || parsed.version === 2) {
    return {
      status: "deprecated-v2",
      title: "This is a deprecated v2 onion address",
      detail:
        "v2 onion services were retired by the Tor network in 2021. Official organizations now publish 56-character v3 addresses. Do not use this address.",
      parsed,
      matches: [],
    };
  }

  const exact = [];
  for (const entry of list) {
    const reasons = [];
    if (parsed.key && entry.key && parsed.key === entry.key) {
      reasons.push("key");
    }
    if (parsed.host && entry.host && parsed.host === entry.host) {
      reasons.push("host");
    }
    if (parsed.humanName && entry.onionName && parsed.humanName === entry.onionName) {
      reasons.push("onion-name");
    }
    if (parsed.host && entry.onionName && parsed.host === entry.onionName) {
      reasons.push("onion-name");
    }
    if (reasons.length) {
      exact.push({ entry, reasons: [...new Set(reasons)], kind: "exact" });
    }
  }

  if (exact.length) {
    const unconfirmed = exact.every(
      (m) => m.entry.proofKind === "unconfirmed"
    );
    return {
      status: unconfirmed ? "listed-unconfirmed" : "verified",
      title: unconfirmed
        ? "Listed, but the official proof is still pending"
        : "This matches an official, listed address",
      detail: unconfirmed
        ? "This address appears in a curated list, but the organization has not yet been recorded with a clearnet proof URL. Treat it with caution and confirm on the organization's own website."
        : "The address you pasted matches a service in this register. Open the proof link to see where the organization (or the official SecureDrop directory) publishes it.",
      parsed,
      matches: exact,
    };
  }

  const clones = [];
  for (const entry of list) {
    const reasons = [];
    if (parsed.key && entry.key && parsed.key !== entry.key) {
      const ham = hamming(parsed.key, entry.key);
      if (ham <= hammingMax) {
        reasons.push({ code: "hamming", distance: ham });
      }
      const pref = commonPrefixLength(parsed.key, entry.key);
      if (pref >= prefixLen) {
        reasons.push({ code: "shared-prefix", length: pref });
      }
      const officialVanities = vanityCandidates(entry.key);
      const hit = officialVanities.find((v) => parsed.key.startsWith(v));
      if (hit) {
        reasons.push({ code: "vanity-prefix", prefix: hit });
      }
    }
    if (parsed.humanName && entry.onionName && parsed.humanName !== entry.onionName) {
      const dist = levenshtein(parsed.humanName, entry.onionName, nameDistanceMax);
      if (dist <= nameDistanceMax) {
        reasons.push({ code: "onion-name-typo", distance: dist });
      }
    }
    if (parsed.host && entry.onionName && parsed.host !== entry.onionName && !parsed.key) {
      const dist = levenshtein(parsed.host, entry.onionName, nameDistanceMax);
      if (dist <= nameDistanceMax) {
        reasons.push({ code: "onion-name-typo", distance: dist });
      }
    }
    // de-dupe reason codes
    const uniq = [];
    const seen = new Set();
    for (const r of reasons) {
      const k = r.code;
      if (seen.has(k)) continue;
      seen.add(k);
      uniq.push(r);
    }
    if (uniq.length) {
      clones.push({ entry, reasons: uniq, kind: "lookalike" });
    }
  }

  // Rank closer matches first
  clones.sort((a, b) => scoreLookalike(a) - scoreLookalike(b));

  if (clones.length) {
    const top = clones.slice(0, 5);
    return {
      status: "likely-clone",
      title: "This is not a listed official address — and it looks like one that is",
      detail:
        "The address you pasted is not in this register, but it is unusually close to an official address (shared prefix, similar onion name, or a vanity lookalike). That is a common phishing pattern. Do not enter credentials or send documents. Use the official address and proof link below.",
      parsed,
      matches: top,
    };
  }

  return {
    status: "unknown",
    title: "Not in this register",
    detail:
      "This address is not in OnionSignet's register of official, proof-backed onion services. That does not mean it is a scam, and it does not mean it is a law-enforcement honeypot — this tool does not detect investigations or stings. It only tells you whether an address matches what a listed organization publishes. Confirm any address on the organization's own clearnet website before you use it.",
    parsed,
    matches: [],
  };
}

function scoreLookalike(match) {
  let score = 100;
  for (const r of match.reasons) {
    if (r.code === "hamming") score = Math.min(score, r.distance);
    if (r.code === "shared-prefix") score = Math.min(score, 20 - Math.min(r.length, 20));
    if (r.code === "vanity-prefix") score = Math.min(score, 8);
    if (r.code === "onion-name-typo") score = Math.min(score, r.distance);
  }
  return score;
}

export function extractKeyFromHost(host) {
  const parsed = parseOnion(host);
  return parsed.ok ? parsed.key : null;
}

export { VANITY_DENY, V3_LEN, V2_LEN };
