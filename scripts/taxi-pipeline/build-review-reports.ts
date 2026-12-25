import { basename } from 'node:path';
import { digest, read, write } from './files';
import { geography, reconcile } from './validation';
import { evaluate } from './workflow';
import type { Manifest, Raw, Link } from './model';

const labels: Record<string, string> = {
  '01': 'rhodope',
  '04': 'thasos',
  '05': 'kavala',
};

async function main() {
  const geo = geography();
  for (const [code, label] of Object.entries(labels)) {
    const m = read<Manifest>(`data/taxi-bases/manifests/${code}.json`);
    const raw = read<Raw>(m.raw);
    const result = reconcile(m, raw);
    const links = read<Link[]>(m.associations);
    const pair = (link: Link) => `${link.taxi_base_code}/${link.municipal_community_elstat_code}`;
    const pairCounts = new Map<string, number>();
    const owners = new Map<string, Set<string>>();
    for (const link of links) {
      pairCounts.set(pair(link), (pairCounts.get(pair(link)) ?? 0) + 1);
      const ownerSet = owners.get(link.municipal_community_elstat_code) ?? new Set<string>();
      ownerSet.add(link.taxi_base_code);
      owners.set(link.municipal_community_elstat_code, ownerSet);
    }
    const resolutionEvidence = m.resolutions.map((resolution) => {
      const base = raw.taxi_bases.find((row) => row.sequence === resolution.taxi_base_sequence)!;
      const district = base.districts.find((row) => row.sequence === resolution.district_sequence)!;
      return {
        taxi_base_code: m.base_registry[String(base.sequence)].code,
        source_base_sequence: base.sequence,
        source_name_el: district.name_el,
        source_pdf: m.sources[0].path,
        source_page: district.page,
        match_type: 'documented_nominal_resolution',
        elstat_communities: resolution.community_codes.map((elstat_code) => {
          const community = geo.communities.find((row) => row.elstat_code === elstat_code)!;
          return {
            elstat_code,
            code: community.code,
            name_el: community.name_el,
            name_latin: community.name_latin,
            municipal_unit_elstat_code: community.municipal_unit_elstat_code,
          };
        }),
        evidence: resolution.evidence,
        reviewed_by: resolution.reviewed_by,
        historical_identity_verified: false,
      };
    });
    if (resolutionEvidence.length)
      write(`data/taxi-bases/reports/${label}-nominal-resolution-evidence.json`, resolutionEvidence);
    write(`data/taxi-bases/reports/${label}-reconciliation.json`, {
      regional_unit: code,
      source_territories: raw.taxi_bases.reduce((count, row) => count + row.districts.length, 0),
      bases: result.bases.length,
      associations: links.length,
      exact_nominal_matches: result.matches.filter((match) => match.status === 'exact_match' &&
        !m.resolutions.some((r) => r.taxi_base_sequence === match.taxi_base_sequence &&
          r.district_sequence === match.district_sequence)).length,
      documented_nominal_resolutions: resolutionEvidence.length,
      unresolved: result.matches.filter((match) => !match.selected.length),
      duplicate_pairs: [...pairCounts].filter(([, count]) => count > 1).map(([key]) => key),
      communities_assigned_to_multiple_bases: [...owners].filter(([, set]) => set.size > 1).map(([community, set]) =>
        ({ community, taxi_bases: [...set] })),
      bases_without_associations: result.bases.filter((base) => !links.some((link) => link.taxi_base_code === base.code)).map((base) => base.code),
      coverage: {
        current_elstat_communities_in_scope: result.coverage.total,
        associated: result.coverage.associated,
        unassociated: result.coverage.unassociated.map((community) => ({
          elstat_code: community.elstat_code, name_el: community.name_el,
        })),
        percent: Number((100 * result.coverage.associated / result.coverage.total).toFixed(2)),
        note: 'Current ELSTAT coverage is descriptive; source territories are not invented to reach 100%.',
      },
      matches: result.matches,
      historical_identity_verified: false,
    });
    const audited = await evaluate(code, true, true);
    const sourceTextErrors = audited.result.issues.filter((issue) => issue.key === 'source_text');
    const sources = m.sources.map((source) => ({
      path: source.path,
      sha256_declared: source.sha256,
      sha256_actual: digest(source.path),
      role: source.role,
    }));
    write(`data/taxi-bases/reports/${label}-documentary-verification.json`, {
      regional_unit: code,
      sources,
      pdf_text_audit: sourceTextErrors.length ? 'failed' : 'passed',
      pdf_text_errors: sourceTextErrors,
      visual_review: m.layout_review,
      nominal_correspondence: 'documented_in_reconciliation',
      territorial_identity: m.documentary.historical_continuity,
      current_validity: m.documentary.current_validity,
      documentary_status: 'pending_review',
      limitations: m.documentary.limitations,
      unassociated_elstat_communities: result.coverage.unassociated.length,
      database_access: false,
    });
    write(`data/taxi-bases/reports/${label}-legal-history-review.json`, {
      regional_unit: code,
      sources: m.sources.map((source) => basename(source.path)),
      historical_continuity: m.documentary.historical_continuity,
      current_validity: m.documentary.current_validity,
      documentary_status: 'pending_review',
      limitations: m.documentary.limitations,
      missing_documents: m.documentary.missing_documents,
      conclusion: 'Nominal and administrative matching does not certify historical territorial identity or current legal validity.',
    });
  }
  const before = read<{units: Record<string, {associations: Link[]}>}>(
    'data/taxi-bases/reports/01-05-pre-run.json');
  const diff: Record<string, unknown> = {};
  for (const code of ['01', '05']) {
    const m = read<Manifest>(`data/taxi-bases/manifests/${code}.json`);
    const previous = before.units[code].associations;
    const current = read<Link[]>(m.associations);
    const oldPairs = new Set(previous.map((link) => `${link.taxi_base_code}/${link.municipal_community_elstat_code}`));
    const newPairs = new Set(current.map((link) => `${link.taxi_base_code}/${link.municipal_community_elstat_code}`));
    diff[code] = {
      before: previous.length,
      after: current.length,
      added: current.filter((link) => !oldPairs.has(`${link.taxi_base_code}/${link.municipal_community_elstat_code}`)),
      removed: previous.filter((link) => !newPairs.has(`${link.taxi_base_code}/${link.municipal_community_elstat_code}`)),
      unchanged_count: current.filter((link) => oldPairs.has(`${link.taxi_base_code}/${link.municipal_community_elstat_code}`)).length,
      final_dataset_sha256: digest(m.associations),
    };
  }
  write('data/taxi-bases/reports/01-05-association-diff.json', {
    database_access: false, units: diff,
  });
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
