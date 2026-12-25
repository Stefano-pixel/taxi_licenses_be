import { Controller, Get, Query } from '@nestjs/common';
import { IsIn, IsOptional, Matches } from 'class-validator';
import { TaxiBasesService } from './taxi-bases.service';

export class GetTaxiBasesQueryDto {
  @IsOptional()
  @IsIn(['en', 'el', 'latin'])
  lang?: 'en' | 'el' | 'latin';

  @IsOptional()
  @Matches(/^\d{2}$/)
  region_elstat_code?: string;

  @IsOptional()
  @Matches(/^\d{2}$/)
  regional_unit_elstat_code?: string;

  @IsOptional()
  @Matches(/^\d{8}$/)
  municipal_community_elstat_code?: string;
}

@Controller('taxi-bases')
export class TaxiBasesController {
  constructor(private readonly taxiBasesService: TaxiBasesService) {}

  @Get()
  findAll(@Query() query: GetTaxiBasesQueryDto) {
    return this.taxiBasesService.findAll(query.lang ?? 'en', {
      region_elstat_code: query.region_elstat_code,
      regional_unit_elstat_code: query.regional_unit_elstat_code,
      municipal_community_elstat_code: query.municipal_community_elstat_code,
    });
  }
}
