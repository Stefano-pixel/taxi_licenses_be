import { Module } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { UsersModule } from '../users/users.module';

@Module({
  imports: [
    UsersModule,
    PassportModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const publicKey = config.getOrThrow<string>('JWT_PUBLIC_KEY');
        const privateKey = config.getOrThrow<string>('JWT_PRIVATE_KEY');

        if (!publicKey || !privateKey) {
          // Fail fast in production-like environments
          // (In dev you still want this error rather than silently signing with HS256)
          throw new Error(
            'JWT_PUBLIC_KEY and JWT_PRIVATE_KEY must be set for RS256 signing',
          );
        }

        return {
          publicKey,
          privateKey,
          signOptions: {
            algorithm: 'RS256',
            issuer: config.get<string>('auth.jwt.issuer'),
            audience: config.get<string>('auth.jwt.audience'),
          },
          verifyOptions: {
            algorithms: ['RS256'],
            issuer: config.get<string>('auth.jwt.issuer'),
            audience: config.get<string>('auth.jwt.audience'),
          },
        };
      },
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtStrategy],
  exports: [AuthService],
})
export class AuthModule {}
