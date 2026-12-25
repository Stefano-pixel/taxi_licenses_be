import {
  BadGatewayException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import { eq, lt, or, sql } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { DatabaseService } from '../database/database.service';
import { bffSessions, type BffSession } from '../database/schema';
import { UsersService, type OidcIdentity } from '../users/users.service';
import { SessionCrypto } from './session-crypto';
import type { AuthSession } from './auth.types';

type CookiesConfig = {
  sessionCookieName: string;
  oidcCookieName: string;
  sameSite: 'lax' | 'strict' | 'none';
  secure: boolean;
  path: string;
};

type KeycloakConfig = {
  keycloakBaseUrl: string;
  internalKeycloakBaseUrl?: string;
  realm: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};

type ProviderTokens = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  refreshExpiresIn?: number;
};

export type AccountAction = 'profile' | 'password' | 'delete';
type OidcAttempt = {
  state: string;
  verifier: string;
  expiresAt: number;
  action?: AccountAction;
  subject?: string;
  sessionHash?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private nextCleanupAt = 0;

  constructor(
    private readonly usersService: UsersService,
    private readonly config: ConfigService,
    private readonly databaseService: DatabaseService,
    private readonly crypto: SessionCrypto,
  ) {}

  private get cookieCfg(): CookiesConfig {
    return this.config.getOrThrow<CookiesConfig>('auth.cookies');
  }

  private get keycloakCfg(): KeycloakConfig {
    return this.config.getOrThrow<KeycloakConfig>('auth.keycloak');
  }

  private get issuer(): string {
    const { keycloakBaseUrl, realm } = this.keycloakCfg;
    return `${keycloakBaseUrl}/realms/${encodeURIComponent(realm)}`;
  }

  private endpoint(path: 'auth' | 'token' | 'userinfo' | 'logout'): string {
    return `${this.issuer}/protocol/openid-connect/${path}`;
  }

  private internalEndpoint(
    path: 'token' | 'userinfo' | 'logout' | 'token/introspect',
  ): string {
    const { keycloakBaseUrl, internalKeycloakBaseUrl, realm } =
      this.keycloakCfg;
    const baseUrl = internalKeycloakBaseUrl ?? keycloakBaseUrl;
    return `${baseUrl}/realms/${encodeURIComponent(realm)}/protocol/openid-connect/${path}`;
  }

  private cookieOptions() {
    const { secure, sameSite, path } = this.cookieCfg;
    return { httpOnly: true, secure, sameSite, path };
  }

  private clearSessionCookie(res?: FastifyReply): void {
    res?.clearCookie(this.cookieCfg.sessionCookieName, this.cookieOptions());
    res?.clearCookie(this.deletionCookieName, this.cookieOptions());
  }

  private get deletionCookieName() {
    return this.cookieCfg.secure ? '__Host-taxi_delete' : 'taxi_delete';
  }

  deletionApproved(req: FastifyRequest, subject: string): boolean {
    try {
      const sealed = req.cookies?.[this.deletionCookieName];
      if (!sealed) return false;
      const proof: unknown = JSON.parse(
        this.crypto.decrypt(sealed, 'account-deletion'),
      );
      return (
        isRecord(proof) &&
        proof.subject === subject &&
        proof.sessionHash === this.sessionHash(req) &&
        typeof proof.expiresAt === 'number' &&
        proof.expiresAt > Date.now()
      );
    } catch {
      return false;
    }
  }

  clearAccountCookies(res: FastifyReply) {
    this.clearSessionCookie(res);
    this.clearOidcCookie(res);
  }

  private clearOidcCookie(res: FastifyReply): void {
    res.clearCookie(this.cookieCfg.oidcCookieName, {
      ...this.cookieOptions(),
      sameSite: 'lax',
    });
  }

  private sessionHash(req: FastifyRequest): string | null {
    const value = req.cookies?.[this.cookieCfg.sessionCookieName];
    return value && /^[A-Za-z0-9_-]{43}$/.test(value)
      ? this.crypto.hash(value)
      : null;
  }

  validateOrigin(req: FastifyRequest): void {
    if (
      req.headers.origin !==
      this.config.getOrThrow<string>('auth.frontendOrigin')
    ) {
      throw new ForbiddenException('Request origin is not allowed');
    }
  }

  validateCsrf(req: FastifyRequest, expected: string): void {
    const provided = req.headers['x-csrf-token'];
    if (
      typeof provided !== 'string' ||
      provided.length > 128 ||
      !this.crypto.equals(provided, expected)
    ) {
      throw new ForbiddenException('Invalid CSRF token');
    }
  }

  getLoginURL(
    req: FastifyRequest,
    res: FastifyReply,
    requestedLocale?: string,
    account?: { action: AccountAction; subject: string },
  ): string {
    // Prevent another site resetting a login attempt. Top-level same-site
    // navigation without an Origin header remains supported.
    if (req.headers.origin !== undefined) this.validateOrigin(req);
    else if (req.headers['sec-fetch-site'] === 'cross-site')
      throw new ForbiddenException('Request origin is not allowed');
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const attempt: OidcAttempt = {
      state,
      verifier,
      expiresAt: Date.now() + 600_000,
      ...(account && {
        ...account,
        sessionHash: this.sessionHash(req) ?? undefined,
      }),
    };
    res.setCookie(
      this.cookieCfg.oidcCookieName,
      this.crypto.encrypt(JSON.stringify(attempt), 'oidc-attempt'),
      {
        ...this.cookieOptions(),
        sameSite: 'lax',
        maxAge: 600,
      },
    );
    const params = new URLSearchParams({
      client_id: this.keycloakCfg.clientId,
      redirect_uri: this.keycloakCfg.redirectUri,
      response_type: 'code',
      scope: 'openid profile email',
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      ui_locales: requestedLocale === 'el' ? 'el' : 'en',
    });
    if (account) {
      params.set('prompt', 'login');
      params.set('max_age', '0');
      if (account.action !== 'delete') {
        params.set(
          'kc_action',
          account.action === 'profile' ? 'UPDATE_PROFILE' : 'UPDATE_PASSWORD',
        );
      }
    }
    return `${this.endpoint('auth')}?${params.toString()}`;
  }

  private readOidcAttempt(req: FastifyRequest, state?: string): OidcAttempt {
    const cookie = req.cookies?.[this.cookieCfg.oidcCookieName];
    if (!cookie || typeof state !== 'string' || state.length > 128)
      throw new UnauthorizedException('Missing OIDC state');
    let attempt: unknown;
    try {
      attempt = JSON.parse(this.crypto.decrypt(cookie, 'oidc-attempt'));
    } catch {
      throw new UnauthorizedException('Invalid OIDC attempt');
    }
    if (
      !isRecord(attempt) ||
      typeof attempt.state !== 'string' ||
      typeof attempt.verifier !== 'string' ||
      typeof attempt.expiresAt !== 'number' ||
      attempt.expiresAt <= Date.now() ||
      !this.crypto.equals(attempt.state, state)
    ) {
      throw new UnauthorizedException('Invalid or expired OIDC state');
    }
    return attempt as OidcAttempt;
  }

  async completeLogin(
    req: FastifyRequest,
    res: FastifyReply,
    code?: string,
    state?: string,
    issuer?: string,
  ): Promise<void> {
    this.clearOidcCookie(res);
    const attempt = this.readOidcAttempt(req, state);
    if (
      typeof code !== 'string' ||
      !code ||
      code.length > 4096 ||
      (issuer !== undefined && issuer !== this.issuer)
    ) {
      throw new UnauthorizedException('Invalid authorization response');
    }
    const tokens = await this.exchangeTokens({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.keycloakCfg.redirectUri,
      code_verifier: attempt.verifier,
    });
    try {
      // Userinfo is read from the configured issuer over a server connection;
      // identity is never taken from an unverified JWT payload or browser input.
      const identity = await this.fetchIdentity(tokens.accessToken);
      if (attempt.action === 'delete') {
        // Browser parameters are editable: prompt=login alone is not proof of
        // reauthentication. Ask the trusted provider for the actual auth time.
        await this.verifyRecentAuthentication(
          tokens.accessToken,
          identity.subject,
          attempt.expiresAt - 600_000,
        );
      }
      if (
        attempt.action &&
        (identity.subject !== attempt.subject ||
          attempt.sessionHash !== this.sessionHash(req))
      ) {
        throw new ForbiddenException(
          'Account action must use the same signed-in account',
        );
      }
      const user = await this.usersService.upsertOidcUser(identity);
      const now = Date.now();
      const hardExpiry = new Date(
        now + this.config.getOrThrow<number>('auth.session.ttlSeconds') * 1000,
      );
      const refreshExpiresAt = this.refreshExpiry(
        tokens.refreshExpiresIn,
        hardExpiry,
        now,
      );
      const secret = randomBytes(32).toString('base64url');
      const sessionHash = this.crypto.hash(secret);
      const previousHash = this.sessionHash(req);
      await this.databaseService.db.transaction(async (tx) => {
        await tx.insert(bffSessions).values({
          userId: user.id,
          sessionHash,
          accessTokenEncrypted: this.crypto.encrypt(
            tokens.accessToken,
            `${sessionHash}:access`,
          ),
          refreshTokenEncrypted: this.crypto.encrypt(
            tokens.refreshToken,
            `${sessionHash}:refresh`,
          ),
          accessExpiresAt: new Date(now + tokens.expiresIn * 1000),
          refreshExpiresAt,
          expiresAt: hardExpiry,
        });
        if (previousHash)
          await tx
            .delete(bffSessions)
            .where(eq(bffSessions.sessionHash, previousHash));
      });
      res.setCookie(this.cookieCfg.sessionCookieName, secret, {
        ...this.cookieOptions(),
        maxAge: Math.floor((hardExpiry.getTime() - now) / 1000),
      });
      if (attempt.action === 'delete') {
        res.setCookie(
          this.deletionCookieName,
          this.crypto.encrypt(
            JSON.stringify({
              subject: identity.subject,
              sessionHash,
              expiresAt: now + 300_000,
            }),
            'account-deletion',
          ),
          { ...this.cookieOptions(), maxAge: 300 },
        );
      }
    } catch (error: unknown) {
      await this.revokeProviderToken(tokens.refreshToken);
      throw error;
    }
    await this.cleanupExpiredSessions();
  }

  async authenticate(
    req: FastifyRequest,
    res?: FastifyReply,
  ): Promise<AuthSession> {
    const hash = this.sessionHash(req);
    if (!hash) {
      this.clearSessionCookie(res);
      throw new UnauthorizedException('Authentication required');
    }
    const session = await this.databaseService.db.transaction(async (tx) => {
      // A row lock is essential with Keycloak refresh-token rotation: a second
      // request must read the committed replacement instead of reusing a token.
      const [current] = await tx
        .select()
        .from(bffSessions)
        .where(eq(bffSessions.sessionHash, hash))
        .for('update');
      if (!current) return null;
      const now = Date.now();
      if (
        current.expiresAt.getTime() <= now ||
        current.refreshExpiresAt.getTime() <= now
      ) {
        await tx.delete(bffSessions).where(eq(bffSessions.id, current.id));
        return null;
      }
      if (current.accessExpiresAt.getTime() > now + 30_000) return current;
      let refreshToken: string;
      try {
        refreshToken = this.crypto.decrypt(
          current.refreshTokenEncrypted,
          `${hash}:refresh`,
        );
      } catch {
        await tx.delete(bffSessions).where(eq(bffSessions.id, current.id));
        return null;
      }
      let tokens: ProviderTokens;
      try {
        tokens = await this.exchangeTokens({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
        });
      } catch (error: unknown) {
        if (!(error instanceof UnauthorizedException)) throw error;
        // Return rather than throw here so the revocation is committed.
        await tx.delete(bffSessions).where(eq(bffSessions.id, current.id));
        return null;
      }
      const refreshedAt = Date.now();
      const [refreshed] = await tx
        .update(bffSessions)
        .set({
          accessTokenEncrypted: this.crypto.encrypt(
            tokens.accessToken,
            `${hash}:access`,
          ),
          refreshTokenEncrypted: this.crypto.encrypt(
            tokens.refreshToken,
            `${hash}:refresh`,
          ),
          accessExpiresAt: new Date(refreshedAt + tokens.expiresIn * 1000),
          refreshExpiresAt: this.refreshExpiry(
            tokens.refreshExpiresIn,
            current.expiresAt,
            refreshedAt,
            current.refreshExpiresAt,
          ),
        })
        .where(eq(bffSessions.id, current.id))
        .returning();
      return refreshed;
    });
    if (!session) {
      this.clearSessionCookie(res);
      throw new UnauthorizedException('Session expired; sign in again');
    }
    const user = await this.usersService.findById(session.userId);
    if (!user?.keycloakSubject) {
      this.clearSessionCookie(res);
      throw new UnauthorizedException('Account unavailable');
    }
    return {
      id: session.id,
      user: {
        ...this.usersService.toPublicUser(user),
        keycloakSubject: user.keycloakSubject,
      },
      csrfToken: this.crypto.csrfToken(hash),
    };
  }

  async logout(
    req: FastifyRequest,
    res: FastifyReply,
    all = false,
  ): Promise<void> {
    this.validateOrigin(req);
    const hash = this.sessionHash(req);
    let revoked: BffSession[] = [];
    if (hash) {
      // Serialize logout-all per account before locking individual rows. Two
      // devices logging out together otherwise risk locking each other's row.
      const [candidate] = all
        ? await this.databaseService.db
            .select({ userId: bffSessions.userId })
            .from(bffSessions)
            .where(eq(bffSessions.sessionHash, hash))
            .limit(1)
        : [];
      revoked = await this.databaseService.db.transaction(async (tx) => {
        if (candidate)
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${candidate.userId}, 0))`,
          );
        const [current] = await tx
          .select()
          .from(bffSessions)
          .where(eq(bffSessions.sessionHash, hash))
          .for('update');
        if (!current) return [];
        this.validateCsrf(req, this.crypto.csrfToken(hash));
        // An expired cookie must never be sufficient to revoke other sessions.
        const revokeAll =
          all &&
          current.expiresAt > new Date() &&
          current.refreshExpiresAt > new Date();
        return tx
          .delete(bffSessions)
          .where(
            revokeAll
              ? eq(bffSessions.userId, current.userId)
              : eq(bffSessions.id, current.id),
          )
          .returning();
      });
    }
    this.clearSessionCookie(res);
    this.clearOidcCookie(res);
    // Local revocation succeeds even when the identity provider is unavailable.
    // A small batch bounds simultaneous connections for logout-all.
    for (let i = 0; i < revoked.length; i += 5) {
      await Promise.all(
        revoked.slice(i, i + 5).map(async (session) => {
          try {
            const token = this.crypto.decrypt(
              session.refreshTokenEncrypted,
              `${session.sessionHash}:refresh`,
            );
            await this.revokeProviderToken(token);
          } catch {
            this.logger.warn(
              'A revoked session contained unreadable provider credentials',
            );
          }
        }),
      );
    }
  }

  private refreshExpiry(
    seconds: number | undefined,
    hardExpiry: Date,
    now: number,
    fallback = hardExpiry,
  ): Date {
    // Keycloak uses zero when refresh expiry is unlimited. Our hard cap applies.
    const providerExpiry =
      seconds === 0
        ? hardExpiry.getTime()
        : seconds === undefined
          ? fallback.getTime()
          : now + seconds * 1000;
    return new Date(Math.min(hardExpiry.getTime(), providerExpiry));
  }

  private async providerFetch(
    path: 'token' | 'userinfo' | 'logout' | 'token/introspect',
    init: RequestInit,
  ): Promise<Response> {
    try {
      return await fetch(this.internalEndpoint(path), {
        ...init,
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new BadGatewayException(
        'Identity provider is temporarily unavailable',
      );
    }
  }

  private async exchangeTokens(
    parameters: Record<string, string>,
  ): Promise<ProviderTokens> {
    const response = await this.providerFetch('token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams({
        ...parameters,
        client_id: this.keycloakCfg.clientId,
        client_secret: this.keycloakCfg.clientSecret,
      }),
    });
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      if (
        response.status === 400 &&
        isRecord(payload) &&
        payload.error === 'invalid_grant'
      ) {
        throw new UnauthorizedException(
          'The identity provider session has expired',
        );
      }
      throw new BadGatewayException(
        'Identity provider could not complete authentication',
      );
    }
    if (
      !isRecord(payload) ||
      typeof payload.access_token !== 'string' ||
      !payload.access_token ||
      typeof payload.refresh_token !== 'string' ||
      !payload.refresh_token ||
      typeof payload.expires_in !== 'number' ||
      !Number.isFinite(payload.expires_in) ||
      payload.expires_in <= 0 ||
      (payload.refresh_expires_in !== undefined &&
        (typeof payload.refresh_expires_in !== 'number' ||
          !Number.isFinite(payload.refresh_expires_in) ||
          payload.refresh_expires_in < 0))
    ) {
      throw new BadGatewayException(
        'Identity provider returned an invalid token response',
      );
    }
    return {
      accessToken: payload.access_token,
      refreshToken: payload.refresh_token,
      expiresIn: payload.expires_in,
      refreshExpiresIn: payload.refresh_expires_in,
    };
  }

  private async verifyRecentAuthentication(
    accessToken: string,
    subject: string,
    requestedAt: number,
  ) {
    const response = await this.providerFetch('token/introspect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        token: accessToken,
        token_type_hint: 'access_token',
        client_id: this.keycloakCfg.clientId,
        client_secret: this.keycloakCfg.clientSecret,
      }),
    });
    const claims: unknown = await response.json().catch(() => null);
    if (
      !response.ok ||
      !isRecord(claims) ||
      claims.active !== true ||
      claims.sub !== subject ||
      claims.client_id !== this.keycloakCfg.clientId ||
      typeof claims.auth_time !== 'number' ||
      !Number.isFinite(claims.auth_time) ||
      claims.auth_time < Math.floor(requestedAt / 1000) ||
      claims.auth_time < Math.floor(Date.now() / 1000) - 300 ||
      claims.auth_time > Math.floor(Date.now() / 1000) + 5
    ) {
      throw new ForbiddenException(
        'Fresh authentication is required to delete an account',
      );
    }
  }

  private async fetchIdentity(accessToken: string): Promise<OidcIdentity> {
    const response = await this.providerFetch('userinfo', {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    });
    const identity: unknown = await response.json().catch(() => null);
    if (
      !response.ok ||
      !isRecord(identity) ||
      typeof identity.sub !== 'string' ||
      !identity.sub ||
      identity.sub.length > 255 ||
      typeof identity.email !== 'string' ||
      identity.email.length > 320 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identity.email)
    ) {
      throw new UnauthorizedException(
        'The identity provider must supply a subject and email',
      );
    }
    return {
      subject: identity.sub,
      email: identity.email,
      emailVerified: identity.email_verified === true,
      firstName:
        typeof identity.given_name === 'string'
          ? identity.given_name.slice(0, 100)
          : null,
      lastName:
        typeof identity.family_name === 'string'
          ? identity.family_name.slice(0, 100)
          : null,
    };
  }

  private async revokeProviderToken(refreshToken: string): Promise<void> {
    try {
      const response = await this.providerFetch('logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: this.keycloakCfg.clientId,
          client_secret: this.keycloakCfg.clientSecret,
          refresh_token: refreshToken,
        }),
      });
      if (!response.ok)
        this.logger.warn(
          'Identity provider logout failed after local session revocation',
        );
    } catch {
      this.logger.warn(
        'Identity provider unavailable during logout; local session revoked',
      );
    }
  }

  private async cleanupExpiredSessions(): Promise<void> {
    if (Date.now() < this.nextCleanupAt) return;
    this.nextCleanupAt = Date.now() + 3_600_000;
    try {
      await this.databaseService.db
        .delete(bffSessions)
        .where(
          or(
            lt(bffSessions.expiresAt, new Date()),
            lt(bffSessions.refreshExpiresAt, new Date()),
          ),
        );
    } catch {
      this.logger.warn(
        'Expired session cleanup failed; a later login will retry',
      );
    }
  }
}
