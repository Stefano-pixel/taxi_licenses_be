import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DatabaseModule } from '../database/database.module';
import { UsersModule } from '../users/users.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { SessionCrypto } from './session-crypto';
import { BffAuthGuard } from './guards/bff-auth.guard';
import { AccountDeletionService } from './account-deletion.service';

@Module({
  imports: [ConfigModule, DatabaseModule, UsersModule],
  controllers: [AuthController],
  providers: [AuthService, SessionCrypto, BffAuthGuard, AccountDeletionService],
  exports: [AuthService, BffAuthGuard],
})
export class AuthModule {}
