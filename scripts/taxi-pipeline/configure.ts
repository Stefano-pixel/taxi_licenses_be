import { existsSync } from 'node:fs';
import { HOME, inside, read, write, manifestPath } from './files';
import { initializeProgress } from './workflow';
import type { Manifest, Raw } from './model';

// Mechanical fallback, not an official ELSTAT/English translation.
export function latinFallback(greek: string) {
  const alphabet: Record<string, string> = {
    Α: 'A',
    Β: 'V',
    Γ: 'G',
    Δ: 'D',
    Ε: 'E',
    Ζ: 'Z',
    Η: 'I',
    Θ: 'TH',
    Ι: 'I',
    Κ: 'K',
    Λ: 'L',
    Μ: 'M',
    Ν: 'N',
    Ξ: 'X',
    Ο: 'O',
    Π: 'P',
    Ρ: 'R',
    Σ: 'S',
    Τ: 'T',
    Υ: 'Y',
    Φ: 'F',
    Χ: 'CH',
    Ψ: 'PS',
    Ω: 'O',
  };
  return [
    ...greek.normalize('NFD').replace(/\p{M}/gu, '').toLocaleUpperCase('el'),
  ]
    .map((c) => alphabet[c] ?? c)
    .join('');
}
export function configure(code: string) {
  if (existsSync(inside(manifestPath(code))))
    throw new Error(
      'Manifest exists: edit it explicitly; stable codes must be preserved',
    );
  const entry = initializeProgress().units.find((u) => u.elstat_code === code);
  if (!entry || !entry.documents.length)
    throw new Error('Acquire at least one source first');
  const path = `${HOME}/work/${code}/raw.json`,
    raw = read<Raw>(path);
  if (!Array.isArray(raw.taxi_bases) || !raw.taxi_bases.length)
    throw new Error('Extract raw first');
  const m: Manifest = {
    version: 1,
    regional_unit: code,
    scope: [code],
    sources: entry.documents,
    raw: path,
    bases: `${HOME}/datasets/${entry.code}-taxi-bases.json`,
    associations: `${HOME}/datasets/${entry.code}-taxi-base-municipal-communities.json`,
    layout_review: null,
    base_registry: Object.fromEntries(
      raw.taxi_bases.map((b) => [
        String(b.sequence),
        {
          code: `taxi-base-${code}${String(b.sequence).padStart(2, '0')}`,
          name_el: b.name_el,
          name_en: latinFallback(b.name_el),
          name_latin: latinFallback(b.name_el),
        },
      ]),
    ),
    resolutions: [],
    accepted_anomalies: [],
    documentary: {
      historical_continuity: 'not_verified',
      current_validity: 'not_verified',
      as_of: null,
      limitations: [
        'Mechanical Latin fallback used for English until verified; review before approval.',
        'Names and current administrative membership are not proof of historical territorial identity or current validity.',
      ],
      missing_documents: [
        'Founding taxi-base decision and all amendments, territorial succession evidence, current-validity review.',
      ],
      evidence: [],
    },
  };
  write(manifestPath(code), m);
}
