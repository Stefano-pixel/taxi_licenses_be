/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import {
  BadGatewayException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
// import * as bcrypt from 'bcrypt';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { and, eq, isNull } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { UsersService } from '../users/users.service';
import { DatabaseService } from '../database/database.service';
import { refreshTokens, users } from '../database/schema';
import { UserRegisterDto } from './dto/user-register.dto';

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

type TokenExchangeResult = {
  accessToken: string;
  expiresIn?: number;
  refreshExpiresIn?: number;
  tokenType?: string;
  scope?: string;
};

type KeycloakTokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  refresh_expires_in?: number;
  token_type?: string;
  scope?: string;
  error?: string;
  error_description?: string;
};

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly databaseService: DatabaseService,
  ) {}

  private get cookieCfg() {
    return this.config.get('auth.cookies') as {
      refreshCookieName: string;
      csrfCookieName: string;
      oidcStateCookieName: string;
      oidcCodeVerifierCookieName: string;
      domain?: string;
      sameSite: 'lax' | 'strict' | 'none';
      path: string;
      secure: boolean;
    };
  }

  private get jwtCfg() {
    return this.config.get('auth.jwt') as {
      issuer: string;
      audience: string;
      publicKey: string;
      privateKey: string;
      accessTtlSeconds: number;
      refreshTtlSeconds: number;
    };
  }

  private setRefreshCookie(res: FastifyReply, token: string) {
    const { refreshCookieName, domain, sameSite, path, secure } =
      this.cookieCfg;
    res.setCookie(refreshCookieName, token, {
      httpOnly: true,
      secure,
      sameSite,
      domain,
      path,
      maxAge: this.jwtCfg.refreshTtlSeconds,
    });
  }

  private clearRefreshCookie(res: FastifyReply) {
    const { refreshCookieName, domain, sameSite, path, secure } =
      this.cookieCfg;
    res.clearCookie(refreshCookieName, {
      httpOnly: true,
      secure,
      sameSite,
      domain,
      path,
    });
  }

  private setCsrfCookie(res: FastifyReply, csrfToken: string) {
    const { csrfCookieName, domain, sameSite, path, secure } = this.cookieCfg;
    // Double-submit token: readable by JS so SPA can send it as X-CSRF-Token header.
    res.setCookie(csrfCookieName, csrfToken, {
      httpOnly: false,
      secure,
      sameSite,
      domain,
      path,
      maxAge: this.jwtCfg.refreshTtlSeconds,
    });
  }

  private clearCsrfCookie(res: FastifyReply) {
    const { csrfCookieName, domain, sameSite, path, secure } = this.cookieCfg;
    res.clearCookie(csrfCookieName, {
      httpOnly: false,
      secure,
      sameSite,
      domain,
      path,
    });
  }

  // OIDC state cookie is used to store the random state value during the OIDC flow to validate it later.
  private setOidcStateCookie(res: FastifyReply, state: string) {
    const { oidcStateCookieName, domain, sameSite, path, secure } =
      this.cookieCfg;
    res.setCookie(oidcStateCookieName, state, {
      httpOnly: true,
      secure,
      sameSite,
      domain,
      path,
      maxAge: 60 * 10,
    });
  }

  // We start from the assumption that an attacker cannot read or forge
  // HttpOnly cookies for our domain in the victim's browser. Under that
  // assumption, "state" protects the OIDC callback (oidc/redirect) from login CSRF:
  // an attacker may obtain their own valid authorization code from
  // Keycloak, but they should not be able to make our backend accept that
  // callback as if it belonged to the victim's login flow unless they also
  // know the random state value that our backend generated earlier and
  // stored in the victim's HttpOnly cookie.
  private clearOidcStateCookie(res: FastifyReply) {
    const { oidcStateCookieName, domain, sameSite, path, secure } =
      this.cookieCfg;
    res.clearCookie(oidcStateCookieName, {
      httpOnly: true,
      secure,
      sameSite,
      domain,
      path,
    });
  }

  // We start from the assumption that an attacker cannot read or forge
  // HttpOnly cookies for our domain in the victim's browser. Under that
  // assumption, PKCE stores the secret "code_verifier" only on our side,
  // while the login URL sent to Keycloak contains only the derived
  // "code_challenge". Later, when we exchange the authorization code for
  // tokens, we send the original code_verifier to Keycloak so it can verify
  // that the same party who started the login flow is also the one trying
  // to redeem the code. This helps protect the authorization code from
  // theft, replay, or misuse by an attacker who may somehow obtain the code
  // itself but does not know the matching code_verifier stored in the
  // victim's HttpOnly cookie.
  private setOidcCodeVerifierCookie(res: FastifyReply, codeVerifier: string) {
    const { oidcCodeVerifierCookieName, domain, sameSite, path, secure } =
      this.cookieCfg;
    res.setCookie(oidcCodeVerifierCookieName, codeVerifier, {
      httpOnly: true,
      secure,
      sameSite,
      domain,
      path,
      maxAge: 60 * 10,
    });
  }

  private clearOidcCodeVerifierCookie(res: FastifyReply) {
    const { oidcCodeVerifierCookieName, domain, sameSite, path, secure } =
      this.cookieCfg;
    res.clearCookie(oidcCodeVerifierCookieName, {
      httpOnly: true,
      secure,
      sameSite,
      domain,
      path,
    });
  }

  private getOidcCodeVerifier(req: FastifyRequest): string | undefined {
    return req.cookies?.[this.cookieCfg.oidcCodeVerifierCookieName];
  }

  private get keycloakCfg() {
    return this.config.get('auth.keycloak') as {
      keycloakBaseUrl: string;
      realm: string;
      clientId: string;
      clientSecret?: string;
      redirectUri: string;
    };
  }

  async logout(req: FastifyRequest, res: FastifyReply): Promise<void> {
    const refreshTokenValue = req.cookies?.[this.cookieCfg.refreshCookieName];

    if (refreshTokenValue) {
      const tokenHash = sha256Hex(refreshTokenValue);
      await this.databaseService.db
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(refreshTokens.tokenHash, tokenHash),
            isNull(refreshTokens.revokedAt),
          ),
        );
    }

    this.clearRefreshCookie(res);
    this.clearCsrfCookie(res);
    this.clearOidcStateCookie(res);
    this.clearOidcCodeVerifierCookie(res);
  }

  async logoutAll(userId: string, res: FastifyReply): Promise<void> {
    await this.databaseService.db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(
        and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)),
      );

    this.clearRefreshCookie(res);
    this.clearCsrfCookie(res);
    this.clearOidcStateCookie(res);
    this.clearOidcCodeVerifierCookie(res);
  }

  async register(dto: UserRegisterDto) {
    const { email } = dto;
    const existing = await this.usersService.findByEmail(email);
    if (existing) throw new ForbiddenException('Email already in use');

    const [user] = await this.databaseService.db
      .insert(users)
      .values({
        ...dto,
      })
      .returning();

    return this.usersService.toPublicUser(user);
  }

  getLoginURL(res: FastifyReply): string {
    const { keycloakBaseUrl, realm, clientId, redirectUri } = this.keycloakCfg;
    // Generate a random state and store it in a cookie to validate later
    const state = randomBytes(32).toString('hex');
    const codeVerifier = randomBytes(32).toString('base64url');
    const codeChallenge = createHash('sha256')
      .update(codeVerifier)
      .digest('base64url');
    this.setOidcStateCookie(res, state);
    this.setOidcCodeVerifierCookie(res, codeVerifier);
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid profile email',
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });
    return `${keycloakBaseUrl}/realms/${realm}/protocol/openid-connect/auth?${params.toString()}`;
  }

  async exchangeAuthorizationCode(
    req: FastifyRequest,
    res: FastifyReply,
    code?: string,
  ): Promise<TokenExchangeResult> {
    const codeVerifier = this.getOidcCodeVerifier(req);
    this.clearOidcCodeVerifierCookie(res);

    if (!code) throw new UnauthorizedException('Missing authorization code');

    if (!codeVerifier)
      throw new UnauthorizedException('Missing PKCE code verifier');

    const { keycloakBaseUrl, realm, clientId, clientSecret, redirectUri } =
      this.keycloakCfg;
    const tokenEndpoint = `${keycloakBaseUrl}/realms/${realm}/protocol/openid-connect/token`;

    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
    });

    if (clientSecret) body.set('client_secret', clientSecret);

    const response = await fetch(tokenEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body,
    });

    const status = response.status;
    const isOk = response.ok;
    const contentType = response.headers.get('content-type');

    let payload: KeycloakTokenResponse;
    try {
      payload = await response.json();
      console.log('Keycloak token response body read successfully');
    } catch (error: unknown) {
      console.error('Failed to read Keycloak token response body', {
        error,
        status,
        contentType,
        bodyUsed: response.bodyUsed,
      });
      throw error;
    }

    const accessToken = payload?.access_token;
    const refreshToken = payload?.refresh_token;

    if (!isOk || !accessToken || !refreshToken) {
      throw new BadGatewayException(
        payload?.error_description ??
          payload?.error ??
          'Failed to exchange authorization code with Keycloak',
      );
    }

    this.setRefreshCookie(res, refreshToken);

    return {
      accessToken,
      expiresIn: payload.expires_in,
      refreshExpiresIn: payload.refresh_expires_in,
      tokenType: payload.token_type,
      scope: payload.scope,
    };
  }

  async refresh(
    req: FastifyRequest,
    res: FastifyReply,
  ): Promise<TokenExchangeResult> {
    const refreshToken = req.cookies?.[this.cookieCfg.refreshCookieName];

    if (!refreshToken) throw new UnauthorizedException('Missing refresh token');

    const { keycloakBaseUrl, realm, clientId, clientSecret } = this.keycloakCfg;
    const tokenEndpoint = `${keycloakBaseUrl}/realms/${realm}/protocol/openid-connect/token`;

    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: refreshToken,
    });

    if (clientSecret) body.set('client_secret', clientSecret);

    const response = await fetch(tokenEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body,
    });

    const payload = (await response
      .json()
      .catch(() => null)) as KeycloakTokenResponse | null;

    const accessToken = payload?.access_token;
    const nextRefreshToken = payload?.refresh_token;

    if (!response.ok || !accessToken) {
      this.clearRefreshCookie(res);
      this.clearCsrfCookie(res);
      throw new UnauthorizedException(
        payload?.error_description ??
          payload?.error ??
          'Failed to refresh access token',
      );
    }

    if (nextRefreshToken) {
      this.setRefreshCookie(res, nextRefreshToken);
    }

    return {
      accessToken,
      expiresIn: payload?.expires_in,
      refreshExpiresIn: payload?.refresh_expires_in,
      tokenType: payload?.token_type,
      scope: payload?.scope,
    };
  }

  validateOidcState(
    req: FastifyRequest,
    res: FastifyReply,
    receivedState?: string,
  ): void {
    const expectedState = req.cookies?.[this.cookieCfg.oidcStateCookieName];
    this.clearOidcStateCookie(res);

    if (!receivedState || !expectedState)
      throw new UnauthorizedException('Missing OIDC state');

    const received = Buffer.from(receivedState);
    const expected = Buffer.from(expectedState);

    if (
      received.length !== expected.length ||
      !timingSafeEqual(received, expected)
    )
      throw new UnauthorizedException('Invalid OIDC state');
  }
}
