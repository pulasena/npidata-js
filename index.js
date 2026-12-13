"use strict";

const DEFAULT_BASE_URL = "https://npidata.net";
const DEFAULT_TIMEOUT_MS = 10000;
const DEFAULT_USER_AGENT = "npidata-js/0.1.0 (+https://npidata.net/api-docs/)";
const MAX_BATCH_CONCURRENCY = 4;
const NPI_PATTERN = /^\d{10}$/;

class NpiDataError extends Error {
  constructor(message) {
    super(message);
    this.name = "NpiDataError";
  }
}

class NpiNotFoundError extends NpiDataError {
  constructor(npi, message) {
    super(message || `NPI not found: ${npi}`);
    this.name = "NpiNotFoundError";
    this.npi = npi;
  }
}

class NpiApiError extends NpiDataError {
  constructor(message, { statusCode = null, npi = null } = {}) {
    super(message);
    this.name = "NpiApiError";
    this.statusCode = statusCode;
    this.npi = npi;
  }
}

function validateNpi(npi) {
  if (typeof npi !== "string") {
    throw new TypeError("NPI must be a 10-digit string.");
  }
  const cleaned = npi.trim();
  if (!NPI_PATTERN.test(cleaned)) {
    throw new RangeError(`Invalid 10-digit NPI: ${JSON.stringify(npi)}`);
  }
  return cleaned;
}

function NpiDataClient(options = {}) {
  if (!(this instanceof NpiDataClient)) {
    return new NpiDataClient(options);
  }
  const opts = options && typeof options === "object" ? options : {};
  const baseUrl = opts.baseUrl !== undefined ? opts.baseUrl : DEFAULT_BASE_URL;
  const timeoutMs = opts.timeoutMs !== undefined ? opts.timeoutMs : DEFAULT_TIMEOUT_MS;
  const userAgent = opts.userAgent !== undefined ? opts.userAgent : DEFAULT_USER_AGENT;
  const fetchImpl = opts.fetchImpl || globalThis.fetch;

  if (typeof baseUrl !== "string" || !baseUrl.trim()) {
    throw new TypeError("baseUrl must be a non-empty string.");
  }
  if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError("timeoutMs must be a positive number.");
  }
  if (typeof fetchImpl !== "function") {
    throw new Error("A fetch implementation is required (Node >= 18 or browser fetch).");
  }

  this.baseUrl = baseUrl.replace(/\/+$/, "");
  this.timeoutMs = timeoutMs;
  this.userAgent = userAgent || DEFAULT_USER_AGENT;
  this._fetch = fetchImpl;
}

NpiDataClient.prototype._requestJson = async function _requestJson(url, npi) {
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), this.timeoutMs)
    : null;

  let response;
  try {
    response = await this._fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": this.userAgent,
      },
      signal: controller ? controller.signal : undefined,
    });
  } catch (err) {
    if (err && err.name === "AbortError") {
      throw new NpiApiError(`Request timed out after ${this.timeoutMs}ms querying ${url}`, {
        statusCode: null,
        npi,
      });
    }
    throw new NpiApiError(`Network error querying ${url}: ${err && err.message ? err.message : String(err)}`, {
      statusCode: null,
      npi,
    });
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }

  if (response.status === 404) {
    throw new NpiNotFoundError(npi);
  }
  if (!response.ok) {
    let preview = "";
    try {
      preview = (await response.text()).trim().slice(0, 200);
    } catch (_ignored) {
      preview = "";
    }
    const detail = preview ? `HTTP ${response.status} from ${url}: ${preview}` : `HTTP ${response.status} from ${url}`;
    throw new NpiApiError(detail, { statusCode: response.status, npi });
  }

  let payload;
  try {
    payload = await response.json();
  } catch (err) {
    throw new NpiApiError(`Invalid JSON response from ${url}: ${err && err.message ? err.message : String(err)}`, {
      statusCode: response.status,
      npi,
    });
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new NpiApiError(`Unexpected JSON payload type from ${url}: expected object`, {
      statusCode: response.status,
      npi,
    });
  }

  return payload;
};

NpiDataClient.prototype.getProvider = async function getProvider(npi) {
  const cleaned = validateNpi(npi);
  const url = `${this.baseUrl}/api/v1/npi/${cleaned}`;
  return this._requestJson(url, cleaned);
};

NpiDataClient.prototype.isOigExcluded = async function isOigExcluded(npi) {
  const data = await this.getProvider(npi);
  const compliance = data.compliance;
  if (compliance && typeof compliance === "object") {
    const oig = compliance.oig_leie_exclusion;
    if (oig && typeof oig === "object" && "excluded" in oig) {
      return Boolean(oig.excluded);
    }
  }
  const redactedOig = data.oig_screening;
  if (redactedOig && typeof redactedOig === "object" && "excluded" in redactedOig) {
    return Boolean(redactedOig.excluded);
  }
  return false;
};

NpiDataClient.prototype.getPecosEligibility = async function getPecosEligibility(npi) {
  const data = await this.getProvider(npi);
  if (data.status === "contact_redacted_by_provider") {
    return null;
  }
  const compliance = data.compliance;
  if (!compliance || typeof compliance !== "object") {
    return null;
  }
  const pecos = compliance.cms_pecos_eligibility;
  if (!pecos || typeof pecos !== "object" || !Object.prototype.hasOwnProperty.call(pecos, "PARTB")) {
    return null;
  }
  return pecos;
};

NpiDataClient.prototype.batchLookup = async function batchLookup(npis, options = {}) {
  const rawConcurrency = options && typeof options === "object" && options.concurrency !== undefined
    ? Number(options.concurrency)
    : MAX_BATCH_CONCURRENCY;
  const concurrency = Math.max(
    1,
    Math.min(Number.isFinite(rawConcurrency) ? Math.trunc(rawConcurrency) : MAX_BATCH_CONCURRENCY, MAX_BATCH_CONCURRENCY)
  );

  const orderedUnique = [];
  const seen = new Set();
  for (const raw of npis || []) {
    const key = typeof raw === "string" ? raw.trim() : String(raw);
    if (!seen.has(key)) {
      seen.add(key);
      orderedUnique.push(key);
    }
  }

  if (orderedUnique.length === 0) {
    return [];
  }

  const results = new Array(orderedUnique.length);
  let nextIndex = 0;

  const worker = async () => {
    while (true) {
      const current = nextIndex;
      nextIndex += 1;
      if (current >= orderedUnique.length) {
        return;
      }
      const candidate = orderedUnique[current];
      try {
        const provider = await this.getProvider(candidate);
        results[current] = {
          npi: provider.npi || candidate,
          ok: true,
          data: provider,
          error: null,
          errorType: null,
        };
      } catch (err) {
        results[current] = {
          npi: candidate,
          ok: false,
          data: null,
          error: err && err.message ? err.message : String(err),
          errorType: err && err.name ? err.name : "Error",
        };
      }
    }
  };

  const workerCount = Math.min(concurrency, orderedUnique.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
};

const defaultClient = new NpiDataClient();

function getProvider(npi) {
  return defaultClient.getProvider(npi);
}

function isOigExcluded(npi) {
  return defaultClient.isOigExcluded(npi);
}

function getPecosEligibility(npi) {
  return defaultClient.getPecosEligibility(npi);
}

function batchLookup(npis, options) {
  return defaultClient.batchLookup(npis, options);
}

module.exports = {
  DEFAULT_BASE_URL,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_USER_AGENT,
  NpiDataClient,
  NpiDataError,
  NpiNotFoundError,
  NpiApiError,
  getProvider,
  isOigExcluded,
  getPecosEligibility,
  batchLookup,
};
