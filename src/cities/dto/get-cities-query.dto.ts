import { IsIn, IsOptional } from 'class-validator';

export class GetCitiesQueryDto {
  @IsOptional()
  @IsIn(['en', 'el'])
  lang?: 'en' | 'el';
}
