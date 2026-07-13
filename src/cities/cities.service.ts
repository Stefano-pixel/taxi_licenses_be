import { Injectable } from '@nestjs/common';
import { asc } from 'drizzle-orm';
import { DatabaseService } from '../database/database.service';
import { cities } from '../database/schema';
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
        nameEn: cities.nameEn,
        nameEl: cities.nameEl,
      })
      .from(cities)
      .orderBy(asc(cities.nameEn));

    return rows.map(
      (city): CityResponseDto => ({
        code: city.code,
        name: lang === 'el' ? city.nameEl : city.nameEn,
      }),
    );
  }
}
