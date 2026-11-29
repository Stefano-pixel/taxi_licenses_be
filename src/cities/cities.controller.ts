import { Controller, Get, Query } from '@nestjs/common';
import { CitiesService } from './cities.service';
import { GetCitiesQueryDto } from './dto/get-cities-query.dto';
import { CityResponseDto } from './dto/city-response.dto';

// `/cities` remains as a compatibility alias for older frontend builds.
@Controller(['license-seats', 'cities'])
export class CitiesController {
  constructor(private readonly citiesService: CitiesService) {}

  @Get()
  findAll(@Query() query: GetCitiesQueryDto): Promise<CityResponseDto[]> {
    return this.citiesService.findAll(query.lang ?? 'en');
  }
}
