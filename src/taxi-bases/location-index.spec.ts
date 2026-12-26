import {
  LocationIndex,
  normalizeLocation,
  type GeographyRows,
  type PlaceRow,
} from './location-index';
const place = (
  id: number,
  elstatCode: string,
  nameEl: string,
  nameEn: string,
  parentId?: number,
): PlaceRow => ({
  id,
  elstatCode,
  nameEl,
  nameEn,
  nameLatin: nameEn,
  parentId,
});
function fixture(): GeographyRows {
  return {
    regions: [place(1, '11', 'Περιφέρεια', 'Region')],
    units: [
      place(2, '05', 'Καβάλα', 'Kavala', 1),
      place(3, '06', 'Άλλη', 'Other', 1),
    ],
    municipalities: [
      place(4, '0502', 'Νέστος', 'Nestos', 2),
      place(5, '0601', 'Άλλος', 'Other', 3),
    ],
    municipalUnits: [
      place(6, '050201', 'Ενότητα', 'Unit', 4),
      place(7, '060101', 'Ενότητα', 'Unit', 5),
    ],
    communities: [
      place(8, '05020110', 'Πέρνης', 'Perni', 6),
      place(9, '05020111', 'Διαιρεμένη', 'Split', 6),
      place(10, '06010101', 'Πέρνης', 'Perni', 7),
    ],
    settlements: [
      place(11, '0502011001', 'Πέρνη', 'Perni', 8),
      place(12, '0502011101', 'Άλφα', 'Alpha', 9),
      place(13, '0502011102', 'Βήτα', 'Beta', 9),
      place(14, '0502011103', 'Άγνωστο', 'Unknown', 9),
      place(15, '0601010101', 'Πέρνη', 'Perni', 10),
    ],
    seats: [1, 2].map((id) => ({
      id,
      code: `seat-${id}`,
      nameEl: `Έδρα ${id}`,
      nameEn: `Seat ${id}`,
      nameLatin: `Seat ${id}`,
      displayNameEl: id === 1 ? 'Πέρνη' : null,
      displayNameEn: id === 1 ? 'Perni' : null,
      displayNameLatin: null,
    })),
    communityLinks: [
      { taxiBaseId: 1, municipalCommunityId: 8 },
      { taxiBaseId: 1, municipalCommunityId: 10 },
    ],
    settlementLinks: [
      { taxiBaseId: 1, settlementId: 12 },
      { taxiBaseId: 2, settlementId: 13 },
    ],
  };
}
describe('Location discovery and documented territory resolution', () => {
  const index = new LocationIndex(fixture());
  it('finds Perni with Greek, unaccented uppercase and Latin input', () => {
    for (const q of ['Πέρνη', 'ΠΕΡΝΗ', 'perni', 'Per'])
      expect(index.search(q, 'el').some((r) => r.id === 'seat:seat-1')).toBe(
        true,
      );
    expect(normalizeLocation(' ΝΕΣΤΟΣ— ')).toBe(normalizeLocation('Νέστος'));
    expect(index.search('%_', 'el')).toEqual([]);
  });
  it('returns the associated seat even when its name differs from the village', () => {
    expect(index.search('Alpha', 'en')).toMatchObject([
      {
        id: 'seat:seat-1',
        kind: 'seat',
        name: 'Perni',
        matchedPlaces: [{ id: 'settlement:0502011101', name: 'Alpha' }],
      },
    ]);
    expect(index.search('Beta', 'en').map((r) => r.id)).toEqual([
      'seat:seat-2',
    ]);
  });
  it('deduplicates seats while retaining matching places and their context', () => {
    const results = index.search('Perni', 'en');
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ id: 'seat:seat-1', kind: 'seat' });
    const villages = results[0].matchedPlaces.filter(
      (p) => p.kind === 'settlement',
    );
    expect(villages).toHaveLength(2);
    expect(new Set(villages.map((p) => p.context)).size).toBe(2);
  });
  it('keeps seats for geographic homonyms separate', () => {
    const rows = fixture();
    rows.communityLinks[1].taxiBaseId = 2;
    const results = new LocationIndex(rows).search('Perni', 'en');
    expect(results.map((r) => r.id)).toEqual(['seat:seat-1', 'seat:seat-2']);
    expect(results[1].context).toContain('Other');
  });
  it('offers documented seats of split communities and flags missing coverage', () => {
    const results = index.search('Split', 'en');
    expect(results.map((r) => r.id)).toEqual(
      expect.arrayContaining([
        'seat:seat-1',
        'seat:seat-2',
        'community:05020111',
      ]),
    );
    for (const row of results.filter((r) => r.kind === 'seat'))
      expect(row.matchedPlaces[0].split).toBe(true);
    expect(index.search('Unknown', 'en')).toMatchObject([
      { id: 'settlement:0502011103', kind: 'settlement', matchedPlaces: [] },
    ]);
  });
  it('returns all exact and prefix matches for public search and seat selection', () => {
    const rows = fixture();
    rows.seats = Array.from({ length: 60 }, (_, i) => ({
      ...rows.seats[0],
      id: i + 1,
      code: 'homonym-' + i,
      nameEl: 'Seat ' + i,
      nameEn: 'Seat ' + i,
      nameLatin: 'Seat ' + i,
      displayNameEl: null,
      displayNameEn: null,
      displayNameLatin: null,
    }));
    rows.communityLinks = [];
    rows.settlements = rows.seats.map((s) =>
      place(s.id, 'village-' + s.id, 'Sameville', 'Sameville', 8),
    );
    rows.settlementLinks = rows.seats.map((s) => ({
      taxiBaseId: s.id,
      settlementId: s.id,
    }));
    const discovery = new LocationIndex(rows);
    for (const purpose of ['search', 'seat'] as const) {
      expect(discovery.search('Sameville', 'en', purpose)).toHaveLength(60);
      expect(discovery.search('Same', 'en', purpose)).toHaveLength(60);
    }
    expect(discovery.search('Kavala', 'en', 'seat')).toHaveLength(60);
  });
  it('resolves entire communities and exact split settlements without inference', () => {
    expect(
      index.resolve('settlement:0502011001', 'en')?.seats.map((s) => s.code),
    ).toEqual(['seat-1']);
    expect(
      index.resolve('settlement:0502011102', 'en')?.seats.map((s) => s.code),
    ).toEqual(['seat-2']);
    expect(index.resolve('settlement:0502011103', 'en')).toMatchObject({
      status: 'unresolved',
      seats: [],
    });
    expect(index.resolve('community:05020111', 'en')).toMatchObject({
      split: true,
      status: 'partial',
      coverage: { total: 3, assigned: 2, unassigned: 1 },
    });
  });
  it('deduplicates a seat spanning multiple regional units', () => {
    expect(index.resolve('region:11', 'en')?.seats).toHaveLength(2);
    expect(
      index.resolve('regional_unit:06', 'en')?.seats.map((s) => s.code),
    ).toEqual(['seat-1']);
  });
  it('marks full and partial communities and never includes unresolved settlements', () => {
    const groups = index.territories('seat-1', 'en')!.communities;
    expect(
      groups.find((g) => g.community.id === 'community:05020111'),
    ).toMatchObject({
      wholeCommunity: false,
      settlements: [{ id: 'settlement:0502011101' }],
    });
    expect(
      groups.find((g) => g.community.id === 'community:05020110')
        ?.wholeCommunity,
    ).toBe(true);
    expect(index.resolve('settlement:0000000000', 'en')).toBeNull();
  });
  it('supports stopping at every level of area browsing', () => {
    expect(index.areas(undefined, 'en')).toHaveLength(1);
    expect(index.areas('region:11', 'en')).toHaveLength(2);
    expect(index.areas('regional_unit:05', 'en').map((r) => r.id)).toEqual([
      'municipality:0502',
    ]);
  });
});
