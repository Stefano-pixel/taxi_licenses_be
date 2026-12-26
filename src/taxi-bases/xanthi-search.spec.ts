import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { geography, type ReferenceData } from '../database/reference-data';
import {
  LocationIndex,
  type GeographyRows,
  type PlaceRow,
  placeLabel,
} from './location-index';

/** Use the shipped national catalog, with synthetic DB IDs and no DB connection. */
function nationalRows(): GeographyRows {
  const data = JSON.parse(
    readFileSync(
      join(__dirname, '../../data/reference-data/national.json'),
      'utf8',
    ),
  ) as ReferenceData;
  const tables = new Map<string, PlaceRow[]>();
  for (const [table, parent, prefix] of geography) {
    tables.set(
      table,
      data[table].map((row, i) => ({
        id: i + 1,
        elstatCode: row.elstat_code,
        nameEl: row.name_el,
        nameEn: row.name_en,
        nameLatin: row.name_latin,
        parentId: tables
          .get(parent)
          ?.find((p) => p.elstatCode === row[`${prefix}_elstat_code`])?.id,
      })),
    );
  }
  const seats = data.taxi_bases.map((row, i) => ({
    id: i + 1,
    code: row.code,
    nameEl: row.name_el,
    nameEn: row.name_en,
    nameLatin: row.name_latin,
    displayNameEl: row.display_name_el,
    displayNameEn: row.display_name_en,
    displayNameLatin: row.display_name_latin,
  }));
  return {
    regions: tables.get('regions')!,
    units: tables.get('regional_units')!,
    municipalities: tables.get('municipalities')!,
    municipalUnits: tables.get('municipal_units')!,
    communities: tables.get('municipal_communities')!,
    settlements: tables.get('settlements')!,
    seats,
    communityLinks: data.taxi_base_municipal_communities.map((row) => ({
      taxiBaseId: seats.find((s) => s.code === row.taxi_base_code)!.id,
      municipalCommunityId: tables
        .get('municipal_communities')!
        .find((c) => c.elstatCode === row.municipal_community_elstat_code)!.id,
    })),
    settlementLinks: data.taxi_base_settlements.map((row) => ({
      taxiBaseId: seats.find((s) => s.code === row.taxi_base_code)!.id,
      settlementId: tables
        .get('settlements')!
        .find((s) => s.elstatCode === row.settlement_elstat_code)!.id,
    })),
  };
}

describe('Xanthi pilot discovery', () => {
  const rows = nationalRows();
  const original = JSON.stringify(rows);
  const index = new LocationIndex(rows);
  const codes = Array.from(
    { length: 10 },
    (_, i) => 'taxi-base-06' + String(i + 1).padStart(2, '0'),
  );
  it.each(['Xanthi', 'xan', 'Ξάνθη', 'ΞΑΝΘΗ', 'ξανθη'])(
    'returns one province, no city or province seats, for %s',
    (q) => {
      const result = index.search(q, 'en');
      expect(result[0]).toMatchObject({
        id: 'regional_unit:06',
        name: 'Xanthi',
      });
      expect(
        result.filter((r) => r.id.startsWith('seat:taxi-base-06')),
      ).toHaveLength(0);
      expect(
        result.filter(
          (r) =>
            r.id.startsWith('settlement:06') ||
            r.id.startsWith('community:06') ||
            r.id.startsWith('municipality:06'),
        ),
      ).toHaveLength(0);
      expect(result.filter((r) => r.id === 'regional_unit:06')).toHaveLength(1);
      expect(
        index.resolve(result[0].id, 'en')?.seats.map((s) => s.code),
      ).toEqual(codes);
      const ikaria = result.find((r) => r.id === 'seat:taxi-base-54002')!;
      expect(ikaria.name).toBe('Evdilos');
      expect(ikaria.suggestionLabel).toContain(
        'Xanthi — belongs to taxi seat Evdilos',
      );
      expect(ikaria.context).toBe(
        'Regional unit: Ikaria · Region: North Aegean',
      );
      expect(ikaria.otherPlaces?.length).toBeGreaterThan(0);
      expect(ikaria.otherPlaces).not.toContain('Xanthi');
    },
  );
  it.each([
    ['Eastern Macedonia and Thrace', 'region:11'],
    ['North Aegean', 'region:61'],
  ])('returns the region without expanding seats for %s', (q, id) => {
    const result = index.search(q, 'en');
    expect(result.map((r) => r.id)).toEqual([id]);
    expect(index.resolve(id, 'en')?.seats.length).toBeGreaterThan(10);
  });
  it('resolves Magiko to unit 4 and lists its other associated places', () => {
    const row = index
      .search('Magiko', 'en')
      .find((r) => r.id === 'seat:taxi-base-0604')!;
    expect(row.name).toBe('Xanthi · Taxi unit 4');
    expect(row.suggestionLabel).toBe(
      'Magiko — belongs to taxi seat Xanthi · Taxi unit 4',
    );
    expect(row.otherPlaces).toContain('Genissea');
    expect(row.otherPlaces).not.toContain('Magiko');
    expect(new Set(row.otherPlaces).size).toBe(row.otherPlaces?.length);
    expect(index.territories('taxi-base-0604', 'en')?.communities).toHaveLength(
      8,
    );
    expect(index.resolve(row.id, 'en')?.seats.map((s) => s.code)).toEqual([
      'taxi-base-0604',
    ]);
  });
  it('keeps license creation restricted to real seat choices', () => {
    const result = index.search('Xanthi', 'en', 'seat');
    expect(result.slice(0, 10).map((r) => r.id)).toEqual(
      codes.map((c) => 'seat:' + c),
    );
    expect(result.every((r) => r.kind === 'seat')).toBe(true);
  });
  it('uses database display names in all languages and preserves unrelated data', () => {
    expect(index.resolve('seat:taxi-base-0604', 'el')?.name).toBe(
      'Ξάνθη · 4η μονάδα Ε.Δ.Χ.',
    );
    expect(index.resolve('seat:taxi-base-0604', 'latin')?.name).toBe(
      'Xanthi · Monada E.D.CH. 4',
    );
    expect(
      index.search('Perni', 'en').some((r) => r.id === 'seat:taxi-base-0526'),
    ).toBe(true);
    const athens = index.search('Athens', 'en');
    expect(new Set(athens.map((r) => r.id)).size).toBe(athens.length);
    expect(JSON.stringify(rows)).toBe(original);
    const altered = structuredClone(rows);
    altered.seats.find((s) => s.code === 'taxi-base-0604')!.displayNameEn =
      'DB label';
    expect(
      new LocationIndex(altered).resolve('seat:taxi-base-0604', 'en')?.name,
    ).toBe('DB label');
  });
});

