import { getTableColumns } from 'drizzle-orm';
import { taxiBases } from '../../src/database/schema';
import { read } from './files';
import { validateSettlementLinks, type SettlementGeo } from './settlement-validation';
import type {
  Geo,
  Manifest,
  Raw,
  Base,
  Link,
  Issue,
  Match,
  Result,
  SettlementLink,
} from './model';

export function normalize(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleUpperCase('el')
    .replace(
      /^(ΔΗΜΟΤΙΚΗ ΚΟΙΝΟΤΗΤΑ|ΤΟΠΙΚΗ ΚΟΙΝΟΤΗΤΑ|ΔΗΜΟΤΙΚΟ ΔΙΑΜΕΡΙΣΜΑ|ΤΟΠΙΚΟ ΔΙΑΜΕΡΙΣΜΑ|ΚΟΙΝΟΤΗΤΑ)\s+/u,
      '',
    )
    .replace(/\s+/g, ' ')
    .trim();
}
export function geography() {
  const load = (name: string) => read<Geo[]>(`data/elstat/${name}.json`);
  const regions = load('regions'),
    regional = load('regional_units'),
    municipalities = load('municipalities');
  const units = load('municipal_units'),
    communities = load('municipal_communities');
  for (const list of [regions, regional, municipalities, units, communities]) {
    if (new Set(list.map((r) => r.elstat_code)).size !== list.length)
      throw new Error('Duplicate ELSTAT codes');
  }
  const enriched = communities.map((c) => {
    const u = units.find((u) => u.elstat_code === c.municipal_unit_elstat_code);
    const m = municipalities.find(
      (m) => m.elstat_code === u?.municipality_elstat_code,
    );
    const r = regional.find(
      (r) => r.elstat_code === m?.regional_unit_elstat_code,
    );
    if (
      !u ||
      !m ||
      !r ||
      !regions.some((x) => x.elstat_code === r.region_elstat_code)
    )
      throw new Error(`Broken hierarchy: ${c.elstat_code}`);
    return {
      ...c,
      municipality_elstat_code: m.elstat_code,
      regional_unit_elstat_code: r.elstat_code,
    };
  });
  return { regions, regional, municipalities, units, communities: enriched };
}
export function validateManifest(m: Manifest) {
  if (
    m.version !== 1 ||
    !/^\d{2}$/.test(m.regional_unit) ||
    !Array.isArray(m.scope) ||
    !m.scope.includes(m.regional_unit) ||
    new Set(m.scope).size !== m.scope.length
  )
    throw new Error('Invalid manifest scope');
  const g = geography();
  if (!m.scope.every((c) => g.regional.some((r) => r.elstat_code === c)))
    throw new Error('Unknown regional unit');
  if (
    !Array.isArray(m.sources) ||
    !m.sources.length ||
    new Set(m.sources.map((s) => s.id)).size !== m.sources.length
  )
    throw new Error('Invalid sources');
  for (const s of m.sources)
    if (!s.id || !/^[a-f0-9]{64}$/i.test(s.sha256) || !s.path.endsWith('.pdf'))
      throw new Error('Invalid source fingerprint');
  if (
    !['not_verified', 'partial', 'documented'].includes(
      m.documentary.historical_continuity,
    ) ||
    !['not_verified', 'documented_as_of'].includes(
      m.documentary.current_validity,
    ) ||
    !Array.isArray(m.documentary.limitations) ||
    !Array.isArray(m.documentary.missing_documents) ||
    !Array.isArray(m.documentary.evidence)
  )
    throw new Error('Invalid documentary assessment');
  if (
    (m.documentary.historical_continuity === 'documented' ||
      m.documentary.current_validity === 'documented_as_of') &&
    !m.documentary.evidence.length
  )
    throw new Error('Documentary evidence required');
  if (
    m.documentary.current_validity === 'documented_as_of' &&
    !/^\d{4}-\d{2}-\d{2}$/.test(m.documentary.as_of ?? '')
  )
    throw new Error('Dated validity assessment required');
  for (const a of m.accepted_anomalies)
    if (!a.key || !a.reason?.trim())
      throw new Error('Anomaly acceptance needs a reason');
}
export function validateDatasets(bases: Base[], links: Link[], allowEmptyCommunityLinks = false) {
  if (
    !Array.isArray(bases) ||
    !bases.length ||
    !Array.isArray(links) ||
    (!links.length && !allowEmptyCommunityLinks)
  )
    throw new Error('Empty datasets');
  const columns = getTableColumns(taxiBases);
  const fields = {
    code: columns.code,
    name_el: columns.nameEl,
    name_en: columns.nameEn,
    name_latin: columns.nameLatin,
  };
  const codes = new Set<string>();
  for (const row of bases) {
    if (
      !row ||
      Object.keys(row).sort().join() !== Object.keys(fields).sort().join()
    )
      throw new Error('Invalid base fields');
    for (const [field, column] of Object.entries(fields)) {
      const value = row[field as keyof Base];
      const limit = Number(/^varchar\((\d+)\)$/.exec(column.getSQLType())?.[1]);
      if (
        !limit ||
        typeof value !== 'string' ||
        !value.trim() ||
        value !== value.trim() ||
        value.includes('\0') ||
        [...value].length > limit
      )
        throw new Error(`Invalid ${field}`);
    }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(row.code) || codes.has(row.code))
      throw new Error('Duplicate/invalid base code');
    codes.add(row.code);
  }
  const pairs = new Set<string>();
  const geoCodes = new Set(geography().communities.map((c) => c.elstat_code));
  for (const row of links) {
    if (
      !row ||
      Object.keys(row).sort().join() !==
        'municipal_community_elstat_code,taxi_base_code' ||
      !codes.has(row.taxi_base_code) ||
      !/^\d{8}$/.test(row.municipal_community_elstat_code) ||
      !geoCodes.has(row.municipal_community_elstat_code)
    )
      throw new Error('Invalid association reference');
    const pair = `${row.taxi_base_code}/${row.municipal_community_elstat_code}`;
    if (pairs.has(pair)) throw new Error(`Duplicate association: ${pair}`);
    pairs.add(pair);
  }
  // Community uniqueness is intentionally NOT a global constraint.
}
export function reconcile(m: Manifest, raw: Raw): Result {
  validateManifest(m);
  const scoped = geography().communities.filter((c) =>
    m.scope.includes(c.regional_unit_elstat_code),
  );
  const issues: Issue[] = [],
    matches: Match[] = [],
    bases: Base[] = [],
    associations: Link[] = [];
  const add = (
    key: string,
    message: string,
    severity: Issue['severity'] = 'review',
  ) => issues.push({ key, message, severity });
  if (!raw || !Array.isArray(raw.taxi_bases) || !raw.taxi_bases.length)
    throw new Error('Empty or invalid raw');
  const seqs = new Set<number>(),
    usedResolutions = new Set<string>();
  for (const b of raw.taxi_bases) {
    if (
      !Number.isInteger(b.sequence) ||
      b.sequence < 1 ||
      seqs.has(b.sequence) ||
      !b.name_el?.trim()
    )
      throw new Error('Invalid base sequence/name');
    seqs.add(b.sequence);
    const registered = m.base_registry[String(b.sequence)];
    if (!registered || registered.name_el !== b.name_el) {
      add(
        `base:${b.sequence}`,
        'Missing stable code/translation or Greek name differs from raw',
        'error',
      );
      continue;
    }
    bases.push(registered);
    // A seat represented entirely by settlement links has no whole-community
    // district. Its settlement references are validated by validateData().
    if (!Array.isArray(b.districts) || (!b.districts.length && !m.settlement_associations))
      throw new Error('Empty districts');
    const ds = new Set<number>();
    for (const d of b.districts) {
      if (
        !Number.isInteger(d.sequence) ||
        d.sequence < 1 ||
        ds.has(d.sequence) ||
        !d.name_el?.trim()
      )
        throw new Error('Invalid district');
      ds.add(d.sequence);
      const context = scoped.filter(
        (c) =>
          (!d.municipal_unit_elstat_code ||
            c.municipal_unit_elstat_code === d.municipal_unit_elstat_code) &&
          (!d.municipality_elstat_code ||
            c.municipality_elstat_code === d.municipality_elstat_code),
      );
      const candidates = context
        .filter((c) => normalize(c.name_el) === normalize(d.name_el))
        .map((c) => c.elstat_code);
      const status =
        candidates.length === 1
          ? 'exact_match'
          : candidates.length
            ? 'ambiguous'
            : 'unmatched';
      const key = `${b.sequence}/${d.sequence}`;
      const resolutions = m.resolutions.filter(
        (r) =>
          r.taxi_base_sequence === b.sequence &&
          r.district_sequence === d.sequence,
      );
      if (resolutions.length > 1) throw new Error('Duplicate resolution');
      const resolution = resolutions[0];
      let selected = candidates.length === 1 ? candidates : [];
      if (resolution) {
        usedResolutions.add(key);
        if (
          !resolution.evidence?.trim() ||
          !resolution.reviewed_by?.trim() ||
          !resolution.community_codes.length ||
          new Set(resolution.community_codes).size !==
            resolution.community_codes.length ||
          !resolution.community_codes.every((code) =>
            scoped.some((c) => c.elstat_code === code),
          )
        )
          throw new Error('Invalid documented resolution');
        selected = resolution.community_codes;
      } else if (status !== 'exact_match')
        add(`match:${key}`, `${d.name_el}: ${status}`, 'error');
      matches.push({
        taxi_base_sequence: b.sequence,
        district_sequence: d.sequence,
        original: d.name_el,
        status,
        candidates,
        selected,
        method: resolution
          ? `documented_resolution: ${resolution.evidence}`
          : 'normalized_name_within_declared_context',
        historical_identity_verified: false,
      });
      for (const code of selected)
        associations.push({
          taxi_base_code: registered.code,
          municipal_community_elstat_code: code,
        });
    }
  }
  if (Object.keys(m.base_registry).length !== seqs.size)
    add('registry', 'Extra/missing base registry entries', 'error');
  if (usedResolutions.size !== m.resolutions.length)
    add('resolutions', 'Unused resolutions', 'error');
  // Multiple historical names may legitimately resolve to the same pair.
  const unique = [
    ...new Map(
      associations.map((a) => [
        `${a.taxi_base_code}/${a.municipal_community_elstat_code}`,
        a,
      ]),
    ).values(),
  ];
  if (unique.length !== associations.length)
    add(
      'duplicate_resolutions',
      'Multiple districts resolve to the same association; emitted once',
    );
  const assigned = new Set(
    unique.map((a) => a.municipal_community_elstat_code),
  );
  const unassociated = scoped.filter((c) => !assigned.has(c.elstat_code));
  if (unassociated.length)
    add('coverage', `${unassociated.length} communities not associated`);
  for (const code of assigned) {
    const owners = unique
      .filter((a) => a.municipal_community_elstat_code === code)
      .map((a) => a.taxi_base_code);
    if (owners.length > 1)
      add(
        `overlap:${code}`,
        `Community assigned to multiple bases: ${owners.join(', ')}`,
      );
  }
  if (
    !m.layout_review?.reviewed_by ||
    !m.layout_review.notes ||
    m.sources.some((s) => m.layout_review?.source_hashes[s.id] !== s.sha256)
  )
    add(
      'layout',
      'Columns/page continuations not reviewed for these exact PDFs',
      'error',
    );
  if (m.documentary.historical_continuity !== 'documented')
    add(
      'historical_continuity',
      'Historical territorial identity is not conclusively documented',
    );
  if (m.documentary.current_validity !== 'documented_as_of')
    add('current_validity', 'Current regulatory validity not verified');
  try {
    validateTerritorialDatasets(m, bases, unique);
  } catch (e) {
    add('schema', (e as Error).message, 'error');
  }
  const blocking = issues.filter(
    (i) =>
      i.severity === 'error' ||
      !m.accepted_anomalies.some((a) => a.key === i.key),
  );
  return {
    matches,
    bases,
    associations: unique,
    issues,
    blocking,
    coverage: { total: scoped.length, associated: assigned.size, unassociated },
    documentary: m.documentary,
  };
}

/** Preserve the existing settlement-only model in reconciliation/publication too. */
export function validateTerritorialDatasets(m: Manifest, bases: Base[], links: Link[]) {
  validateDatasets(bases, links, !!m.settlement_associations);
  if (!m.settlement_associations) return;
  const settlements = read<SettlementLink[]>(m.settlement_associations);
  if (!Array.isArray(settlements)) throw new Error('Invalid settlement association dataset');
  const errors = validateSettlementLinks(bases, links, settlements,
    read<SettlementGeo[]>('data/elstat/settlements.json'), m.regional_unit);
  const used = new Set([...links, ...settlements].map((link) => link.taxi_base_code));
  for (const base of bases)
    if (!used.has(base.code)) errors.push(`Unassociated taxi base ${base.code}`);
  if (errors.length) throw new Error(errors.join('; '));
}
