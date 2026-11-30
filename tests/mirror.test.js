import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseOnion,
  checkMirror,
  hamming,
  levenshtein,
  vanityPrefix,
  vanityCandidates,
  commonPrefixLength,
  normalizeInput,
} from "../js/mirror.js";

const NYT_KEY = "nytimesn7cgmftshazwhfgzm37qxb44r64ytbb2dj3x62d2lljsciiyd";
const BBC_KEY = "bbcnewsd73hkzno2ini43t4gblxvycyac5aw4gnv7t2rccijh7745uqd";
const SD_KEY = "ej3kv4ebuugcmuwxctx5ic7zxh73rnxt42soi3tdneu2c2em55thufqd";
const RANDOM_KEY = "abcd2334efgh5667ijkl2222mnop3333qrst4444uvwx5555yz2345aa";

const directory = [
  {
    id: "rwos-nyt",
    name: "The New York Times",
    category: "News",
    host: `${NYT_KEY}.onion`,
    key: NYT_KEY,
    onionName: null,
    proofUrl: "https://open.nytimes.com/",
    sourceUrl: "https://github.com/alecmuffett/real-world-onion-sites",
    proofKind: "rwos-tls",
  },
  {
    id: "rwos-nyt-cn",
    name: "The New York Times: Chinese",
    category: "News",
    host: `cn.${NYT_KEY}.onion`,
    key: NYT_KEY,
    onionName: null,
    proofUrl: "https://open.nytimes.com/",
    sourceUrl: "https://github.com/alecmuffett/real-world-onion-sites",
    proofKind: "rwos-tls",
    flaky: true,
  },
  {
    id: "rwos-bbc",
    name: "BBC",
    category: "News",
    host: `www.${BBC_KEY}.onion`,
    key: BBC_KEY,
    onionName: null,
    proofUrl: "https://www.bbc.co.uk/news/technology-50150981",
    sourceUrl: "https://github.com/alecmuffett/real-world-onion-sites",
    proofKind: "organization",
  },
  {
    id: "sd-nyt",
    name: "New York Times",
    category: "SecureDrop",
    host: `${SD_KEY}.onion`,
    key: SD_KEY,
    onionName: "nytimes.securedrop.tor.onion",
    proofUrl: "https://www.nytimes.com/tips",
    sourceUrl: "https://securedrop.org/directory/new-york-times/",
    proofKind: "securedrop-directory",
  },
  {
    id: "rwos-wiki-tbc",
    name: "Example Unconfirmed",
    category: "Civil Society",
    host: "hyfs2rd42ij4opqkdxzycb7dolzwjtbmmm4mbpohc57mm76u6iyurxqd.onion",
    key: "hyfs2rd42ij4opqkdxzycb7dolzwjtbmmm4mbpohc57mm76u6iyurxqd",
    onionName: null,
    proofUrl: "https://github.com/alecmuffett/real-world-onion-sites#wikifesad",
    sourceUrl: "https://github.com/alecmuffett/real-world-onion-sites#wikifesad",
    proofKind: "unconfirmed",
  },
];

test("parseOnion: v3 url with scheme, path, and mixed case", () => {
  const p = parseOnion(`HTTPS://${NYT_KEY.toUpperCase()}.ONION/index.html`);
  assert.equal(p.ok, true);
  assert.equal(p.key, NYT_KEY);
  assert.equal(p.version, 3);
  assert.equal(p.scheme, "https");
  assert.equal(p.path, "/index.html");
});

test("parseOnion: bare host without scheme", () => {
  const p = parseOnion(`${NYT_KEY}.onion`);
  assert.equal(p.ok, true);
  assert.equal(p.key, NYT_KEY);
  assert.equal(p.host, `${NYT_KEY}.onion`);
});

test("parseOnion: onion:// scheme", () => {
  const p = parseOnion(`onion://${BBC_KEY}.onion/`);
  assert.equal(p.ok, true);
  assert.equal(p.key, BBC_KEY);
});