describe('National area and locality discovery', () => {
  const rows = nationalRows();
  const index = new LocationIndex(rows);
  it.each(['el', 'en', 'latin'] as const)(
    'aggregates all 13 regions and 74 provinces in %s',
    (lang) => {
      const field =
        lang === 'el' ? 'nameEl' : lang === 'en' ? 'nameEn' : 'nameLatin';
      for (const [kind, places] of [
        ['region', rows.regions],
        ['regional_unit', rows.units],
      ] as const) {
        for (const place of places) {
          const id = kind + ':' + place.elstatCode;
          const resolved = index.resolve(id, lang)!;
          const results = index.search(placeLabel(place[field]), lang);
          // A same-named parent region may subsume a province, but never expand to seats.
          const area = results.find(
            (r) =>
              r.id === id ||
              (kind === 'regional_unit' &&
                r.id === resolved.parents.find((p) => p.kind === 'region')?.id),
          );
          expect({ id, found: !!area }).toEqual({ id, found: true });
          const codes = new Set(
            index.resolve(area!.id, lang)!.seats.map((s) => s.code),
          );
          expect(
            results.filter(
              (r) => r.kind === 'seat' && codes.has(r.id.slice(5)),
            ),
          ).toEqual([]);
          expect(codes.size).toBe(index.resolve(area!.id, lang)!.seats.length);
        }
      }
    },
    60000,
  );
  it.each(['Kyparissi', 'Κυπαρίσσι', 'ΚΥΠΑΡΙΣΣΙ', 'κυπαρισσι'])(
    'retains the Ikaria homonym beyond seven suggestions for %s',
    (q) => {
      for (const purpose of ['search', 'seat'] as const) {
        const results = index.search(q, 'en', purpose);
        expect(results.length).toBeGreaterThan(7);
        const evdilos = results.find((r) => r.id === 'seat:taxi-base-54002')!;
        expect(evdilos).toBeDefined();
        expect(evdilos.suggestionLabel).toBe(
          'Kyparissi — belongs to taxi seat Evdilos',
        );
        expect(
          evdilos.matchedPlaces.some((p) => p.id === 'settlement:5401020106'),
        ).toBe(true);
        expect(evdilos.context).toBe(
          'Regional unit: Ikaria · Region: North Aegean',
        );
        if (purpose === 'search') {
          expect(evdilos.otherPlaces).not.toContain('Kyparissi');
          expect(evdilos.otherPlaces).toContain('Kyparissi Arethoussis');
        }
        expect(
          index.resolve(evdilos.id, 'en')?.seats.map((s) => s.code),
        ).toEqual(['taxi-base-54002']);
        expect(new Set(results.map((r) => r.id)).size).toBe(results.length);
      }
    },
  );
  it('uses the same locality-to-seat explanation outside the pilot', () => {
    const result = index
      .search('Perni', 'en')
      .find((r) => r.id === 'seat:taxi-base-0526')!;
    expect(result.suggestionLabel).toContain('belongs to taxi seat Perni');
    expect(result.context).toBe(
      'Regional unit: Kavala · Region: Eastern Macedonia and Thrace',
    );
    expect(result.otherPlaces).not.toContain('Perni');
    expect(
      index.search('Kavala', 'en').some((r) => r.id === 'regional_unit:05'),
    ).toBe(true);
    expect(
      index.search('Kavala', 'en', 'seat').every((r) => r.kind === 'seat'),
    ).toBe(true);
  });
});
