export const DEFAULT_BASE_URL: string;
export const DEFAULT_TIMEOUT_MS: number;
export const DEFAULT_USER_AGENT: string;

export interface NpiAddress {
  address_1?: string;
  address_2?: string;
  address_purpose?: "LOCATION" | "MAILING" | string;
  address_type?: string;
  city?: string;
  state?: string;
  postal_code?: string;
  country_code?: string;
  country_name?: string;
  telephone_number?: string;
  fax_number?: string;
}

export interface NpiTaxonomy {
  code: string;
  desc?: string;
  license?: string | null;
  primary?: boolean;
  state?: string;
  taxonomy_group?: string;
}

export interface OigMatch {
  name?: string;
  npi?: string;
  specialty?: string;
  city?: string;
  state?: string;
  excl_type?: string;
  excl_date?: string;
  statute_desc?: string;
}

export interface OigExclusionResult {
  excluded: boolean;
  status: "CLEAR" | "EXCLUDED" | string;
  matches: OigMatch[];
  totalDbRecords?: number;
}

export interface PecosEligibility {
  NPI: string;
  LAST_NAME?: string;
  FIRST_NAME?: string;
  PARTB: string;
  DME?: string;
  HHA?: string;
  PMD?: string;
  HOSPICE?: string;
}

export interface PecosNote {
  note: string;
}

export interface MedicareHcpcsService {
  code: string;
  description: string;
  services: string;
  beneficiaries: string;
}

export interface MedicareUtilization {
  total_beneficiaries: string;
  total_services: string;
  total_medicare_allowed_amt: string;
  top_hcpcs_services: MedicareHcpcsService[];
}

export interface CmsMedicareCrosswalk {
  medicare_code: string;
  medicare_type: string;
}

export interface ProviderEnrichment {
  plain_english_specialty: string;
  certifying_board: string;
  cms_medicare_crosswalk: CmsMedicareCrosswalk[];
}

export interface StandardProviderProfile {
  npi: string;
  enumeration_type: "NPI-1" | "NPI-2" | string;
  basic: Record<string, unknown>;
  addresses: NpiAddress[];
  taxonomies: NpiTaxonomy[];
  compliance: {
    oig_leie_exclusion: OigExclusionResult;
    cms_pecos_eligibility: PecosEligibility | PecosNote;
  };
  medicare_utilization: MedicareUtilization | null;
  enrichment: ProviderEnrichment;
}

export interface RedactedProviderProfile {
  npi: string;
  status: "contact_redacted_by_provider";
  oig_screening: OigExclusionResult;
  registry: string;
}

export type ProviderProfile = StandardProviderProfile | RedactedProviderProfile;

export interface BatchLookupOptions {
  concurrency?: number;
}

export interface BatchLookupItem {
  npi: string;
  ok: boolean;
  data: ProviderProfile | null;
  error: string | null;
  errorType: string | null;
}

export interface NpiDataClientOptions {
  baseUrl?: string;
  timeoutMs?: number;
  userAgent?: string;
  fetchImpl?: typeof fetch;
}

export class NpiDataError extends Error {}

export class NpiNotFoundError extends NpiDataError {
  readonly npi: string;
  constructor(npi: string, message?: string);
}

export class NpiApiError extends NpiDataError {
  readonly statusCode: number | null;
  readonly npi: string | null;
  constructor(message: string, options?: { statusCode?: number | null; npi?: string | null });
}

export class NpiDataClient {
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly userAgent: string;

  constructor(options?: NpiDataClientOptions);

  getProvider(npi: string): Promise<ProviderProfile>;
  isOigExcluded(npi: string): Promise<boolean>;
  getPecosEligibility(npi: string): Promise<PecosEligibility | null>;
  batchLookup(npis: Iterable<string>, options?: BatchLookupOptions): Promise<BatchLookupItem[]>;
}

export function getProvider(npi: string): Promise<ProviderProfile>;
export function isOigExcluded(npi: string): Promise<boolean>;
export function getPecosEligibility(npi: string): Promise<PecosEligibility | null>;
export function batchLookup(
  npis: Iterable<string>,
  options?: BatchLookupOptions
): Promise<BatchLookupItem[]>;
