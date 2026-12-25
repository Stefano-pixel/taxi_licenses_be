import { read } from './files';
import { reconcile, validateTerritorialDatasets } from './validation';
import type { Manifest, Raw } from './model';

describe('settlement-only publication guard', () => {
  it.each(['61', '66'])('reconciles unit %s without inventing whole-community links', (unit) => {
    const m = read<Manifest>(`data/taxi-bases/manifests/${unit}.json`);
    const result = reconcile(m, read<Raw>(m.raw));
    expect(result.bases.length).toBeGreaterThan(0);
    expect(result.associations).toEqual([]);
    expect(result.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(() => validateTerritorialDatasets(m, result.bases, [])).not.toThrow();
  });
  it('still rejects missing territory when a settlement file is declared', () => {
    const m = read<Manifest>('data/taxi-bases/manifests/61.json');
    const bases = Object.values(m.base_registry);
    expect(() => validateTerritorialDatasets(m, [...bases, {
      code: 'taxi-base-61999', name_el: 'Unassigned', name_en: 'Unassigned', name_latin: 'Unassigned',
    }], [])).toThrow('Unassociated taxi base');
  });
  it('still rejects an invented whole-community assignment over an assigned settlement', () => {
    const m = read<Manifest>('data/taxi-bases/manifests/61.json');
    expect(() => validateTerritorialDatasets(m, Object.values(m.base_registry), [{
      taxi_base_code: m.base_registry['1'].code, municipal_community_elstat_code: '61010000',
    }])).toThrow('overlap');
  });
  it('does not allow empty community links without settlement support', () => {
    const m = read<Manifest>('data/taxi-bases/manifests/61.json');
    expect(() => validateTerritorialDatasets({ ...m, settlement_associations: undefined }, Object.values(m.base_registry), [])).toThrow('Empty datasets');
  });
});
