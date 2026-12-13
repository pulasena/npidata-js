"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  NpiDataClient,
  NpiNotFoundError,
  NpiApiError,
} = require("../index.js");

const ENROLLED_PROVIDER = {
  npi: "1003000126",
  enumeration_type: "NPI-1",
  basic: { first_name: "ARDALAN", last_name: "ENKESHAFI", status: "A" },
  compliance: {
    oig_leie_exclusion: {
      excluded: false,
      status: "CLEAR",
      matches: [],
      totalDbRecords: 84224,
    },
    cms_pecos_eligibility: {
      NPI: "1003000126",
      LAST_NAME: "ENKESHAFI",
      FIRST_NAME: "ARDALAN",
      PARTB: "Y",
      DME: "Y",
      HHA: "Y",
      PMD: "Y",
      HOSPICE: "Y",
    },
  },
};

const EXCLUDED_UNLISTED_PROVIDER = {
  npi: "1003005315",
  enumeration_type: "NPI-1",
  basic: { first_name: "ADAM", last_name: "SMITH", status: "A" },
  compliance: {
    oig_leie_exclusion: {
      excluded: true,
      status: "EXCLUDED",
      matches: [{ npi: "1003005315", excl_type: "1128a1" }],
      totalDbRecords: 84224,
    },
    cms_pecos_eligibility: {
      note: "Not listed in CMS Order & Referring PECOS file or institutional NPI-2",
    },
  },
};

const REDACTED_CLEAR_PROVIDER = {
  npi: "1234567890",
  status: "contact_redacted_by_provider",
  oig_screening: { excluded: false, status: "CLEAR", matches: [] },
  registry: "https://npidata.net",
};

const REDACTED_EXCLUDED_PROVIDER = {
  npi: "1234567891",
  status: "contact_redacted_by_provider",
  oig_screening: { excluded: true, status: "EXCLUDED", matches: [{ npi: "1234567891" }] },
  registry: "https://npidata.net",
};

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return body;
    },
    async text() {
      return JSON.stringify(body);
    },
  };
}

test("getProvider succeeds and sends expected headers", async () => {
  const seen = [];
  const client = NpiDataClient({
    baseUrl: "https://npidata.net/",
    timeoutMs: 5000,
    userAgent: "test-js-agent/1.0",
    fetchImpl: async (url, init) => {
      seen.push({ url, init });
      return jsonResponse(ENROLLED_PROVIDER, 200);
    },
  });

  assert.ok(client instanceof NpiDataClient);
  const profile = await client.getProvider("1003000126");
  assert.equal(profile.npi, "1003000126");
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "https://npidata.net/api/v1/npi/1003000126");
  assert.equal(seen[0].init.headers.Accept, "application/json");
  assert.equal(seen[0].init.headers["User-Agent"], "test-js-agent/1.0");
});

test("invalid 10-digit NPI throws without calling fetch", async () => {
  let called = false;
  const client = new NpiDataClient({
    fetchImpl: async () => {
      called = true;
      return jsonResponse({});
    },
  });

  for (const bad of ["", "123456789", "12345678901", "100300012X", null, 1003000126]) {
    await assert.rejects(() => client.getProvider(bad), Error);
  }
  assert.equal(called, false);
});

test("404 response throws NpiNotFoundError", async () => {
  const client = new NpiDataClient({
    fetchImpl: async () => jsonResponse({ error: "NPI not found", npi: "0000000000" }, 404),
  });

  await assert.rejects(
    () => client.getProvider("0000000000"),
    (err) => err instanceof NpiNotFoundError && err.npi === "0000000000"
  );
});

test("5xx, network error, timeout, and bad JSON throw NpiApiError", async () => {
  const client503 = new NpiDataClient({
    fetchImpl: async () => ({
      ok: false,
      status: 503,
      async text() {
        return "upstream busy";
      },
    }),
  });
  await assert.rejects(
    () => client503.getProvider("1003000126"),
    (err) => err instanceof NpiApiError && err.statusCode === 503
  );

  const clientNet = new NpiDataClient({
    fetchImpl: async () => {
      throw new Error("ECONNREFUSED");
    },
  });
  await assert.rejects(
    () => clientNet.getProvider("1003000126"),
    (err) => err instanceof NpiApiError && err.statusCode === null
  );

  const clientAbort = new NpiDataClient({
    timeoutMs: 20,
    fetchImpl: async (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          const e = new Error("Aborted");
          e.name = "AbortError";
          reject(e);
        });
      }),
  });
  await assert.rejects(
    () => clientAbort.getProvider("1003000126"),
    (err) => err instanceof NpiApiError && /timed out/i.test(err.message)
  );

  const clientBadJson = new NpiDataClient({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        throw new SyntaxError("Unexpected token");
      },
    }),
  });
  await assert.rejects(() => clientBadJson.getProvider("1003000126"), NpiApiError);
});

test("isOigExcluded handles standard and privacy-redacted profiles", async () => {
  const fixtures = {
    "1003000126": ENROLLED_PROVIDER,
    "1003005315": EXCLUDED_UNLISTED_PROVIDER,
    "1234567890": REDACTED_CLEAR_PROVIDER,
    "1234567891": REDACTED_EXCLUDED_PROVIDER,
  };
  const client = new NpiDataClient({
    fetchImpl: async (url) => {
      const npi = url.split("/").pop();
      return jsonResponse(fixtures[npi], 200);
    },
  });

  assert.equal(await client.isOigExcluded("1003000126"), false);
  assert.equal(await client.isOigExcluded("1003005315"), true);
  assert.equal(await client.isOigExcluded("1234567890"), false);
  assert.equal(await client.isOigExcluded("1234567891"), true);
});

