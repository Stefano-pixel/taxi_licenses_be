import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadReferenceData, validateReferenceData } from './reference-data';

const directory = join(__dirname, '../../data/reference-data');
describe('Reference package validation', () => {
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
    expect(() => loadReferenceData(directory, 'production')).toThrow(
      'production approval required',
    );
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
