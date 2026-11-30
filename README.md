# OnionSignet

**Live:** https://forrest-jones.github.io/onionsignet/

OnionSignet is a searchable register of **official, proof-backed .onion addresses** — newsrooms, SecureDrop inboxes, privacy tools, search engines, and civic sites — with a **mirror check** that tells you whether a pasted address matches the one the organization publishes, or whether it looks like a phishing clone of a listed address.

It is a clearnet website. It does **not** crawl or connect to `.onion` hosts, it does not scan third parties, it does not list marketplaces, and it does not detect law-enforcement honeypots or investigations.

## Use it

- Browse or filter the register. Every entry has a proof or source URL.
- Paste an address into Mirror Check. The check runs locally in your browser.
- Addresses are copy-only by default so a clearnet browser will not try to resolve `.onion` names over ordinary DNS. Turn on linking only in Tor Browser.
- Get Tor Browser from [torproject.org/download](https://www.torproject.org/download/).

## Mirror check

Given a paste, OnionSignet will say one of:

| Result | Meaning |
|---|---|
| Verified | Exact match for a listed v3 key, host, or official onion name |
| Listed, proof pending | In a curated list, but no clearnet proof URL has been recorded yet |
| Likely clone | Not listed, but unusually close to a listed address (shared prefix, vanity lookalike, or a typo of an onion name) |
| Unknown | Not in this register. That is not a verdict that the site is a scam or a honeypot |
| Invalid / deprecated v2 | Not a valid v3 address, or a retired v2 address |

## Data and refresh

The register is compiled from clearnet sources only:

1. [Real-World Onion Sites](https://github.com/alecmuffett/real-world-onion-sites) by Alec Muffett (CC BY-SA)
2. The public [SecureDrop directory API](https://securedrop.org/api/v1/directory/) from Freedom of the Press Foundation

```bash
npm test        # data validation + mirror-check tests
npm start       # http://localhost:8000
npm run refresh # rebuild data/directory.json from those sources
```

`npm run refresh:headers` optionally issues HTTP HEAD/GET requests to the **clearnet proof URLs already cited in those lists**, looking for an `Onion-Location` header. It refuses to follow redirects onto `.onion` hosts.

A GitHub Action rebuilds the register weekly and runs the same tests in CI.

## License

- Application code (HTML, CSS, JavaScript, tests, build scripts): [MIT](LICENSE), © 2026 Forrest Jones
- Compiled directory data: [CC BY-SA 4.0](LICENSE-DATA.md), adapted from Alec Muffett and the SecureDrop directory. Please keep that attribution and share-alike if you reuse the data.

Not affiliated with the Tor Project, Alec Muffett, or Freedom of the Press Foundation.

Built by Forrest Jones.