test("getPecosEligibility handles all 3 live API states", async () => {
  const fixtures = {
    "1003000126": ENROLLED_PROVIDER,
    "1003005315": EXCLUDED_UNLISTED_PROVIDER,
    "1234567890": REDACTED_CLEAR_PROVIDER,
  };
  const client = new NpiDataClient({
    fetchImpl: async (url) => {
      const npi = url.split("/").pop();
      return jsonResponse(fixtures[npi], 200);
    },
  });

  // State 1: Enrolled individual with PARTB
  const pecos1 = await client.getPecosEligibility("1003000126");
  assert.ok(pecos1 !== null);
  assert.equal(pecos1.PARTB, "Y");
  assert.equal(pecos1.NPI, "1003000126");

  // State 2: Unlisted / institutional NPI-2 ({ note }) -> null
  assert.equal(await client.getPecosEligibility("1003005315"), null);

  // State 3: Privacy-redacted profile (compliance omitted) -> null
  assert.equal(await client.getPecosEligibility("1234567890"), null);
});

test("batchLookup deduplicates, caps concurrency <= 4, and isolates errors", async () => {
  let active = 0;
  let maxActive = 0;
  const calls = [];

  const client = new NpiDataClient({
    fetchImpl: async (url) => {
      const npi = url.split("/").pop();
      calls.push(npi);
      active += 1;
      if (active > maxActive) maxActive = active;
      try {
        await new Promise((r) => setTimeout(r, 20));
        if (npi === "0000000000") {
          return jsonResponse({ error: "NPI not found", npi }, 404);
        }
        if (npi === "1003005315") {
          return jsonResponse(EXCLUDED_UNLISTED_PROVIDER, 200);
        }
        return jsonResponse({ ...ENROLLED_PROVIDER, npi }, 200);
      } finally {
        active -= 1;
      }
    },
  });

  const inputs = [
    "1003000126",
    " 1003000126 ",
    "1003005315",
    "bad-npi",
    "0000000000",
    "1043204837",
    "1477886752",
    "1003005315",
    "1999999999",
  ];
  const results = await client.batchLookup(inputs, { concurrency: 20 });

  assert.deepEqual(
    results.map((r) => r.npi),
    ["1003000126", "1003005315", "bad-npi", "0000000000", "1043204837", "1477886752", "1999999999"]
  );
  assert.ok(maxActive <= 4, `Expected maxActive <= 4, got ${maxActive}`);
  assert.equal(calls.length, 6);

  const byNpi = Object.fromEntries(results.map((r) => [r.npi, r]));
  assert.equal(byNpi["1003000126"].ok, true);
  assert.equal(byNpi["1003005315"].ok, true);
  assert.equal(byNpi["bad-npi"].ok, false);
  assert.equal(byNpi["bad-npi"].errorType, "RangeError");
  assert.equal(byNpi["0000000000"].ok, false);
  assert.equal(byNpi["0000000000"].errorType, "NpiNotFoundError");

  assert.deepEqual(await client.batchLookup([]), []);
});

test("edge cases: whitespace trimming, non-ASCII rejection, concurrency clamping, partial failures", async () => {
  const seenUrls = [];
  const client = new NpiDataClient({
    fetchImpl: async (url) => {
      seenUrls.push(url);
      const npi = url.split("/").pop();
      if (npi === "0000000000") {
        return jsonResponse({ error: "NPI not found", npi }, 404);
      }
      if (npi === "9999999999") {
        return {
          ok: false,
          status: 503,
          async text() {
            return "busy";
          },
        };
      }
      return jsonResponse({ ...ENROLLED_PROVIDER, npi }, 200);
    },
  });

  // Whitespace-padded valid NPI should be trimmed
  const padded = await client.getProvider(" 1003000126 \n\t");
  assert.equal(padded.npi, "1003000126");
  assert.equal(seenUrls[seenUrls.length - 1], "https://npidata.net/api/v1/npi/1003000126");

  // Non-ASCII digits and whitespace-only strings must throw without calling fetch
  const before = seenUrls.length;
  for (const bad of ["100300012a", "   ", "١٢٣٤٥٦٧٨٩٠", "１２３４５６７８９０", undefined]) {
    await assert.rejects(() => client.getProvider(bad), Error);
  }
  assert.equal(seenUrls.length, before);

  // Concurrency clamping (0, -3, 100, NaN) and partial failures
  for (const concurrency of [0, -3, 100, NaN]) {
    const res = await client.batchLookup(
      ["1003000126", " 1003000126 ", "0000000000", "9999999999", "100300012a", "١٢٣٤٥٦٧٨٩٠", ""],
      { concurrency }
    );
    const byNpi = Object.fromEntries(res.map((r) => [r.npi, r]));
    assert.equal(byNpi["1003000126"].ok, true);
    assert.equal(byNpi["0000000000"].errorType, "NpiNotFoundError");
    assert.equal(byNpi["9999999999"].errorType, "NpiApiError");
    assert.equal(byNpi["100300012a"].errorType, "RangeError");
    assert.equal(byNpi["١٢٣٤٥٦٧٨٩٠"].errorType, "RangeError");
    assert.equal(byNpi[""].errorType, "RangeError");
  }
});
