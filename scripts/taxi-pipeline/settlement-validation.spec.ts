import { validateSettlementLinks } from './settlement-validation';

const bases = ['taxi-base-1901', 'taxi-base-1902'].map((code) => ({
  code, name_el: code, name_en: code, name_latin: code,
}));
const settlements = [
  { elstat_code: '1904010101', municipal_community_elstat_code: '19040101' },
  { elstat_code: '1904010102', municipal_community_elstat_code: '19040101' },
];

describe('settlement-level taxi territory', () => {
  it('allows one community to be split across distinct settlements', () => {
    expect(validateSettlementLinks(bases, [], [
      { taxi_base_code: bases[0].code, settlement_elstat_code: settlements[0].elstat_code },
      { taxi_base_code: bases[1].code, settlement_elstat_code: settlements[1].elstat_code },
    ], settlements, '19')).toEqual([]);
  });
  it('rejects duplicate or incompatible ownership of the same settlement', () => {
    expect(validateSettlementLinks(bases, [], [
      { taxi_base_code: bases[0].code, settlement_elstat_code: settlements[0].elstat_code },
      { taxi_base_code: bases[1].code, settlement_elstat_code: settlements[0].elstat_code },
    ], settlements, '19').some((e) => e.includes('conflicting'))).toBe(true);
  });
  it('rejects overlap with a whole-community link', () => {
    expect(validateSettlementLinks(bases, [
      { taxi_base_code: bases[0].code, municipal_community_elstat_code: '19040101' },
    ], [
      { taxi_base_code: bases[1].code, settlement_elstat_code: settlements[0].elstat_code },
    ], settlements, '19').some((e) => e.includes('overlap'))).toBe(true);
  });
  it('rejects unknown and out-of-scope settlements', () => {
    const errors = validateSettlementLinks(bases, [], [
      { taxi_base_code: bases[0].code, settlement_elstat_code: '9999999999' },
      { taxi_base_code: bases[0].code, settlement_elstat_code: settlements[0].elstat_code },
    ], settlements, '18');
    expect(errors.some((e) => e.includes('Unknown settlement'))).toBe(true);
    expect(errors.some((e) => e.includes('outside regional unit'))).toBe(true);
  });
});