test("parseOnion: extracts v3 key from a language subdomain", () => {
  const p = parseOnion(`https://cn.${NYT_KEY}.onion/`);
  assert.equal(p.ok, true);
  assert.equal(p.key, NYT_KEY);
  assert.deepEqual(p.subdomains, ["cn"]);
});

test("parseOnion: extracts v3 key from www subdomain", () => {
  const p = parseOnion(`https://www.${BBC_KEY}.onion/`);
  assert.equal(p.ok, true);
  assert.equal(p.key, BBC_KEY);
});

test("parseOnion: trims whitespace and strips bidi marks", () => {
  const p = parseOnion(`  \u200b${NYT_KEY}.onion\n`);
  assert.equal(p.ok, true);
  assert.equal(p.key, NYT_KEY);
});

test("parseOnion: human-readable SecureDrop onion name has no v3 key", () => {
  const p = parseOnion("nytimes.securedrop.tor.onion");
  assert.equal(p.ok, true);
  assert.equal(p.key, null);
  assert.equal(p.humanName, "nytimes.securedrop.tor.onion");
});

test("parseOnion: rejects empty input", () => {
  const p = parseOnion("   ");
  assert.equal(p.ok, false);
  assert.equal(p.status, "invalid");
});

test("parseOnion: rejects a clearnet host", () => {
  const p = parseOnion("https://www.nytimes.com/tips");
  assert.equal(p.ok, false);
  assert.equal(p.reason, "not-onion");
});

test("parseOnion: rejects a truncated v3 label", () => {
  const p = parseOnion("nytimesn7cgmftshazwhfgzm37qxb44r64ytbb2dj3x62d2.onion");
  assert.equal(p.ok, false);
});

test("parseOnion: flags deprecated v2 addresses", () => {
  const p = parseOnion("3g2upl4pq6kufc4m.onion");
  assert.equal(p.ok, true);
  assert.equal(p.version, 2);
  assert.equal(p.deprecated, true);
});

test("normalizeInput: strips onion:// and zero-width characters", () => {
  assert.equal(normalizeInput("onion://abc.onion"), "http://abc.onion");
  assert.ok(!normalizeInput("a\u200bbc").includes("\u200b"));
});

test("hamming: counts differing characters and rejects length mismatch", () => {
  assert.equal(hamming("aaaa", "aaaa"), 0);
  assert.equal(hamming("aaaa", "abba"), 2);
  assert.equal(hamming("aa", "aaa"), Infinity);
});

test("levenshtein: typo distance and max cutoff", () => {
  assert.equal(levenshtein("nytimes", "nytimes"), 0);
  assert.equal(levenshtein("nytimes", "nytimez", 2), 1);
  assert.equal(levenshtein("nytimes", "zzzzzzzz", 2), Infinity);
});

test("vanityPrefix: reads official leading words and skips generic ones", () => {
  assert.ok(vanityCandidates(NYT_KEY).includes("nytimes"));
  assert.ok(vanityCandidates(BBC_KEY).includes("bbcnews"));
  assert.equal(vanityPrefix("searchabcde234567abcdefghijklmnopqrstuvwxyz234567abcde"), null);
  assert.equal(vanityPrefix("ab12cdefghijklmnopqrstuvwxyz234567abcdefghijklmnopqrst"), null);
});

test("commonPrefixLength", () => {
  assert.equal(commonPrefixLength(NYT_KEY, NYT_KEY), 56);
  assert.equal(commonPrefixLength("nytimesaaaa", "nytimesbbbb"), 7);
  assert.equal(commonPrefixLength("", "abc"), 0);
});

test("checkMirror: exact official v3 address is verified", () => {
  const r = checkMirror(`https://${NYT_KEY}.onion/`, directory);
  assert.equal(r.status, "verified");
  assert.ok(r.matches.some((m) => m.entry.name === "The New York Times"));
});

