import { existsSync } from 'node:fs';
import {
  HOME,
  read,
  write,
  digest,
  inside,
  inventory,
  manifestPath,
} from './files';
import {
  initializeProgress,
  updateProgress,
  evaluate,
  approve,
} from './workflow';
import type { Manifest, Base, Source } from './model';

export async function initialize() {
  write(`${HOME}/progress.json`, initializeProgress());
  if (existsSync(inside(manifestPath('06')))) return;
  const rawPath = `${HOME}/datasets/xanthi-taxi-bases-raw.json`;
  const raw = read<{
    source: { path: string; date: string; ada: string };
    taxi_bases: { sequence: number }[];
  }>(rawPath);
  const basesPath = `${HOME}/datasets/xanthi-taxi-bases.json`;
  const bases = read<Base[]>(basesPath);
  const source: Source = {
    id: 'xanthi-invitation-2025',
    path: raw.source.path,
    sha256: digest(raw.source.path),
    url: null,
    date: raw.source.date,
    ada: raw.source.ada,
    fek: null,
    role: '2025 invitation containing territorial composition',
  };
  const m: Manifest = {
    version: 1,
    regional_unit: '06',
    scope: ['06'],
    sources: [source],
    raw: rawPath,
    bases: basesPath,
    associations: `${HOME}/datasets/xanthi-taxi-base-municipal-communities.json`,
    layout_review: {
      reviewed_by: 'Existing visual review and user-approved Xanthi extraction',
      notes:
        'Two columns; headers 3 and 4 on page 2 continue on page 3. Metadata inspected visually.',
      source_hashes: { [source.id]: source.sha256 },
    },
    documentary: {
      historical_continuity: 'partial',
      current_validity: 'not_verified',
      as_of: null,
      limitations: [
        'Nominal and present administrative correspondence confirmed; historical boundary continuity not conclusively established.',
        'No exhaustive verification of later taxi-base amendments or current validity.',
      ],
      missing_documents: [
        'Full decision 213/2012 (FEK B 2376) and amendment 378/30.10.2012 (FEK B 3193).',
        'Primary territorial succession/boundary evidence and complete subsequent amendments or current official attestation.',
      ],
      evidence: [
        `${HOME}/reports/xanthi-historical-verification.json`,
        `${HOME}/reports/xanthi-reconciliation.json`,
        `${HOME}/datasets/xanthi-taxi-bases-mapping.json`,
      ],
    },
    base_registry: Object.fromEntries(
      raw.taxi_bases.map((b) => [
        String(b.sequence),
        bases.find(
          (x) =>
            x.code === `taxi-base-06${String(b.sequence).padStart(2, '0')}`,
        )!,
      ]),
    ),
    resolutions: [],
    accepted_anomalies: [
      {
        key: 'historical_continuity',
        reason:
          'User explicitly approved local-development use retaining historical limitations.',
      },
      {
        key: 'current_validity',
        reason:
          'User explicitly approved local-development use retaining regulatory limitations.',
      },
    ],
  };
  write(manifestPath('06'), m);
  const { result } = await evaluate('06');
  if (result.blocking.length) throw new Error(JSON.stringify(result.blocking));
  approve(
    m,
    'User approval recorded in task conversation',
    'existing_Xanthi_approval_not_new_automated_approval',
  );
  updateProgress('06', {
    status: 'completed_development',
    documents: [source],
    taxi_bases: 10,
    associated_communities: 37,
    anomalies: result.issues.length,
    documentary_level: 'partial/not_verified',
    seed_status: 'completed_user_reported_not_reexecuted',
  });
}
export function auditInventory() {
  const roots = [
    'data/elstat',
    'data/taxi-bases',
    'scripts',
    '.tmp/taxi-seats',
    '.tmp/greek-ota',
  ];
  const files = roots
    .flatMap((root) => inventory(root))
    .filter(
      (p) =>
        !p.endsWith('.pipeline.lock') && !p.endsWith('pipeline-inventory.json'),
    );
  return {
    scanned_at: new Date().toISOString(),
    roots,
    files: files.map((path) => ({ path, sha256: digest(path) })),
    analysis: [
      'ELSTAT 2026 supplies a complete current hierarchy; historical XLS and third-party CSV lineage are supporting evidence, not proof of legal validity.',
      'Historical SMD02 change codes vary by edition. No automatic boundary inference from unchanged names/codes.',
      'Existing seed pattern reused: dotenv/databaseConfig, Drizzle transaction, conditional base upsert, composite-key do-nothing for links.',
      'Local host port 5432 is not the Docker project. The explicit local development target uses 127.0.0.1:5433.',
      'Other-region PDFs are inventoried only, not extracted or reconciled in this task.',
    ],
    review_depth:
      'File inventory and hashes; schema, seed logic, manifests, current hierarchy, existing reports and historical documentation inspected. Not a full semantic audit of every archived XLS.',
  };
}
