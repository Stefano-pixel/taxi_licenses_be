import { read } from './files';
import {
  normalize,
  reconcile,
  validateDatasets,
  geography,
} from './validation';
import { guardDevelopment } from './database';
import { initializeProgress, approved, generateDraft } from './workflow';
import { assertOfficial } from './sources';
import { validateData } from './data-validation';
import type { Manifest, Raw } from './model';

const manifest = () => read<Manifest>('data/taxi-bases/manifests/06.json');
const raw = () =>
  read<Raw>('data/taxi-bases/datasets/xanthi-taxi-bases-raw.json');
describe('Taxi pipeline: no database access', () => {
  it('resolves Drama explicitly without waiving documentary approval gates', () => {
    const m = read<Manifest>('data/taxi-bases/manifests/02.json');
    const r = reconcile(m, read<Raw>(m.raw));
    expect(r.bases).toHaveLength(65);
    expect(r.associations).toHaveLength(71);
    expect(r.matches.filter((x) => !x.selected.length)).toHaveLength(0);
    expect(r.blocking.map((x) => x.key)).toEqual([]);
    expect(approved(m)).toBe(true);
    expect(read(m.bases)).toEqual(r.bases);
    expect(read(m.associations)).toEqual(r.associations);
  });
  it('refuses draft publication with any structural error', () => {
    const m = manifest(),
      r = reconcile(m, raw());
    r.blocking.push({
      key: 'match:1/1',
      severity: 'error',
      message: 'Unresolved',
    });
    expect(() => generateDraft(m, r)).toThrow('Structural errors');
  });
  it('keeps all 74 units and Xanthi development completion with limitations', () => {
    const p = initializeProgress();
    expect(p.units).toHaveLength(74);
    expect(new Set(p.units.map((u) => u.elstat_code)).size).toBe(74);
    expect(p.units.find((u) => u.elstat_code === '06')?.status).toBe(
      'completed_development',
    );
    expect(manifest().documentary.current_validity).toBe('not_verified');
    expect(approved(manifest())).toBe(true);
  });
  it('reproduces all approved Xanthi datasets exactly', () => {
    const m = manifest(),
      r = reconcile(m, raw());
    expect(r.blocking).toEqual([]);
    expect(r.bases).toEqual(read(m.bases));
    expect(r.associations).toEqual(read(m.associations));
    expect(
      r.matches.every(
        (x) => x.status === 'exact_match' && !x.historical_identity_verified,
      ),
    ).toBe(true);
    expect(
      r.bases.map(
        (b) => r.associations.filter((a) => a.taxi_base_code === b.code).length,
      ),
    ).toEqual([3, 7, 4, 8, 1, 3, 1, 1, 1, 8]);
    expect(r.coverage).toMatchObject({
      total: 37,
      associated: 37,
      unassociated: [],
    });
  });
  it('normalizes only comparison values, preserving Greek originals', () => {
    const s = 'Δημοτική Κοινότητα Ξάνθης';
    expect(normalize(s)).toBe(normalize('ΞΑΝΘΗΣ'));
    expect(s).toBe('Δημοτική Κοινότητα Ξάνθης');
  });
  it('rejects duplicate pairs, invalid fields, unknown ELSTAT and schema overflows', () => {
    const r = reconcile(manifest(), raw());
    expect(() =>
      validateDatasets(r.bases, [...r.associations, r.associations[0]]),
    ).toThrow('Duplicate');
    expect(() =>
      validateDatasets(r.bases, [
        { ...r.associations[0], municipal_community_elstat_code: '99999999' },
      ]),
    ).toThrow('reference');
    expect(() =>
      validateDatasets(
        [{ ...r.bases[0], name_el: 'a'.repeat(256) }],
        [r.associations[0]],
      ),
    ).toThrow();
    expect(() =>
      validateDatasets(
        [{ ...r.bases[0], code: 'a'.repeat(101) }],
        [r.associations[0]],
      ),
    ).toThrow();
  });
  it('does not impose one community per base globally', () => {
    const r = reconcile(manifest(), raw());
    const shared = { ...r.associations[0], taxi_base_code: r.bases[1].code };
    expect(() =>
      validateDatasets(r.bases, [...r.associations, shared]),
    ).not.toThrow();
  });
  it('does not silently choose an unmatched historical name', () => {
    const data = raw();
    data.taxi_bases[0].districts[0].name_el = 'UNKNOWN';
    const r = reconcile(manifest(), data);
    expect(r.matches[0].selected).toEqual([]);
    expect(r.blocking.some((i) => i.key === 'match:1/1')).toBe(true);
  });
  it('requires source-bound layout review and accepted documentary limitations', () => {
    const m = manifest();
    m.layout_review = null;
    m.accepted_anomalies = [];
    const r = reconcile(m, raw());
    expect(r.blocking.map((i) => i.key)).toEqual(
      expect.arrayContaining([
        'layout',
        'historical_continuity',
        'current_validity',
      ]),
    );
  });
  it('supports cross-regional scope and reports homonyms rather than picking one', () => {
    const m = manifest();
    m.scope = geography().regional.map((r) => r.elstat_code);
    const r = reconcile(m, raw());
    expect(r.matches.some((x) => x.status === 'ambiguous')).toBe(true);
    expect(r.blocking.length).toBeGreaterThan(0);
  });
  it('supports documented one-to-many historical resolutions', () => {
    const m = manifest(),
      data = raw();
    data.taxi_bases[0].districts[0].name_el = 'HISTORICAL AREA';
    m.resolutions = [
      {
        taxi_base_sequence: 1,
        district_sequence: 1,
        community_codes: ['06010101', '06010102'],
        evidence: 'Test documentary correspondence',
        reviewed_by: 'test',
      },
    ];
    const r = reconcile(m, data);
    expect(r.matches[0].selected).toEqual(['06010101', '06010102']);
    expect(r.issues.some((i) => i.key === 'duplicate_resolutions')).toBe(true);
  });
  it('does not allow approval acceptance to hide hard errors', () => {
    const m = manifest(),
      data = raw();
    data.taxi_bases[0].districts[0].name_el = 'UNKNOWN';
    m.accepted_anomalies.push({
      key: 'match:1/1',
      reason: 'Must not bypass unresolved match',
    });
    expect(reconcile(m, data).blocking.some((i) => i.key === 'match:1/1')).toBe(
      true,
    );
  });
  it('blocks production, remote hosts, default wrong port and database mismatch', () => {
    const target = { host: '127.0.0.1', port: 5433, database: 'taxi_licenses' };
    const env = {
      NODE_ENV: 'development',
      DB_HOST: target.host,
      DB_PORT: '5433',
      DB_NAME: target.database,
    };
    expect(guardDevelopment(env, target).port).toBe(5433);
    for (const patch of [
      { NODE_ENV: 'production' },
      { NODE_ENV: '' },
      { DB_PORT: '5432' },
      { DB_NAME: 'other' },
      { DB_HOST: 'remote.example' },
    ]) {
      expect(() => guardDevelopment({ ...env, ...patch }, target)).toThrow();
    }
    expect(() =>
      guardDevelopment(env, { ...target, host: 'remote.example' }),
    ).toThrow();
  });
  it('rejects unofficial download targets and deceptive host suffixes', () => {
    expect(() =>
      assertOfficial('https://diavgeia.gov.gr/document/test', [
        'diavgeia.gov.gr',
      ]),
    ).not.toThrow();
    for (const url of [
      'http://diavgeia.gov.gr',
      'https://diavgeia.gov.gr.evil.example',
      'https://127.0.0.1',
      'https://user:pass@diavgeia.gov.gr',
    ])
      expect(() => assertOfficial(url, ['diavgeia.gov.gr'])).toThrow();
  });
  it('validates reviewed 01, 04 and 05 data independently of documentary limits', () => {
    for (const code of ['01', '04', '05']) {
      const m = read<Manifest>(`data/taxi-bases/manifests/${code}.json`);
      const result = reconcile(m, read<Raw>(m.raw));
      const report = validateData(m, result);
      expect(report.data_status).toBe('passed');
      expect(report.documentary_status).toBe('pending_review');
      expect(report.unresolved_used).toEqual([]);
      expect(report.database_access).toBe(false);
    }
  });
  it('detects changed dataset hashes without weakening source text audit', () => {
    const m = read<Manifest>('data/taxi-bases/manifests/01.json');
    m.dataset_hashes = { ...m.dataset_hashes, [m.associations]: '0'.repeat(64) };
    const report = validateData(m, reconcile(m, read<Raw>(m.raw)));
    expect(report.data_status).toBe('failed');
    expect(report.errors.some((issue) => issue.key === 'dataset_hash')).toBe(true);
  });
});
