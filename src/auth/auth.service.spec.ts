import {
  BadGatewayException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { DatabaseService } from '../database/database.service';
import type { BffSession, User } from '../database/schema';
import { UsersService } from '../users/users.service';
import { AuthService } from './auth.service';
import { SessionCrypto } from './session-crypto';

const frontendOrigin = 'http://localhost:5173';
const providerOrigin = 'http://identity.test';

function fixture() {
  const now = Date.now();
  const config = new ConfigService({
    auth: {
      frontendOrigin,
      cookies: {
        sessionCookieName: 'taxi_session',
        oidcCookieName: 'taxi_oidc',
        secure: false,
        sameSite: 'lax',
        path: '/',
      },
      session: {
        encryptionKey: Buffer.alloc(32, 2).toString('base64'),
        ttlSeconds: 3600,
      },
      keycloak: {
        keycloakBaseUrl: providerOrigin,
        realm: 'taxi',
        clientId: 'taxi-bff',
        clientSecret: 'server-secret',
        redirectUri: 'http://localhost:3000/auth/oidc/redirect',
      },
    },
  });
  const crypto = new SessionCrypto(config);
  const secret = Buffer.alloc(32, 3).toString('base64url');
  const hash = crypto.hash(secret);
  const user: User = {
    id: 'user-id',
    keycloakSubject: 'subject',
    email: 'owner@example.com',
    firstName: 'Taxi',
    lastName: 'Owner',
    phoneNumber: null,
    createdAt: new Date(now),
    updatedAt: new Date(now),
  };
  let current: BffSession | null = {
    id: 'session-id',
    userId: user.id,
    sessionHash: hash,
    accessTokenEncrypted: crypto.encrypt('old-access', `${hash}:access`),
    refreshTokenEncrypted: crypto.encrypt('old-refresh', `${hash}:refresh`),
    accessExpiresAt: new Date(now + 300_000),
    refreshExpiresAt: new Date(now + 3_600_000),
    expiresAt: new Date(now + 3_600_000),
    createdAt: new Date(now),
  };
  const lock = jest.fn(() => Promise.resolve(current ? [current] : []));
  const select = jest.fn(() => ({
    from: () => ({
      where: () => ({
        for: lock,
        limit: () =>
          Promise.resolve(current ? [{ userId: current.userId }] : []),
      }),
    }),
  }));
  const remove = jest.fn(() => {
    const removed = current ? [current] : [];
    current = null;
    return Object.assign(Promise.resolve(), {
      returning: () => Promise.resolve(removed),
    });
  });
  const update = jest.fn((patch: Partial<BffSession>) => ({
    where: () => ({
      returning: () => {
        if (current) current = { ...current, ...patch };
        return Promise.resolve(current ? [current] : []);
      },
    }),
  }));
  const insert = jest
    .fn<Promise<void>, [Partial<BffSession>]>()
    .mockResolvedValue(undefined);
  const tx = {
    select,
    delete: () => ({ where: remove }),
    update: () => ({ set: update }),
    insert: () => ({ values: insert }),
    execute: jest.fn().mockResolvedValue(undefined),
  };
  const transaction = jest.fn(
    async (run: (value: typeof tx) => Promise<unknown>) => {
      const snapshot = current;
      try {
        return await run(tx);
      } catch (error) {
        current = snapshot;
        throw error;
      }
    },
  );
  const db = {
    transaction,
    select,
    delete: () => ({ where: () => Promise.resolve() }),
  };
  const users = {
    findById: jest.fn<Promise<User | null>, [string]>().mockResolvedValue(user),
    upsertOidcUser: jest.fn<Promise<User>, [unknown]>().mockResolvedValue(user),
    toPublicUser: (value: User) => ({
      id: value.id,
      email: value.email,
      firstName: value.firstName,
      lastName: value.lastName,
    }),
  };
  const service = new AuthService(
    users as unknown as UsersService,
    config,
    { db } as unknown as DatabaseService,
    crypto,
  );
  const reply = {
    setCookie: jest.fn<void, [string, string, unknown]>(),
    clearCookie: jest.fn(),
  };
  const request = {
    cookies: { taxi_session: secret } as Record<string, string>,
    headers: {
      origin: frontendOrigin,
      'x-csrf-token': crypto.csrfToken(hash),
    } as FastifyRequest['headers'],
  };
  return {
    service,
    crypto,
    hash,
    user,
    now,
    lock,
    remove,
    update,
    insert,
    users,
    tx,
    request: request as FastifyRequest,
    reply: reply as unknown as FastifyReply,
    setCookie: reply.setCookie,
    clearCookie: reply.clearCookie,
    get current() {
      return current;
    },
    set current(value: BffSession | null) {
      current = value;
    },
  };
}

describe('AuthService BFF sessions', () => {
  let fetchMock: jest.SpyInstance<
    ReturnType<typeof fetch>,
    Parameters<typeof fetch>
  >;
  beforeEach(() => {
    fetchMock = jest.spyOn(globalThis, 'fetch');
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  function tokenResponse() {
    return new Response(
      JSON.stringify({
        access_token: 'new-access',
        refresh_token: 'new-refresh',
        expires_in: 300,
        refresh_expires_in: 1800,
      }),
      { status: 200 },
    );
  }

  it('authenticates an opaque cookie without exposing provider tokens or calling the provider', async () => {
    const f = fixture();
    const session = await f.service.authenticate(f.request, f.reply);
    expect(session.user.id).toBe(f.user.id);
    expect(session.csrfToken).toBe(f.crypto.csrfToken(f.hash));
    expect(JSON.stringify(session)).not.toMatch(
      /old-access|old-refresh|Encrypted/,
    );
    expect(f.lock).toHaveBeenCalledWith('update');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a browser bearer token without a session cookie', async () => {
    const f = fixture();
    f.request.cookies = {};
    f.request.headers.authorization = 'Bearer old-access';
    await expect(
      f.service.authenticate(f.request, f.reply),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(f.lock).not.toHaveBeenCalled();
    expect(f.clearCookie).toHaveBeenCalledWith(
      'taxi_session',
      expect.objectContaining({ httpOnly: true }),
    );
  });

  it('renews an expiring token and persists the encrypted rotation under the session row lock', async () => {
    const f = fixture();
    f.current!.accessExpiresAt = new Date(f.now);
    fetchMock.mockResolvedValue(tokenResponse());
    await f.service.authenticate(f.request, f.reply);
    expect(
      (fetchMock.mock.calls[0][1]?.body as URLSearchParams).get(
        'refresh_token',
      ),
    ).toBe('old-refresh');
    expect(
      f.crypto.decrypt(f.current!.refreshTokenEncrypted, `${f.hash}:refresh`),
    ).toBe('new-refresh');
    expect(
      f.crypto.decrypt(f.current!.accessTokenEncrypted, `${f.hash}:access`),
    ).toBe('new-access');
    expect(f.current!.refreshExpiresAt.getTime()).toBeLessThan(
      f.current!.expiresAt.getTime(),
    );
    await f.service.authenticate(f.request, f.reply);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('commits local invalidation when the provider rejects a revoked refresh token', async () => {
    const f = fixture();
    f.current!.accessExpiresAt = new Date(f.now);
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }),
    );
    await expect(
      f.service.authenticate(f.request, f.reply),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(f.current).toBeNull();
    expect(f.clearCookie).toHaveBeenCalled();
  });

  it('preserves the local session during a temporary provider outage', async () => {
    const f = fixture();
    f.current!.accessExpiresAt = new Date(f.now);
    fetchMock.mockRejectedValue(new Error('network unavailable'));
    await expect(
      f.service.authenticate(f.request, f.reply),
    ).rejects.toBeInstanceOf(BadGatewayException);
    expect(f.current).not.toBeNull();
    expect(f.remove).not.toHaveBeenCalled();
    expect(f.clearCookie).not.toHaveBeenCalled();
  });

  it.each(['expiresAt', 'refreshExpiresAt'] as const)(
    'deletes sessions after %s without trying a refresh',
    async (field) => {
      const f = fixture();
      f.current![field] = new Date(f.now - 1);
      await expect(
        f.service.authenticate(f.request, f.reply),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(f.current).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('invalidates a session with a tampered refresh token', async () => {
    const f = fixture();
    f.current!.accessExpiresAt = new Date(f.now);
    f.current!.refreshTokenEncrypted = 'tampered';
    await expect(
      f.service.authenticate(f.request, f.reply),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(f.current).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    undefined,
    'null',
    'http://evil.test',
    'http://localhost:5173.evil.test',
  ])('rejects mutation origin %s', (origin) => {
    const f = fixture();
    f.request.headers.origin = origin;
    expect(() => f.service.validateOrigin(f.request)).toThrow(
      ForbiddenException,
    );
  });

  it.each([
    undefined,
    'wrong-token',
    ['duplicate', 'headers'],
    'x'.repeat(129),
  ])('rejects invalid CSRF header %s', (token) => {
    const f = fixture();
    f.request.headers['x-csrf-token'] = token;
    expect(() =>
      f.service.validateCsrf(f.request, f.crypto.csrfToken(f.hash)),
    ).toThrow(ForbiddenException);
  });

  it('refuses logout with a mismatched CSRF token and keeps the session', async () => {
    const f = fixture();
    f.request.headers['x-csrf-token'] = 'invalid';
    await expect(f.service.logout(f.request, f.reply)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(f.current).not.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('revokes locally even if provider logout is unavailable', async () => {
    const f = fixture();
    fetchMock.mockRejectedValue(new Error('offline'));
    await expect(f.service.logout(f.request, f.reply)).resolves.toBeUndefined();
    expect(f.current).toBeNull();
    expect(f.clearCookie).toHaveBeenCalledWith(
      'taxi_session',
      expect.anything(),
    );
    expect(fetchMock.mock.calls[0][0]).toBe(
      `${providerOrigin}/realms/taxi/protocol/openid-connect/logout`,
    );
  });

  it('serializes logout-all for the account before locking its session row', async () => {
    const f = fixture();
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await f.service.logout(f.request, f.reply, true);
    expect(f.tx.execute).toHaveBeenCalledTimes(1);
    expect(f.tx.execute.mock.invocationCallOrder[0]).toBeLessThan(
      f.lock.mock.invocationCallOrder[0],
    );
    expect(f.current).toBeNull();
  });

  it('seals state and PKCE in an HttpOnly cookie and stores only encrypted provider credentials', async () => {
    const f = fixture();
    f.request.cookies = {};
    const login = new URL(f.service.getLoginURL(f.request, f.reply));
    const sealed = f.setCookie.mock.calls[0][1];
    const attempt = JSON.parse(f.crypto.decrypt(sealed, 'oidc-attempt')) as {
      state: string;
      verifier: string;
    };
    expect(login.searchParams.get('state')).toBe(attempt.state);
    expect(login.searchParams.get('code_challenge')).toBe(
      createHash('sha256').update(attempt.verifier).digest('base64url'),
    );
    expect(f.setCookie).toHaveBeenCalledWith(
      'taxi_oidc',
      sealed,
      expect.objectContaining({ httpOnly: true, sameSite: 'lax', maxAge: 600 }),
    );
    f.request.cookies.taxi_oidc = sealed;
    fetchMock.mockResolvedValueOnce(tokenResponse()).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          sub: 'subject',
          email: 'owner@example.com',
          email_verified: true,
        }),
        { status: 200 },
      ),
    );
    await f.service.completeLogin(
      f.request,
      f.reply,
      'authorization-code',
      attempt.state,
    );
    const persisted = f.insert.mock.calls[0][0];
    const sessionCookie = f.setCookie.mock.calls[1][1];
    expect(sessionCookie).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(persisted.sessionHash).toBe(f.crypto.hash(sessionCookie));
    expect(JSON.stringify(persisted)).not.toMatch(/new-access|new-refresh/);
    expect(
      f.crypto.decrypt(
        persisted.refreshTokenEncrypted!,
        `${persisted.sessionHash}:refresh`,
      ),
    ).toBe('new-refresh');
    expect(f.users.upsertOidcUser).toHaveBeenCalledWith(
      expect.objectContaining({ subject: 'subject', emailVerified: true }),
    );
    expect(
      (fetchMock.mock.calls[0][1]?.body as URLSearchParams).get(
        'code_verifier',
      ),
    ).toBe(attempt.verifier);
  });

  it.each(['profile', 'password', 'delete'] as const)(
    'binds %s actions to the current identity and requests fresh authentication',
    (action) => {
      const f = fixture();
      const url = new URL(
        f.service.getLoginURL(f.request, f.reply, 'el', {
          action,
          subject: 'subject',
        }),
      );
      expect(url.searchParams.get('prompt')).toBe('login');
      expect(url.searchParams.get('max_age')).toBe('0');
      expect(url.searchParams.get('ui_locales')).toBe('el');
      expect(url.searchParams.get('kc_action')).toBe(
        action === 'delete'
          ? null
          : action === 'profile'
            ? 'UPDATE_PROFILE'
            : 'UPDATE_PASSWORD',
      );
      const attempt: unknown = JSON.parse(
        f.crypto.decrypt(f.setCookie.mock.calls[0][1], 'oidc-attempt'),
      );
      expect(attempt).toEqual(
        expect.objectContaining({
          action,
          subject: 'subject',
          sessionHash: f.crypto.hash(f.request.cookies.taxi_session),
        }),
      );
    },
  );

  it('accepts deletion proof only for its session and identity before expiration', () => {
    const f = fixture();
    const seal = (expiresAt: number, subject = 'subject') =>
      f.crypto.encrypt(
        JSON.stringify({
          expiresAt,
          subject,
          sessionHash: f.crypto.hash(f.request.cookies.taxi_session),
        }),
        'account-deletion',
      );
    expect(f.service.deletionApproved(f.request, 'subject')).toBe(false);
    f.request.cookies.taxi_delete = seal(Date.now() + 300_000);
    expect(f.service.deletionApproved(f.request, 'subject')).toBe(true);
    expect(f.service.deletionApproved(f.request, 'other-subject')).toBe(false);
    f.request.cookies.taxi_delete = seal(Date.now() - 1);
    expect(f.service.deletionApproved(f.request, 'subject')).toBe(false);
    f.request.cookies.taxi_delete = 'tampered';
    expect(f.service.deletionApproved(f.request, 'subject')).toBe(false);
  });

  it.each([true, false])(
    'only issues deletion approval after provider-confirmed fresh authentication: %s',
    async (fresh) => {
      const f = fixture();
      const url = new URL(
        f.service.getLoginURL(f.request, f.reply, 'en', {
          action: 'delete',
          subject: 'subject',
        }),
      );
      f.request.cookies.taxi_oidc = f.setCookie.mock.calls[0][1];
      fetchMock
        .mockResolvedValueOnce(tokenResponse())
        .mockResolvedValueOnce(
          Response.json({ sub: 'subject', email: 'owner@example.com' }),
        )
        .mockResolvedValueOnce(
          Response.json({
            active: true,
            sub: 'subject',
            client_id: 'taxi-bff',
            auth_time: Math.floor(Date.now() / 1000) - (fresh ? 0 : 3600),
          }),
        )
        .mockResolvedValueOnce(new Response(null, { status: 204 }));
      const completed = f.service.completeLogin(
        f.request,
        f.reply,
        'code',
        url.searchParams.get('state')!,
      );
      if (fresh) {
        await completed;
        const sessionCookie = f.setCookie.mock.calls.find(
          ([name]) => name === 'taxi_session',
        )![1];
        const proof = f.setCookie.mock.calls.find(
          ([name]) => name === 'taxi_delete',
        )![1];
        f.request.cookies.taxi_session = sessionCookie;
        f.request.cookies.taxi_delete = proof;
        expect(f.service.deletionApproved(f.request, 'subject')).toBe(true);
        f.request.cookies.taxi_session = 'other-session';
        expect(f.service.deletionApproved(f.request, 'subject')).toBe(false);
      } else {
        await expect(completed).rejects.toBeInstanceOf(ForbiddenException);
        expect(f.users.upsertOidcUser).not.toHaveBeenCalled();
        expect(
          f.setCookie.mock.calls.some(([name]) => name === 'taxi_delete'),
        ).toBe(false);
      }
    },
  );

  it('rejects account actions completed with another provider identity', async () => {
    const f = fixture();
    const url = new URL(
      f.service.getLoginURL(f.request, f.reply, 'en', {
        action: 'profile',
        subject: 'subject',
      }),
    );
    f.request.cookies.taxi_oidc = f.setCookie.mock.calls[0][1];
    fetchMock
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(
        Response.json({ sub: 'different-account', email: 'other@example.com' }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(
      f.service.completeLogin(
        f.request,
        f.reply,
        'code',
        url.searchParams.get('state')!,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(f.users.upsertOidcUser).not.toHaveBeenCalled();
  });

  it.each(['wrong-state', 'expired', 'tampered', 'wrong-issuer'])(
    'rejects an invalid OIDC callback: %s',
    async (failure) => {
      const f = fixture();
      f.request.cookies.taxi_oidc =
        failure === 'tampered'
          ? 'invalid'
          : f.crypto.encrypt(
              JSON.stringify({
                state: 'expected',
                verifier: 'verifier',
                expiresAt: f.now + (failure === 'expired' ? -1 : 60_000),
              }),
              'oidc-attempt',
            );
      await expect(
        f.service.completeLogin(
          f.request,
          f.reply,
          'code',
          failure === 'wrong-state' ? 'other' : 'expected',
          failure === 'wrong-issuer' ? 'http://evil.test' : undefined,
        ),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(f.insert).not.toHaveBeenCalled();
    },
  );
});
