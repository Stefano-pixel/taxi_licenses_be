import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { AuthService } from '../auth.service';
import type { AuthenticatedRequest, AuthSession } from '../auth.types';
import { BffAuthGuard } from './bff-auth.guard';

describe('BffAuthGuard', () => {
  const session: AuthSession = {
    id: 'session-id',
    csrfToken: 'csrf-token',
    user: {
      id: 'user-id',
      email: 'owner@example.com',
      firstName: null,
      lastName: null,
      keycloakSubject: 'subject',
    },
  };
  const auth = {
    authenticate: jest.fn<Promise<AuthSession>, unknown[]>(),
    validateOrigin: jest.fn(),
    validateCsrf: jest.fn(),
  };
  const guard = new BffAuthGuard(auth as unknown as AuthService);

  function context(method: string) {
    const request = { method } as AuthenticatedRequest;
    const header = jest.fn();
    const reply = { header } as unknown as FastifyReply;
    const execution = {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => reply,
      }),
    } as ExecutionContext;
    return { request, header, execution };
  }

  beforeEach(() => {
    jest.resetAllMocks();
    auth.authenticate.mockResolvedValue(session);
  });

  it('attaches only the authenticated session to read requests', async () => {
    const { request, header, execution } = context('GET');
    await expect(guard.canActivate(execution)).resolves.toBe(true);
    expect(auth.validateOrigin).not.toHaveBeenCalled();
    expect(auth.validateCsrf).not.toHaveBeenCalled();
    expect(request.user).toEqual(session.user);
    expect(header).toHaveBeenCalledWith('Cache-Control', 'no-store');
  });

  it.each(['POST', 'PATCH', 'DELETE'])(
    'requires origin and session-bound CSRF for %s',
    async (method) => {
      const { request, execution } = context(method);
      await expect(guard.canActivate(execution)).resolves.toBe(true);
      expect(auth.validateOrigin).toHaveBeenCalledWith(request);
      expect(auth.validateCsrf).toHaveBeenCalledWith(
        request,
        session.csrfToken,
      );
    },
  );

  it('rejects a foreign origin before accessing or renewing a session', async () => {
    auth.validateOrigin.mockImplementation(() => {
      throw new ForbiddenException();
    });
    await expect(
      guard.canActivate(context('PATCH').execution),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(auth.authenticate).not.toHaveBeenCalled();
  });

  it('does not authorize a mutation with a mismatched CSRF token', async () => {
    auth.validateCsrf.mockImplementation(() => {
      throw new ForbiddenException();
    });
    const { request, execution } = context('POST');
    await expect(guard.canActivate(execution)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(request.user).toBeUndefined();
  });
});
