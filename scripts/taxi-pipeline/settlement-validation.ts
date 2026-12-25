import type { Base, Link, SettlementLink } from './model';

export type SettlementGeo = {
  elstat_code: string;
  municipal_community_elstat_code: string;
};

/** Enforces the same disjoint-granularity rules as the additive SQL migration. */
export function validateSettlementLinks(
  bases: Base[],
  communityLinks: Link[],
  settlementLinks: SettlementLink[],
  settlements: SettlementGeo[],
  regionalUnit: string,
): string[] {
  const errors: string[] = [];
  const baseCodes = new Set(bases.map((b) => b.code));
  const communityOwners = new Set(communityLinks.map((a) => a.municipal_community_elstat_code));
  const known = new Map(settlements.map((s) => [s.elstat_code, s]));
  const owners = new Map<string, string>();
  for (const link of settlementLinks) {
    if (!link || Object.keys(link).sort().join() !== 'settlement_elstat_code,taxi_base_code') {
      errors.push('Invalid settlement association fields');
      continue;
    }
    if (!baseCodes.has(link.taxi_base_code)) errors.push(`Unknown taxi base ${link.taxi_base_code}`);
    const settlement = known.get(link.settlement_elstat_code);
    if (!settlement) {
      errors.push(`Unknown settlement ${link.settlement_elstat_code}`);
      continue;
    }
    if (!/^\d{10}$/.test(link.settlement_elstat_code) || !settlement.municipal_community_elstat_code.startsWith(regionalUnit))
      errors.push(`Settlement outside regional unit ${link.settlement_elstat_code}`);
    if (communityOwners.has(settlement.municipal_community_elstat_code))
      errors.push(`Whole-community and settlement links overlap: ${settlement.municipal_community_elstat_code}`);
    const previous = owners.get(link.settlement_elstat_code);
    if (previous) errors.push(`Duplicate or conflicting settlement assignment: ${link.settlement_elstat_code} (${previous}, ${link.taxi_base_code})`);
    owners.set(link.settlement_elstat_code, link.taxi_base_code);
  }
  return errors;
}
