import { existsSync } from 'node:fs';
import {
  HOME,
  inside,
  read,
  write,
  digest,
  manifestPath,
  approvalPath,
  inventory,
} from './files';
import { geography, reconcile, validateTerritorialDatasets } from './validation';
import { verifySourceText } from './sources';
import type { Manifest, Raw, Base, Link, Result, Source } from './model';

export type ProgressEntry = {
  elstat_code: string;
  code: string;
  region_elstat_code: string;
  region_code: string;
  status:
    | 'pending'
    | 'sources_acquired'
    | 'extracted'
    | 'needs_review'
    | 'validated'
    | 'approved_development'
    | 'completed_development';
  documents: Source[];
  taxi_bases: number;
  associated_communities: number;
  anomalies: number;
  documentary_level: string;
  seed_status: string;
  last_processed_at: string | null;
  last_attempt_status?: string;
  last_error?: string;
  approval?: string;
};
export type Progress = { version: 1; units: ProgressEntry[] };
export function initializeProgress(): Progress {
  const path = `${HOME}/progress.json`;
  const prior: Progress = existsSync(inside(path))
    ? read<Progress>(path)
    : { version: 1, units: [] };
  const g = geography();
  return {
    version: 1,
    units: g.regional.map(
      (u) =>
        prior.units.find((p) => p.elstat_code === u.elstat_code) ?? {
          elstat_code: u.elstat_code,
          code: u.code,
          region_elstat_code: u.region_elstat_code!,
          region_code: g.regions.find(
            (r) => r.elstat_code === u.region_elstat_code,
          )!.code,
          status: 'pending',
          documents: [],
          taxi_bases: 0,
          associated_communities: 0,
          anomalies: 0,
          documentary_level: 'not_assessed',
          seed_status: 'not_started',
          last_processed_at: null,
        },
    ),
  };
}
export function updateProgress(code: string, patch: Partial<ProgressEntry>) {
  const p = initializeProgress(),
    row = p.units.find((u) => u.elstat_code === code);
  if (!row) throw new Error('Unknown progress entry');
  // Completion is historical fact; failed later attempts are recorded separately.
  const completed = row.status === 'completed_development';
  Object.assign(row, patch, { last_processed_at: new Date().toISOString() });
  if (completed) {
    row.last_attempt_status = patch.status;
    row.status = 'completed_development';
  }
  write(`${HOME}/progress.json`, p);
}
export function snapshot(m: Manifest) {
  const files = [
    manifestPath(m.regional_unit),
    m.raw,
    m.bases,
    m.associations,
    ...(m.settlement_associations ? [m.settlement_associations, 'data/elstat/settlements.json'] : []),
    ...m.sources.map((s) => s.path),
    ...m.documentary.evidence,
    ...[
      'regions',
      'regional_units',
      'municipalities',
      'municipal_units',
      'municipal_communities',
    ].map((n) => `data/elstat/${n}.json`),
  ];
  return Object.fromEntries(
    [...new Set(files)].sort().map((p) => [p, digest(p)]),
  );
}
export type Approval = {
  version: 1;
  regional_unit: string;
  approved_by: string;
  approved_at: string;
  purpose: 'local_development';
  hashes: Record<string, string>;
  limitations: Manifest['documentary'];
  origin: string;
};
export function approved(m: Manifest): boolean {
  const path = approvalPath(m.regional_unit);
  if (!existsSync(inside(path))) return false;
  const a = read<Approval>(path);
  return (
    a.version === 1 &&
    a.regional_unit === m.regional_unit &&
    a.purpose === 'local_development' &&
    !!a.approved_by?.trim() &&
    JSON.stringify(a.hashes) === JSON.stringify(snapshot(m))
  );
}
export async function evaluate(
  code: string,
  requireOutputs = true,
  auditDocumentary = true,
): Promise<{ manifest: Manifest; result: Result }> {
  const m = read<Manifest>(manifestPath(code));
  if (m.regional_unit !== code) throw new Error('Manifest identity mismatch');
  const raw = read<Raw>(m.raw),
    result = reconcile(m, raw);
  if (auditDocumentary) try {
    await verifySourceText(m, raw);
  } catch (e) {
    const issue = {
      key: 'source_text',
      severity: 'error' as const,
      message: (e as Error).message,
    };
    result.issues.push(issue);
    result.blocking.push(issue);
  }
  // Detect cross-package ownership conflicts without processing other territories.
  for (const path of inventory(`${HOME}/manifests`).filter(
    (p) => p.endsWith('.json') && p !== manifestPath(code),
  )) {
    const other = read<Manifest>(path);
    for (const b of result.bases)
      if (Object.values(other.base_registry).some((o) => o.code === b.code)) {
        const issue = {
          key: `code_owner:${b.code}`,
          severity: 'error' as const,
          message: `Code owned by ${other.regional_unit}; use one owner manifest with a multi-region scope`,
        };
        result.issues.push(issue);
        result.blocking.push(issue);
      }
    if (existsSync(inside(other.associations)))
      for (const a of read<Link[]>(other.associations)) {
        if (
          result.associations.some(
            (b) =>
              b.municipal_community_elstat_code ===
                a.municipal_community_elstat_code &&
              b.taxi_base_code !== a.taxi_base_code,
          )
        ) {
          const issue = {
            key: `cross_overlap:${a.municipal_community_elstat_code}:${a.taxi_base_code}`,
            severity: 'review' as const,
            message: `Community also assigned in ${other.regional_unit}`,
          };
          if (!result.issues.some((i) => i.key === issue.key)) {
            result.issues.push(issue);
            if (!m.accepted_anomalies.some((x) => x.key === issue.key))
              result.blocking.push(issue);
          }
        }
      }
  }
  if (requireOutputs) {
    try {
      const bases = read<Base[]>(m.bases),
        links = read<Link[]>(m.associations);
      validateTerritorialDatasets(m, bases, links);
      const canonical = (a: unknown[]) =>
        a
          .map((x) => JSON.stringify(x))
          .sort()
          .join('\n');
      if (
        canonical(bases) !== canonical(result.bases) ||
        canonical(links) !== canonical(result.associations)
      )
        throw new Error('Datasets differ from raw/reconciliation');
    } catch (e) {
      const issue = {
        key: 'outputs',
        severity: 'error' as const,
        message: (e as Error).message,
      };
      result.issues.push(issue);
      result.blocking.push(issue);
    }
  }
  return { manifest: m, result };
}
export function report(code: string, result: Result) {
  const g = geography();
  const administrative = result.bases.map((b) => {
    const codes = result.associations
      .filter((a) => a.taxi_base_code === b.code)
      .map((a) => a.municipal_community_elstat_code);
    const communities = g.communities.filter((c) =>
      codes.includes(c.elstat_code),
    );
    return {
      taxi_base_code: b.code,
      communities: codes,
      municipal_units: [
        ...new Set(communities.map((c) => c.municipal_unit_elstat_code)),
      ],
      municipalities: [
        ...new Set(communities.map((c) => c.municipality_elstat_code)),
      ],
      regional_units: [
        ...new Set(communities.map((c) => c.regional_unit_elstat_code)),
      ],
      historical_identity_verified: false,
    };
  });
  write(`${HOME}/reports/${code}-pipeline-validation.json`, {
    checked_at: new Date().toISOString(),
    regional_unit: code,
    administrative_correspondence: administrative,
    ...result,
  });
  updateProgress(code, {
    status: result.blocking.length ? 'needs_review' : 'validated',
    taxi_bases: result.bases.length,
    associated_communities: result.coverage.associated,
    anomalies: result.issues.length,
    documentary_level: `${result.documentary.historical_continuity}/${result.documentary.current_validity}`,
  });
}
export function approve(
  m: Manifest,
  by: string,
  origin = 'explicit_cli_approval',
) {
  if (!by.trim()) throw new Error('Approver required');
  const a: Approval = {
    version: 1,
    regional_unit: m.regional_unit,
    approved_by: by,
    approved_at: new Date().toISOString(),
    purpose: 'local_development',
    hashes: snapshot(m),
    limitations: m.documentary,
    origin,
  };
  write(approvalPath(m.regional_unit), a);
  updateProgress(m.regional_unit, {
    status: 'approved_development',
    approval: approvalPath(m.regional_unit),
  });
}
// Draft publication does not waive review issues or create a seed approval.
export function generateDraft(m: Manifest, result: Result) {
  if (result.blocking.some((i) => i.severity === 'error'))
    throw new Error('Structural errors: cannot generate draft datasets');
  validateTerritorialDatasets(m, result.bases, result.associations);
  if (existsSync(inside(m.bases))) {
    const previous = read<Base[]>(m.bases);
    if (
      previous.length !== result.bases.length ||
      previous.some(
        (b) =>
          !result.bases.some(
            (next) => next.code === b.code && next.name_el === b.name_el,
          ),
      )
    )
      throw new Error(
        'Draft revision must preserve existing codes and Greek names',
      );
  }
  write(m.bases, result.bases);
  write(m.associations, result.associations);
}
export function generate(m: Manifest, result: Result) {
  if (result.blocking.length)
    throw new Error('Blocking anomalies: cannot generate seed datasets');
  for (const [path, content] of [
    [m.bases, result.bases],
    [m.associations, result.associations],
  ] as const) {
    if (existsSync(inside(path))) {
      if (JSON.stringify(read(path)) !== JSON.stringify(content))
        throw new Error(
          `Existing dataset is immutable: ${path}; choose a new version/path`,
        );
    } else write(path, content);
  }
}

