/**
 * OnionSignet UI. All checks run locally. This page never fetches .onion
 * addresses, never uses Tor, and never phones home.
 */
import { checkMirror, parseOnion } from "./mirror.js";

const $ = (sel, root = document) => root.querySelector(sel);

const state = {
  data: null,
  query: "",
  category: "all",
  includeUnconfirmed: false,
  httpsOnly: false,
  linkOnions: false,
  expanded: new Set(),
};

const PROOF_LABELS = {
  organization: "Published by the organization",
  "organization-family": "Published by the same organization",
  "securedrop-directory": "Official SecureDrop directory",
  "rwos-tls": "Listed with a TLS/SSL check",
  curated: "Curated listing",
  unconfirmed: "Listed, proof pending",
};

function proofLabel(kind) {
  return PROOF_LABELS[kind] || "Source";
}

function loadPrefs() {
  try {
    const raw = localStorage.getItem("onionsignet:link-onions");
    state.linkOnions = raw === "1";
  } catch {
    state.linkOnions = false;
  }
}

function saveLinkPref() {
  try {
    localStorage.setItem("onionsignet:link-onions", state.linkOnions ? "1" : "0");
  } catch {
    /* ignore */
  }
}

async function loadData() {
  const res = await fetch("data/directory.json", { cache: "no-cache" });
  if (!res.ok) throw new Error("Could not load the register");
  state.data = await res.json();
}

