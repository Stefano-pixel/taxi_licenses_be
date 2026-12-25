import { drizzle } from 'drizzle-orm/node-postgres';
import { validate } from 'class-validator';
import * as schema from '../database/schema';
import { DatabaseService } from '../database/database.service';
import { TaxiBasesService } from './taxi-bases.service';
import {
  GetTaxiBasesQueryDto,
  TaxiBasesController,
} from './taxi-bases.controller';

describe('Taxi bases geographic lookup without a database connection', () => {
  const db = drizzle.mock({ schema });
  const service = new TaxiBasesService({ db } as DatabaseService);
  it.each(['el', 'en', 'latin'] as const)(
    'reads the %s display column with a blank/null fallback to the original',
    (lang) => {
      const { sql, params } = service.findAll(lang).toSQL();
      expect(sql).toContain(
        `coalesce(nullif(btrim("taxi_bases"."display_name_${lang}"), ''), "taxi_bases"."name_${lang}")`,
      );
      expect(params).toEqual([]);
    },
  );
  it('accepts Latin without changing existing language defaults', async () => {
    const dto = Object.assign(new GetTaxiBasesQueryDto(), { lang: 'latin' });
    expect(await validate(dto)).toEqual([]);
    dto.lang = 'unknown' as 'latin';
    expect((await validate(dto)).length).toBeGreaterThan(0);
  });
  it('preserves the unfiltered multilingual lookup', () => {
    const query = service.findAll('el').toSQL();
    expect(query.sql).toContain('"name_el"');
    expect(query.sql).not.toContain('exists');
    expect(query.params).toEqual([]);
  });
  it('filters by linked hierarchy through both communities and settlements', () => {
    const query = service
      .findAll('en', {
        region_elstat_code: '51',
        regional_unit_elstat_code: '49',
        municipal_community_elstat_code: '49010101',
      })
      .toSQL();
    expect(query.params).toEqual(['51', '49', '49010101']);
    expect(query.sql).toContain('exists');
    expect(query.sql).toContain('"taxi_base_settlements"');
    expect(query.sql).toContain('"taxi_base_municipal_communities"');
    expect(query.sql).not.toMatch(/like|taxi-base-/i);
  });
  it('validates ELSTAT code lengths and rejects arrays and injection strings', async () => {
    for (const bad of ['5', '51 OR 1=1', ['51']]) {
      const dto = Object.assign(new GetTaxiBasesQueryDto(), {
        region_elstat_code: bad,
      });
      expect((await validate(dto)).length).toBeGreaterThan(0);
    }
    const valid = Object.assign(new GetTaxiBasesQueryDto(), {
      region_elstat_code: '51',
      regional_unit_elstat_code: '52',
      municipal_community_elstat_code: '52080000',
    });
    expect(await validate(valid)).toEqual([]);
  });
  it('forwards geography from the controller while defaulting to English', () => {
    const findAll = jest.fn().mockReturnValue([]);
    const controller = new TaxiBasesController({
      findAll,
    } as unknown as TaxiBasesService);
    controller.findAll({ regional_unit_elstat_code: '46' });
    expect(findAll).toHaveBeenCalledWith('en', {
      region_elstat_code: undefined,
      regional_unit_elstat_code: '46',
      municipal_community_elstat_code: undefined,
    });
  });
});
