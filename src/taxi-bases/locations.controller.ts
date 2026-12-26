import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { LocationsService } from './locations.service';
import type { Language } from './location-index';

export const locationPattern =
  /^(?:(?:region|regional_unit):\d{2}|municipality:\d{4}|community:\d{8}|settlement:\d{10}|seat:[A-Za-z0-9_-]{1,100})$/;
export class LanguageQuery {
  @IsOptional() @IsIn(['el', 'en', 'latin']) lang: Language = 'en';
}
class SearchQuery extends LanguageQuery {
  @IsString() @MaxLength(100) q: string;
  @IsOptional() @IsIn(['search', 'seat']) purpose: 'search' | 'seat' = 'search';
}
class AreasQuery extends LanguageQuery {
  @IsOptional() @Matches(/^(region|regional_unit):\d{2}$/) parent?: string;
}
class LocationParam {
  @Matches(locationPattern) id: string;
}
class SeatParam {
  @Matches(/^[A-Za-z0-9_-]{1,100}$/) code: string;
}
@Controller('locations')
export class LocationsController {
  constructor(private readonly locations: LocationsService) {}
  @Get('search') search(@Query() q: SearchQuery) {
    return this.locations.search(q.q, q.lang, q.purpose);
  }
  @Get('areas') areas(@Query() q: AreasQuery) {
    return this.locations.areas(q.parent, q.lang);
  }
  @Get('seats/:code/territories') territories(
    @Param() p: SeatParam,
    @Query() q: LanguageQuery,
  ) {
    return this.locations.territories(p.code, q.lang);
  }
  @Get(':id') resolve(@Param() p: LocationParam, @Query() q: LanguageQuery) {
    return this.locations.resolve(p.id, q.lang);
  }
}
