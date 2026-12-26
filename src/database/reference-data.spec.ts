import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  digest,
  loadReferenceData,
  validateReferenceData,
} from './reference-data';

const sourceDirectory = join(__dirname, '../../data/reference-data');
let directory: string;
describe('Reference package validation', () => {
  // Synthetic approval confined to a disposable test fixture; never renew the real production approval.
  beforeAll(() => {
    directory = mkdtempSync(join(tmpdir(), 'reference-approval-fixture-'));
    for (const file of ['national.json', 'manifest.json'])
      writeFileSync(
        join(directory, file),
        readFileSync(join(sourceDirectory, file)),
      );
    const manifestBytes = readFileSync(join(directory, 'manifest.json'));
    const manifest = JSON.parse(manifestBytes.toString()) as { sha256: string };
    writeFileSync(
      join(directory, 'production-approval.json'),
      JSON.stringify({
        format: 1,
        scope: 'production',
        approved_by: 'user',
        approved_at: '2026-12-26T00:00:00Z',
        dataset_sha256: manifest.sha256,
        manifest_sha256: digest(manifestBytes),
        documentary_status: 'pending_review',
        limitations_accepted: true,
        exclusions_preserved: true,
        notes: 'Synthetic test fixture only',
      }),
    );
  });
  afterAll(() => {
    if (directory) rmSync(directory, { recursive: true });
  });
  it('loads the approved national package without PDF or audit dependencies', () => {
    const { data } = loadReferenceData(directory, 'development');
    expect(data.taxi_bases).toHaveLength(3180);
    expect(data.taxi_base_municipal_communities).toHaveLength(6019);
    expect(data.taxi_base_settlements).toHaveLength(416);
    expect(
      data.taxi_bases.find((r) => r.code === 'taxi-base-0526')?.display_name_en,
    ).toBe('Perni');
  });
  it('does not extend development approvals to production', () => {
    const temp = mkdtempSync(join(tmpdir(), 'reference-data-'));
    try {
      writeFileSync(
        join(temp, 'manifest.json'),
        readFileSync(join(directory, 'manifest.json')),
      );
      expect(() => loadReferenceData(temp, 'production')).toThrow(
        'production approval required',
      );
    } finally {
      rmSync(temp, { recursive: true });
    }
  });
  it('accepts the explicitly approved production package', () => {
    const { data, manifest } = loadReferenceData(directory, 'production');
    expect(manifest.approval_scope).toBe('local_development');
    expect(data.taxi_bases).toHaveLength(3180);
  });
  it.each([
    ['scope', 'local_development'],
    ['approved_by', 'automatic'],
    ['approved_at', 'invalid'],
    ['dataset_sha256', '0'.repeat(64)],
    ['manifest_sha256', '0'.repeat(64)],
    ['limitations_accepted', false],
    ['exclusions_preserved', false],
  ])('rejects invalid production authorization: %s', (field, value) => {
    const temp = mkdtempSync(join(tmpdir(), 'reference-data-'));
    try {
      writeFileSync(
        join(temp, 'manifest.json'),
        readFileSync(join(directory, 'manifest.json')),
      );
      const approval = JSON.parse(
        readFileSync(join(directory, 'production-approval.json'), 'utf8'),
      ) as Record<string, unknown>;
      approval[field] = value;
      writeFileSync(
        join(temp, 'production-approval.json'),
        JSON.stringify(approval),
      );
      expect(() => loadReferenceData(temp, 'production')).toThrow();
    } finally {
      rmSync(temp, { recursive: true });
    }
  });
  it('rejects changed production data even with the original approval', () => {
    const temp = mkdtempSync(join(tmpdir(), 'reference-data-'));
    try {
      for (const name of ['manifest.json', 'production-approval.json'])
        writeFileSync(join(temp, name), readFileSync(join(directory, name)));
      writeFileSync(join(temp, 'national.json'), '{}');
      expect(() => loadReferenceData(temp, 'production')).toThrow(
        'hash mismatch',
      );
    } finally {
      rmSync(temp, { recursive: true });
    }
  });
  it('rejects changed documentary metadata even when dataset bytes are unchanged', () => {
    const temp = mkdtempSync(join(tmpdir(), 'reference-data-'));
    try {
      writeFileSync(
        join(temp, 'production-approval.json'),
        readFileSync(join(directory, 'production-approval.json')),
      );
      writeFileSync(
        join(temp, 'manifest.json'),
        readFileSync(join(directory, 'manifest.json'), 'utf8') + '\n',
      );
      expect(() => loadReferenceData(temp, 'production')).toThrow(
        'Production approval manifest hash mismatch',
      );
    } finally {
      rmSync(temp, { recursive: true });
    }
  });
  it('rejects altered package bytes before any database connection', () => {
    const temp = mkdtempSync(join(tmpdir(), 'reference-data-'));
    try {
      writeFileSync(
        join(temp, 'manifest.json'),
        readFileSync(join(directory, 'manifest.json')),
      );
      writeFileSync(join(temp, 'national.json'), '{}');
      expect(() => loadReferenceData(temp, 'test')).toThrow('hash mismatch');
    } finally {
      rmSync(temp, { recursive: true });
    }
  });
  it('rejects duplicate assignments', () => {
    const { data } = loadReferenceData(directory, 'test');
    data.taxi_base_municipal_communities.push({
      ...data.taxi_base_municipal_communities[0],
    });
    expect(() => validateReferenceData(data)).toThrow('Duplicate/overlapping');
  });
  it('rejects missing parent references', () => {
    const { data } = loadReferenceData(directory, 'test');
    data.settlements[0].municipal_community_elstat_code = '00000000';
    expect(() => validateReferenceData(data)).toThrow(
      'Missing settlements parent',
    );
  });
  it('rejects overlap between a community and its settlements', () => {
    const { data } = loadReferenceData(directory, 'test');
    const c = data.taxi_base_municipal_communities[0];
    const s = data.settlements.find(
      (r) =>
        r.municipal_community_elstat_code === c.municipal_community_elstat_code,
    )!;
    data.taxi_base_settlements.push({
      taxi_base_code: c.taxi_base_code,
      settlement_elstat_code: s.elstat_code,
    });
    expect(() => validateReferenceData(data)).toThrow(
      'Community/settlement overlap',
    );
  });
});
