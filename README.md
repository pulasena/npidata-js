# npidata (JavaScript / TypeScript SDK)

Official zero-dependency JavaScript and TypeScript SDK for the **[NPIData.net](https://npidata.net/api-docs/)** REST API — unifying **CMS NPPES v2.1**, **HHS OIG LEIE Exclusions**, **Medicare PECOS Order & Referring Eligibility**, **Medicare Part B Utilization**, and **NUCC-to-CMS Specialty Crosswalks** in a single JSON endpoint.

- **API Documentation:** [https://npidata.net/api-docs/](https://npidata.net/api-docs/)
- **Free Bulk 25-NPI + OIG CSV Checker:** [https://npidata.net/tools/bulk-npi-checker/](https://npidata.net/tools/bulk-npi-checker/)
- **Medical Billing & Compliance Guides:** [https://npidata.net/clinical-guides/](https://npidata.net/clinical-guides/)

## Features

- **Zero runtime dependencies** (uses native `fetch` in Node.js >= 18 and modern browsers)
- **Full TypeScript definitions** included out of the box (`index.d.ts`)
- **Single-call enrichment** via `GET /api/v1/npi/{npi}` (`getProvider`)
- **HHS OIG LEIE screening** supporting standard and privacy-redacted responses (`isOigExcluded`)
- **3-state CMS PECOS eligibility helper** (`getPecosEligibility`) returning `PecosEligibility` for enrolled individuals (`PARTB`), or `null` for unlisted/NPI-2 (`{ note }`) and privacy-redacted profiles
- **Concurrency-bounded batch lookup** (`batchLookup`, capped at `concurrency <= 4` with deduplication and per-NPI error isolation)

## Installation

```bash
npm install npidata
```

Requires Node.js >= 18.0.0 (or a browser environment with native `fetch`).

## Quick Start

```js
const {
  NpiDataClient,
  NpiNotFoundError,
  getProvider,
  isOigExcluded,
  getPecosEligibility,
  batchLookup,
} = require("npidata");

async function main() {
  // 1. Full provider profile
  const provider = await getProvider("1003000126");
  console.log(provider.basic.first_name, provider.basic.last_name);
  console.log(provider.enrichment.cms_medicare_crosswalk);

  // 2. HHS OIG LEIE exclusion check
  const excluded = await isOigExcluded("1003005315");
  console.log("OIG Excluded?", excluded); // true

  // 3. Medicare PECOS Order & Referring check (3-state helper)
  const pecos = await getPecosEligibility("1003000126");
  if (pecos) {
    console.log("PECOS Part B:", pecos.PARTB, "DME:", pecos.DME);
  } else {
    console.log("Not listed in CMS Order & Referring PECOS file or redacted");
  }

  // 4. Concurrency-bounded batch lookup (max 4 concurrent requests)
  const batch = await batchLookup(["1003000126", "1003005315", "0000000000"], {
    concurrency: 4,
  });
  for (const item of batch) {
    console.log(item.npi, item.ok ? "OK" : item.error);
  }
}

main().catch(console.error);
```

## TypeScript & Custom Client Configuration

```ts
import {
  NpiDataClient,
  NpiApiError,
  NpiNotFoundError,
} from "npidata";

const client = new NpiDataClient({
  baseUrl: "https://npidata.net",
  timeoutMs: 10000,
});

try {
  const profile = await client.getProvider("1003000126");
  console.log(profile.npi);
} catch (err) {
  if (err instanceof NpiNotFoundError) {
    console.error("NPI not found:", err.npi);
  } else if (err instanceof NpiApiError) {
    console.error("API error:", err.statusCode, err.message);
  } else {
    throw err;
  }
}
```

## PECOS 3-State Contract (`getPecosEligibility`)

| Live API State | `cms_pecos_eligibility` Shape | `getPecosEligibility(npi)` Return |
|---|---|---|
| Enrolled individual provider (e.g. `1003000126`) | `{ NPI, PARTB: "Y", DME: "Y", ... }` | `PecosEligibility` object |
| Unlisted or institutional NPI-2 (e.g. `1003005315`) | `{ note: "Not listed in CMS Order & Referring PECOS file or institutional NPI-2" }` | `null` |
| Privacy-redacted profile | `status === "contact_redacted_by_provider"`, `compliance` omitted | `null` |

## Related Tools & Resources

- Interactive Web API Docs: [https://npidata.net/api-docs/](https://npidata.net/api-docs/)
- Browser-Based Bulk 25-NPI & OIG CSV Tool: [https://npidata.net/tools/bulk-npi-checker/](https://npidata.net/tools/bulk-npi-checker/)
- CMS-1500, PECOS & OIG Compliance Guides: [https://npidata.net/clinical-guides/](https://npidata.net/clinical-guides/)

## License

MIT License — see [LICENSE](./LICENSE).