// Publish a reviewed data revision without changing an existing dataset file.
// Documentary review remains available through `check` and does not authorize seed.
export function publishDataRevision(m: Manifest, result: Result) {
  const errors = result.issues.filter((issue) => issue.severity === 'error');
  if (errors.length)
    throw new Error(`Structural errors: ${JSON.stringify(errors)}`);
  validateTerritorialDatasets(m, result.bases, result.associations);
  const next = { ...m };
  for (const [field, content] of [
    ['bases', result.bases],
    ['associations', result.associations],
  ] as const) {
    const original = m[field];
    let destination = original;
    if (existsSync(inside(original)) &&
        JSON.stringify(read(original)) !== JSON.stringify(content)) {
      let version = 2;
      for (;;) {
        const candidate = original.replace(/(?:-v\d+)?\.json$/, `-v${version}.json`);
        if (!existsSync(inside(candidate))) {
          destination = candidate;
          break;
        }
        if (JSON.stringify(read(candidate)) === JSON.stringify(content)) {
          destination = candidate;
          break;
        }
        version++;
      }
    }
    if (!existsSync(inside(destination))) write(destination, content);
    next[field] = destination;
  }
  next.dataset_hashes = {
    [next.bases]: digest(next.bases),
    [next.associations]: digest(next.associations),
    ...(next.settlement_associations ? { [next.settlement_associations]: digest(next.settlement_associations) } : {}),
  };
  // A new snapshot always awaits an explicit user review.
  (next as Manifest & { approval?: unknown }).approval = {
    approval_status: 'pending_user_review',
  };
  write(manifestPath(m.regional_unit), next);
  return next;
}
