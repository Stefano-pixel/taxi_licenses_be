import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import * as jwksRsa from 'jwks-rsa';
import { UserRegisterDto } from '../dto/user-register.dto';

export type JwtAccessPayload = {
  sub: string;
  keycloakUserId: string;
  email: string;
  given_name: string;
  family_name: string;
};

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor() {
    // const publicKey = mustGetEnv('JWT_PUBLIC_KEY'); // for RS256
    const issuer = process.env.JWT_ISSUER;
    const audience = process.env.JWT_AUDIENCE;

    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKeyProvider: jwksRsa.passportJwtSecret({
        cache: true,
        rateLimit: true,
        jwksUri:
          'http://localhost:8080/realms/local_realm/protocol/openid-connect/certs',
      }),
      algorithms: ['RS256'],
      ...(issuer ? { issuer } : {}),
      ...(audience ? { audience } : {}),
    });
  }

  validate(payload: JwtAccessPayload): UserRegisterDto {
    // Passport attaches this to req.user
    return {
      email: payload.email,
      firstName: payload.given_name,
      lastName: payload.family_name,
    };
  }
}
