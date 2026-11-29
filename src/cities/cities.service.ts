import { Injectable } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { DatabaseService } from '../database/database.service';
import { cities, regionalUnits, regions } from '../database/schema';
import { CityResponseDto } from './dto/city-response.dto';

export type CityLanguage = 'en' | 'el';

@Injectable()
export class CitiesService {
  constructor(private readonly databaseService: DatabaseService) {}

  async findAll(lang: CityLanguage = 'en'): Promise<CityResponseDto[]> {
    const rows = await this.databaseService.db
      .select({
        id: cities.id,
        code: cities.code,
        regionId: cities.regionId,
        regionCode: regions.code,
        regionNameEn: regions.nameEn,
        regionNameEl: regions.nameEl,
        regionalUnitCode: regionalUnits.code,
        regionalUnitNameEn: regionalUnits.nameEn,
        regionalUnitNameEl: regionalUnits.nameEl,
        nameEn: cities.nameEn,
        nameEl: cities.nameEl,
        officialCode: cities.officialCode,
      })
      .from(cities)
      .innerJoin(regions, eq(cities.regionId, regions.id))
      .leftJoin(regionalUnits, eq(cities.regionalUnitId, regionalUnits.id))
      .orderBy(
        asc(regions.nameEn),
        asc(regionalUnits.nameEn),
        asc(cities.nameEn),
      );

    return rows.map(
      (city): CityResponseDto => ({
        code: city.code,
        name: lang === 'el' ? city.nameEl : city.nameEn,
        regionCode: city.regionCode,
        regionName: lang === 'el' ? city.regionNameEl : city.regionNameEn,
        regionalUnitCode: city.regionalUnitCode,
        regionalUnitName:
          lang === 'el' ? city.regionalUnitNameEl : city.regionalUnitNameEn,
        officialCode: city.officialCode,
      }),
    );
  }
}
