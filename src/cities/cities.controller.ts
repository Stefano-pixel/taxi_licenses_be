import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CitiesService } from './cities.service';
import { GetCitiesQueryDto } from './dto/get-cities-query.dto';
import { CityResponseDto } from './dto/city-response.dto';

@Controller('cities')
export class CitiesController {
  constructor(private readonly citiesService: CitiesService) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  findAll(@Query() query: GetCitiesQueryDto): Promise<CityResponseDto[]> {
    return this.citiesService.findAll(query.lang ?? 'en');
  }
}
