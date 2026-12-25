export type Geo = {
  code: string;
  elstat_code: string;
  name_el: string;
  name_latin: string;
  region_elstat_code?: string;
  regional_unit_elstat_code?: string;
  municipality_elstat_code?: string;
  municipal_unit_elstat_code?: string;
};
export type Base = {
  code: string;
  name_el: string;
  name_en: string;
  name_latin: string;
};
export type Link = {
  taxi_base_code: string;
  municipal_community_elstat_code: string;
};
export type SettlementLink = {
  taxi_base_code: string;
  settlement_elstat_code: string;
};
export type Source = {
  id: string;
  path: string;
  sha256: string;
  url: string | null;
  date: string | null;
  ada: string | null;
  fek: string | null;
  role: string;
};
export type District = {
  sequence: number;
  name_el: string;
  page: number;
  source_id?: string;
  municipal_unit_elstat_code?: string;
  municipality_elstat_code?: string;
};
export type Raw = {
  taxi_bases: {
    sequence: number;
    name_el: string;
    canonical_name_el?: string;
    source_text_verbatim?: string;
    verification_method?: string;
    normalization_notes?: string;
    name_page: number;
    source_id?: string;
    districts: District[];
  }[];
};
export type Manifest = {
  version: 1;
  regional_unit: string;
  scope: string[];
  dataset_hashes?: Record<string, string>;
  sources: Source[];
  raw: string;
  bases: string;
  associations: string;
  settlement_associations?: string;
  settlement_resolutions?: {
    taxi_base_code: string;
    settlement_elstat_code: string;
    source_id: string;
    source_page: number;
    evidence: string;
    reviewed_by: string;
  }[];
  layout_review: {
    reviewed_by: string;
    notes: string;
    source_hashes: Record<string, string>;
  } | null;
  documentary: {
    historical_continuity: 'not_verified' | 'partial' | 'documented';
    current_validity: 'not_verified' | 'documented_as_of';
    as_of: string | null;
    limitations: string[];
    missing_documents: string[];
    evidence: string[];
  };
  // Stable sequence -> code/name assignment. Never renumber an existing base.
  base_registry: Record<string, Base>;
  resolutions: {
    taxi_base_sequence: number;
    district_sequence: number;
    community_codes: string[];
    evidence: string;
    reviewed_by: string;
  }[];
  accepted_anomalies: { key: string; reason: string }[];
};
export type Issue = {
  key: string;
  severity: 'error' | 'review';
  message: string;
};
export type Match = {
  taxi_base_sequence: number;
  district_sequence: number;
  original: string;
  status: 'exact_match' | 'probable_match' | 'ambiguous' | 'unmatched';
  candidates: string[];
  selected: string[];
  method: string;
  historical_identity_verified: false;
};
export type Result = {
  matches: Match[];
  bases: Base[];
  associations: Link[];
  issues: Issue[];
  blocking: Issue[];
  coverage: { total: number; associated: number; unassociated: Geo[] };
  documentary: Manifest['documentary'];
};
