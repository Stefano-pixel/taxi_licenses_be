import { IsOptional, IsString } from 'class-validator';

// Body is intentionally unused (refresh token comes from HttpOnly cookie),
// but keeping a DTO allows consistent validation + future extensibility.
export class RefreshDto {
  @IsOptional()
  @IsString()
  _?: string;
}
