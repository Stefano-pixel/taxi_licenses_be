import { IsIn, IsOptional } from 'class-validator';
import type { AccountAction } from '../auth.service';

export class AccountActionDto {
  @IsIn(['profile', 'password', 'delete'])
  action!: AccountAction;

  @IsOptional()
  @IsIn(['en', 'el'])
  locale?: string;
}

export class DeleteAccountDto {
  @IsIn(['DELETE'])
  confirmation!: string;
}