test("checkMirror: language subdomain of an official key is verified", () => {
  const r = checkMirror(`http://cn.${NYT_KEY}.onion/`, directory);
  assert.equal(r.status, "verified");
  assert.ok(r.matches.some((m) => m.reasons.includes("key")));
});

test("checkMirror: official SecureDrop onion name is verified", () => {
  const r = checkMirror("nytimes.securedrop.tor.onion", directory);
  assert.equal(r.status, "verified");
  assert.equal(r.matches[0].entry.category, "SecureDrop");
});

test("checkMirror: official SecureDrop v3 key is verified", () => {
  const r = checkMirror(SD_KEY + ".onion", directory);
  assert.equal(r.status, "verified");
  assert.ok(r.matches[0].reasons.includes("key"));
});

test("checkMirror: listed-unconfirmed when the only match lacks a proof", () => {
  const r = checkMirror(
    "hyfs2rd42ij4opqkdxzycb7dolzwjtbmmm4mbpohc57mm76u6iyurxqd.onion",
    directory
  );
  assert.equal(r.status, "listed-unconfirmed");
});

test("checkMirror: one-character change in a v3 key is a likely clone", () => {
  const flipped = NYT_KEY.slice(0, 55) + (NYT_KEY[55] === "d" ? "a" : "d");
  const r = checkMirror(flipped + ".onion", directory);
  assert.equal(r.status, "likely-clone");
  assert.ok(r.matches.some((m) => m.entry.key === NYT_KEY));
  assert.ok(r.matches.some((m) => m.reasons.some((x) => x.code === "hamming")));
});

test("checkMirror: shared 8-character prefix with a different key is a likely clone", () => {
  const clone = "bbcnews234567abcdefghijklmnopqrstuvwxyz234567abcdefghijk";
  assert.equal(clone.length, 56);
  assert.notEqual(clone, BBC_KEY);
  const r = checkMirror(clone + ".onion", directory);
  assert.equal(r.status, "likely-clone");
  assert.ok(r.matches.some((m) => m.entry.key === BBC_KEY));
});

test("checkMirror: official vanity prefix on a different key is a likely clone", () => {
  const clone = "nytimesaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa".slice(0, 56);
  const r = checkMirror(clone + ".onion", directory);
  assert.equal(r.status, "likely-clone");
  assert.ok(r.matches.some((m) => m.reasons.some((x) => x.code === "vanity-prefix" && x.prefix === "nytimes")));
});

test("checkMirror: typo in a SecureDrop onion name is a likely clone", () => {
  const r = checkMirror("nytimez.securedrop.tor.onion", directory);
  assert.equal(r.status, "likely-clone");
  assert.ok(r.matches.some((m) => m.reasons.some((x) => x.code === "onion-name-typo")));
});

test("checkMirror: a far-away valid v3 address is unknown, not a clone", () => {
  const r = checkMirror(RANDOM_KEY + ".onion", directory);
  assert.equal(r.status, "unknown");
  assert.equal(r.matches.length, 0);
  assert.match(r.detail, /does not mean it is a law-enforcement honeypot/i);
});

test("checkMirror: v2 addresses are rejected as deprecated, not verified", () => {
  const r = checkMirror("3g2upl4pq6kufc4m.onion", directory);
  assert.equal(r.status, "deprecated-v2");
});

test("checkMirror: clearnet URLs and empty pastes are invalid", () => {
  assert.equal(checkMirror("https://example.com", directory).status, "invalid");
  assert.equal(checkMirror(" ", directory).status, "invalid");
  assert.equal(checkMirror("not an address", directory).status, "invalid");
});

test("checkMirror: unknown result never claims to detect honeypots or stings", () => {
  const r = checkMirror(RANDOM_KEY + ".onion", directory);
  const blob = (r.title + " " + r.detail).toLowerCase();
  assert.equal(blob.includes("this is a honeypot"), false);
  assert.equal(blob.includes("law-enforcement honeypot — this tool does not detect"), true);
});
