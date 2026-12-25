import { Type } from 'class-transformer';
import { locationPattern } from '../../taxi-bases/locations.controller';
import {
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class ListLicensesQueryDto {
  @IsOptional()
  @Matches(locationPattern)
  location?: string;

  @IsOptional()
  @IsIn(['el', 'en', 'latin'])
  lang?: 'el' | 'en' | 'latin';

  @IsOptional()
  @IsIn(['recent', 'price_asc', 'price_desc'])
  sort?: 'recent' | 'price_asc' | 'price_desc';

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  page = 1;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 12;

  @IsOptional()
  @IsIn(['true', 'false'])
  mine?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Matches(/^[A-Za-z0-9_-]+$/)
  taxiBase?: string;

  @IsOptional()
  @IsIn(['active', 'inactive'])
  status?: 'active' | 'inactive';

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99999999.99)
  minPrice?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99999999.99)
  maxPrice?: number;
}
