import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { DatabaseModule } from './database/database.module';
import { LicensesModule } from './licenses/licenses.module';
import authConfig from './config/auth.config';
import { UsersModule } from './users/users.module';
import { AuthModule } from './auth/auth.module';
import { TaxiBasesModule } from './taxi-bases/taxi-bases.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [authConfig],
    }),
    ThrottlerModule.forRoot({
      throttlers: [
        // Global baseline (login overrides with stricter per-route throttling)
        { name: 'default', ttl: 60_000, limit: 100 },
      ],
    }),
    DatabaseModule,
    TaxiBasesModule,
    LicensesModule,
    UsersModule,
    AuthModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
