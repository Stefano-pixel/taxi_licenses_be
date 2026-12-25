import { existsSync } from 'node:fs';
import { digest, inside, read } from './files';
import { geography, validateDatasets } from './validation';
import type { Base, Link, SettlementLink, Manifest, Raw, Result } from './model';
import { validateSettlementLinks } from './settlement-validation';

type DataError = { key: string; message: string };

export function validateData(m: Manifest, result: Result) {
  const errors: DataError[] = [];
  const add = (key: string, message: string) => errors.push({ key, message });
  const excluded = new Set([
    'coverage', 'historical_continuity', 'current_validity', 'layout',
    'source_text',
  ]);
  for (const issue of result.issues) {
    if (excluded.has(issue.key)) continue;
    if (issue.severity === 'error' || issue.key === 'duplicate_resolutions' ||
        issue.key.startsWith('overlap:')) add(issue.key, issue.message);
  }
  let bases: Base[] = [], links: Link[] = [], settlementLinks: SettlementLink[] = [];
  try {
    bases = read<Base[]>(m.bases);
    links = read<Link[]>(m.associations);
    validateDatasets(bases, links, !!m.settlement_associations);
    if (m.settlement_associations) {
      settlementLinks = read<SettlementLink[]>(m.settlement_associations);
      if (!Array.isArray(settlementLinks)) throw new Error('Invalid settlement association dataset');
      const settlements = read<{ elstat_code: string; municipal_community_elstat_code: string }[]>('data/elstat/settlements.json');
      for (const error of validateSettlementLinks(bases, links, settlementLinks, settlements, m.regional_unit))
        add('settlement_association', error);
      for (const link of settlementLinks) {
        const evidence = m.settlement_resolutions?.filter((r) =>
          r.taxi_base_code === link.taxi_base_code && r.settlement_elstat_code === link.settlement_elstat_code) ?? [];
        if (evidence.length !== 1 || !evidence[0].evidence?.trim() || !evidence[0].reviewed_by?.trim() ||
            !Number.isInteger(evidence[0].source_page) || evidence[0].source_page < 1 ||
            !m.sources.some((s) => s.id === evidence[0].source_id))
          add('settlement_resolution_evidence', `${link.taxi_base_code}/${link.settlement_elstat_code}`);
      }
    }
  } catch (error) {
    add('json_schema', (error as Error).message);
  }
  const canonical = (rows: unknown[]) => rows.map((row) => JSON.stringify(row)).sort().join('\n');
  if (canonical(bases) !== canonical(result.bases) ||
      canonical(links) !== canonical(result.associations))
    add('reproducibility', 'Dataset differs from raw and documented resolutions');
  const hashes: Record<string, string> = {};
  for (const path of [m.bases, m.associations, ...(m.settlement_associations ? [m.settlement_associations] : [])]) {
    if (!existsSync(inside(path))) {
      add('dataset_hash', `Missing dataset: ${path}`);
      continue;
    }
    hashes[path] = digest(path);
    if (m.dataset_hashes?.[path] !== hashes[path])
      add('dataset_hash', `Manifest hash differs for ${path}`);
  }
  const baseCodes = new Set(bases.map((base) => base.code));
  const pairs = new Set<string>();
  const owners = new Map<string, string>();
  const associatedBases = new Set<string>();
  const scoped = new Map(geography().communities.map((c) => [c.elstat_code, c]));
  for (const link of links) {
    if (!baseCodes.has(link.taxi_base_code)) add('base_reference', link.taxi_base_code);
    const community = scoped.get(link.municipal_community_elstat_code);
    if (!community) add('elstat_reference', link.municipal_community_elstat_code);
    else if (!m.scope.includes(community.regional_unit_elstat_code!))
      add('regional_unit', link.municipal_community_elstat_code);
    const pair = `${link.taxi_base_code}/${link.municipal_community_elstat_code}`;
    if (pairs.has(pair)) add('duplicate_pair', pair);
    pairs.add(pair);
    const owner = owners.get(link.municipal_community_elstat_code);
    if (owner && owner !== link.taxi_base_code)
      add('duplicate_community', `${link.municipal_community_elstat_code}: ${owner}, ${link.taxi_base_code}`);
    owners.set(link.municipal_community_elstat_code, link.taxi_base_code);
    associatedBases.add(link.taxi_base_code);
  }
  for (const link of settlementLinks) associatedBases.add(link.taxi_base_code);
  const unassociatedBases = bases.filter((base) => !associatedBases.has(base.code)).map((base) => base.code);
  if (unassociatedBases.length) add('unassociated_bases', unassociatedBases.join(', '));
  const raw = read<Raw>(m.raw);
  if (/[?\uFFFD]/u.test(JSON.stringify(raw)))
    add('invalid_raw_text', 'Raw dataset contains an unreadable or placeholder character');
  for (const base of raw.taxi_bases) {
    const registered = m.base_registry[String(base.sequence)];
    const actual = bases.find((row) => row.code === registered?.code);
    if (!registered || !actual || JSON.stringify(registered) !== JSON.stringify(actual) ||
        registered.name_el !== base.name_el)
      add('base_registry', `Sequence ${base.sequence}`);
  }
  for (const resolution of m.resolutions) {
    const rawBase = raw.taxi_bases.find((base) => base.sequence === resolution.taxi_base_sequence);
    const district = rawBase?.districts.find((row) => row.sequence === resolution.district_sequence);
    if (!district || !resolution.evidence?.trim() || !resolution.reviewed_by?.trim())
      add('resolution_evidence', `${resolution.taxi_base_sequence}/${resolution.district_sequence}`);
    for (const code of resolution.community_codes)
      if (!links.some((link) => link.taxi_base_code === m.base_registry[String(resolution.taxi_base_sequence)]?.code &&
          link.municipal_community_elstat_code === code))
        add('unused_resolution', `${resolution.taxi_base_sequence}/${resolution.district_sequence}/${code}`);
  }
  const suspect = /[?\uFFFD]/u;
  for (const row of bases)
    if (Object.values(row).some((value) => !value?.trim() || suspect.test(value)))
      add('invalid_base_text', row.code);
  for (const row of links)
    if (Object.values(row).some((value) => !value?.trim() || suspect.test(value)))
      add('invalid_link_text', JSON.stringify(row));
  const documentaryWarnings = result.issues.filter((issue) => excluded.has(issue.key));
  return {
    regional_unit: m.regional_unit,
    data_status: errors.length ? 'failed' : 'passed',
    documentary_status: documentaryWarnings.length ? 'pending_review' : 'passed',
    bases: bases.length,
    associations: links.length,
    settlement_associations: settlementLinks.length,
    unresolved_used: result.matches.filter((match) => !match.selected.length).map((match) =>
      ({ taxi_base_sequence: match.taxi_base_sequence, district_sequence: match.district_sequence, original: match.original })),
    unassociated_bases: unassociatedBases,
    dataset_hashes: hashes,
    documentary_warnings: documentaryWarnings,
    errors,
    database_access: false,
  };
}
