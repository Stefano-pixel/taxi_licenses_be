import { read } from './files';
import { geography, reconcile } from './validation';
import { validateData } from './data-validation';
import { evaluate } from './workflow';
import type { Manifest, Raw } from './model';

describe('Attica: one owner, several regional units, no database', () => {
  const load = (owner: string) =>
    read<Manifest>(`data/taxi-bases/manifests/${owner}.json`);
  it('reproduces one unified seat over all seven units without Islands', () => {
    const m = load('45');
    const r = reconcile(m, read<Raw>(m.raw));
    expect(r.bases).toHaveLength(1);
    const expected = geography().communities.filter((c) =>
      m.scope.includes(c.regional_unit_elstat_code!),
    );
    expect(
      r.associations.map((a) => a.municipal_community_elstat_code).sort(),
    ).toEqual(expected.map((c) => c.elstat_code).sort());
    expect(new Set(r.associations.map((a) => a.taxi_base_code)).size).toBe(1);
    expect(new Set(expected.map((c) => c.regional_unit_elstat_code))).toEqual(
      new Set(['45', '46', '47', '48', '49', '50', '51']),
    );
    expect(validateData(m, r).data_status).toBe('passed');
  });
  it('rejects a linked community outside the declared multi-unit scope', () => {
    const m = structuredClone(load('45'));
    m.resolutions[0].community_codes.push('52010101');
    expect(() => reconcile(m, read<Raw>(m.raw))).toThrow(
      'Invalid documented resolution',
    );
  });
  it('keeps Hydra excluded and island seats separate from the unified seat', async () => {
    const { manifest: m, result: r } = await evaluate('52', true, false);
    expect(r.bases).toHaveLength(7);
    expect(r.associations).toHaveLength(36);
    expect(
      r.associations.every((a) =>
        a.municipal_community_elstat_code.startsWith('52'),
      ),
    ).toBe(true);
    expect(r.coverage.unassociated.map((c) => c.elstat_code)).toEqual([
      '52080000',
    ]);
    expect(r.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(validateData(m, r).data_status).toBe('passed');
  });
  it('registers no competing owner or duplicate code across the existing manifests', async () => {
    const { result } = await evaluate('45', true, false);
    expect(
      result.issues.filter(
        (i) =>
          i.key.startsWith('code_owner:') || i.key.startsWith('cross_overlap:'),
      ),
    ).toEqual([]);
  });
});