function entrySearchText(entry) {
  return [
    entry.name,
    entry.category,
    entry.categoryRaw,
    entry.family,
    entry.host,
    entry.key,
    entry.onionName,
    entry.comment,
    entry.description,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function visibleEntries() {
  const entries = state.data?.entries || [];
  const q = state.query.trim().toLowerCase();
  return entries.filter((e) => {
    if (!state.includeUnconfirmed && e.proofKind === "unconfirmed") return false;
    if (state.httpsOnly && e.scheme !== "https") return false;
    if (state.category !== "all" && e.category !== state.category) return false;
    if (q && !entrySearchText(e).includes(q)) return false;
    return true;
  });
}

function groupEntries(entries) {
  const groups = new Map();
  for (const e of entries) {
    const key = e.family || e.name;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(e);
  }
  return [...groups.entries()].map(([name, items]) => ({ name, items }));
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function displayHost(entry) {
  return entry.onionName || entry.host;
}

function onionMarkup(value) {
  const text = escapeHtml(value);
  if (state.linkOnions) {
    const href = value.startsWith("http") ? value : `http://${value}`;
    return `<a class="onion-link" href="${escapeHtml(href)}" rel="nofollow noopener noreferrer">${text}</a>`;
  }
  return `<span class="onion-text">${text}</span>`;
}

function copyButton(value, label = "Copy") {
  return `<button type="button" class="copy" data-copy="${escapeHtml(value)}" aria-label="Copy ${escapeHtml(value)}">${escapeHtml(label)}</button>`;
}

function renderHeroMeta() {
  const data = state.data;
  if (!data) return;
  const n = data.counts?.verified ?? data.entries.length;
  const when = data.generatedAt
    ? new Date(data.generatedAt).toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : "unknown date";
  const el = $("#hero-meta");
  if (el) {
    el.textContent = `${n} proof-backed services · register built ${when}`;
  }
}

function renderFilters() {
  const entries = state.data?.entries || [];
  const counts = new Map();
  for (const e of entries) {
    if (!state.includeUnconfirmed && e.proofKind === "unconfirmed") continue;
    counts.set(e.category, (counts.get(e.category) || 0) + 1);
  }
  const order = [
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
  const cats = order.filter((c) => counts.has(c));
  const visible = visibleEntries();
  const bar = $("#chips");
  const allCount = state.includeUnconfirmed
    ? entries.length
    : entries.filter((e) => e.proofKind !== "unconfirmed").length;
  bar.innerHTML = [
    chip("all", "All", state.category === "all", allCount),
    ...cats.map((c) => chip(c, c, state.category === c, counts.get(c))),
  ].join("");
  $("#result-count").textContent = `${visible.length} ${visible.length === 1 ? "service" : "services"}`;
}

function chip(value, label, on, count) {
  return `<button type="button" class="chip${on ? " is-on" : ""}" data-category="${escapeHtml(value)}" aria-pressed="${on}">${escapeHtml(label)} <span>${count}</span></button>`;
}

function renderDirectory() {
  const list = $("#results");
  const visible = visibleEntries();
  const groups = groupEntries(visible);
  if (!groups.length) {
    list.innerHTML = `<p class="empty">No services match those filters. Try another search, or turn off a filter.</p>`;
    return;
  }
  list.innerHTML = groups.map(renderGroup).join("");
}

function renderGroup(group) {
  const expanded = state.expanded.has(group.name) || group.items.length === 1 || !!state.query;
  if (group.items.length === 1) {
    return renderCard(group.items[0]);
  }
  const preview = group.items[0];
  const official = group.items.filter((e) => e.proofKind !== "unconfirmed").length;
  return `<article class="family" data-family="${escapeHtml(group.name)}">
    <button type="button" class="family-toggle" data-expand="${escapeHtml(group.name)}" aria-expanded="${expanded}">
      <span class="family-name">${escapeHtml(group.name)}</span>
      <span class="family-meta">${group.items.length} addresses · ${official} with proof</span>
      <span class="chevron" aria-hidden="true"></span>
    </button>
    <div class="family-body" ${expanded ? "" : "hidden"}>
      ${group.items.map(renderCard).join("")}
    </div>
  </article>`;
}

function renderCard(entry) {
  const kind = proofLabel(entry.proofKind);
  const badges = [
    `<span class="badge cat">${escapeHtml(entry.category)}</span>`,
    entry.scheme === "https" ? `<span class="badge https">HTTPS</span>` : `<span class="badge http">HTTP</span>`,
    entry.flaky ? `<span class="badge flaky">Flaky</span>` : "",
    entry.proofKind === "unconfirmed" ? `<span class="badge pending">Proof pending</span>` : "",
  ]
    .filter(Boolean)
    .join("");
  const onionName = entry.onionName
    ? `<p class="onion-name">Onion name ${onionMarkup(entry.onionName)} ${copyButton(entry.onionName, "Copy name")}</p>`
    : "";
  const desc = entry.description ? `<p class="desc">${escapeHtml(entry.description)}</p>` : "";
  let comment = "";
  if (entry.comment) {
    const trimmed = String(entry.comment).trim();
    if (/^https?:\/\//i.test(trimmed)) {
      comment = `<p class="proof"><a href="${escapeHtml(trimmed)}" rel="noopener noreferrer">Related source</a></p>`;
    } else {
      comment = `<p class="desc">${escapeHtml(trimmed)}</p>`;
    }
  }
  return `<article class="card" id="svc-${escapeHtml(entry.id)}">
    <header class="card-head">
      <h3>${escapeHtml(entry.name)}</h3>
      <div class="badges">${badges}</div>
    </header>
    ${desc}
    ${comment}
    <p class="onion">${onionMarkup(displayHost(entry))} ${copyButton(displayHost(entry))}</p>
    ${onionName}
    <p class="proof">
      <span class="proof-kind">${escapeHtml(kind)}</span>
      <a href="${escapeHtml(entry.proofUrl)}" rel="noopener noreferrer">Proof</a>
      ${entry.sourceUrl && entry.sourceUrl !== entry.proofUrl ? `<a href="${escapeHtml(entry.sourceUrl)}" rel="noopener noreferrer">Listing</a>` : ""}
    </p>
  </article>`;
}

function statusClass(status) {
  switch (status) {
    case "verified":
      return "ok";
    case "listed-unconfirmed":
      return "caution";
    case "likely-clone":
      return "danger";
    case "deprecated-v2":
      return "danger";
    case "unknown":
      return "unknown";
    default:
      return "invalid";
  }
}

function reasonText(reason) {
  if (typeof reason === "string") {
    if (reason === "key") return "same v3 onion key";
    if (reason === "host") return "same host";
    if (reason === "onion-name") return "same onion name";
    return reason;
  }
  if (reason.code === "hamming") return `${reason.distance} character${reason.distance === 1 ? "" : "s"} off a listed v3 key`;
  if (reason.code === "shared-prefix") return `shares the first ${reason.length} characters of a listed address`;
  if (reason.code === "vanity-prefix") return `uses the official vanity prefix “${reason.prefix}” but is not that address`;
  if (reason.code === "onion-name-typo") return `looks like a typo of a listed onion name`;
  return reason.code;
}

function renderMirror(result) {
  const box = $("#mirror-result");
  box.hidden = false;
  const klass = statusClass(result.status);
  const parsedLine = result.parsed?.ok
    ? `<p class="checked-as">Checked as <span class="onion-text">${escapeHtml(result.parsed.humanName || result.parsed.host)}</span></p>`
    : "";
  const matches = (result.matches || [])
    .map((m) => {
      const e = m.entry;
      const why = (m.reasons || [])
        .map((r) => reasonText(r))
        .filter(Boolean)
        .join("; ");
      return `<div class="match">
        <h3>${escapeHtml(e.name)}</h3>
        <p class="muted">${escapeHtml(e.category)}${why ? " · " + escapeHtml(why) : ""}</p>
        <p class="onion">${onionMarkup(displayHost(e))} ${copyButton(displayHost(e))}</p>
        <p class="proof">
          <span class="proof-kind">${escapeHtml(proofLabel(e.proofKind))}</span>
          <a href="${escapeHtml(e.proofUrl)}" rel="noopener noreferrer">Proof</a>
          ${e.sourceUrl && e.sourceUrl !== e.proofUrl ? `<a href="${escapeHtml(e.sourceUrl)}" rel="noopener noreferrer">Listing</a>` : ""}
        </p>
      </div>`;
    })
    .join("");
  box.className = `mirror-result is-${klass}`;
  box.innerHTML = `
    <p class="verdict">${escapeHtml(result.title)}</p>
    <p class="detail">${escapeHtml(result.detail)}</p>
    ${parsedLine}
    ${matches}
  `;
  box.scrollIntoView({ block: "nearest", behavior: "instant" });
}

function runMirror(value) {
  const input = $("#mirror-input");
  if (value != null) input.value = value;
  const raw = input.value;
  const result = checkMirror(raw, state.data?.entries || []);
  renderMirror(result);
  const url = new URL(location.href);
  if (raw.trim()) url.hash = "check=" + encodeURIComponent(raw.trim());
  else url.hash = "check";
  history.replaceState(null, "", url);
}

function bind() {
  $("#mirror-form").addEventListener("submit", (ev) => {
    ev.preventDefault();
    runMirror();
  });
  const demoOfficial = $("#demo-official");
  const demoClone = $("#demo-clone");
  if (demoOfficial) {
    demoOfficial.addEventListener("click", () => {
      const entry =
        (state.data?.entries || []).find((e) => e.name === "The New York Times") ||
        (state.data?.entries || []).find((e) => e.category === "News" && e.key);
      if (!entry) return;
      runMirror("https://" + entry.host + "/");
    });
  }
  if (demoClone) {
    demoClone.addEventListener("click", () => {
      const entry =
        (state.data?.entries || []).find((e) => e.name === "The New York Times") ||
        (state.data?.entries || []).find((e) => e.category === "News" && e.key);
      if (!entry?.key) return;
      const last = entry.key[entry.key.length - 1];
      const flipped = entry.key.slice(0, 55) + (last === "d" ? "a" : "d");
      runMirror(flipped + ".onion");
    });
  }
  $("#search").addEventListener("input", (ev) => {
    state.query = ev.target.value;
    renderFilters();
    renderDirectory();
  });
  $("#chips").addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-category]");
    if (!btn) return;
    state.category = btn.getAttribute("data-category");
    renderFilters();
    renderDirectory();
  });
  $("#include-unconfirmed").addEventListener("change", (ev) => {
    state.includeUnconfirmed = ev.target.checked;
    renderFilters();
    renderDirectory();
  });
  $("#https-only").addEventListener("change", (ev) => {
    state.httpsOnly = ev.target.checked;
    renderFilters();
    renderDirectory();
  });
  $("#link-onions").addEventListener("change", (ev) => {
    state.linkOnions = ev.target.checked;
    saveLinkPref();
    renderDirectory();
    if (!$("#mirror-result").hidden) runMirror();
  });
  document.addEventListener("click", async (ev) => {
    const expander = ev.target.closest("[data-expand]");
    if (expander) {
      const name = expander.getAttribute("data-expand");
      if (state.expanded.has(name)) state.expanded.delete(name);
      else state.expanded.add(name);
      renderDirectory();
      return;
    }
    const btn = ev.target.closest("[data-copy]");
    if (!btn) return;
    const value = btn.getAttribute("data-copy");
    try {
      await navigator.clipboard.writeText(value);
      btn.classList.add("copied");
      const prev = btn.textContent;
      btn.textContent = "Copied";
      setTimeout(() => {
        btn.classList.remove("copied");
        btn.textContent = prev;
      }, 1400);
    } catch {
      btn.textContent = "Copy failed";
    }
  });
  document.querySelectorAll("[data-jump]").forEach((el) => {
    el.addEventListener("click", (ev) => {
      const id = el.getAttribute("data-jump");
      const target = document.getElementById(id);
      if (!target) return;
      ev.preventDefault();
      target.scrollIntoView({ behavior: "instant", block: "start" });
    });
  });
  $("#mirror-input").addEventListener("paste", () => {
    setTimeout(() => {
      const value = $("#mirror-input").value.trim();
      if (parseOnion(value).ok || value.toLowerCase().includes(".onion")) runMirror();
    }, 0);
  });
}

function applyHash() {
  const hash = decodeURIComponent((location.hash || "").replace(/^#/, ""));
  if (hash.startsWith("check=")) {
    const value = hash.slice(6);
    $("#mirror-input").value = value;
    if (value) runMirror(value);
    $("#check").scrollIntoView({ behavior: "smooth" });
  } else if (hash === "check" || hash === "guide" || hash === "directory") {
    document.getElementById(hash)?.scrollIntoView({ behavior: "instant", block: "start" });
  }
}

function applyPrefsToForm() {
  $("#link-onions").checked = state.linkOnions;
}

async function init() {
  loadPrefs();
  applyPrefsToForm();
  bind();
  try {
    await loadData();
  } catch (err) {
    $("#results").innerHTML = `<p class="empty">The register could not be loaded. ${escapeHtml(err.message)}.</p>`;
    return;
  }
  renderHeroMeta();
  renderFilters();
  renderDirectory();
  applyHash();
  window.addEventListener("hashchange", applyHash);
}

init();
