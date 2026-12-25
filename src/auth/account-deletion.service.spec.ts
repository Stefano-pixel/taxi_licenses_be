import { ConfigService } from '@nestjs/config';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { SessionCrypto } from './session-crypto';
import { AccountDeletionService } from './account-deletion.service';

describe('Account deletion worker', () => {
  const config = new ConfigService({
    auth: {
      session: { encryptionKey: Buffer.alloc(32, 4).toString('base64') },
      keycloak: {
        keycloakBaseUrl: 'https://identity.test',
        realm: 'taxi',
        accountClientId: 'worker',
        accountClientSecret: 'secret',
      },
    },
  });
  const crypto = new SessionCrypto(config);
  const subjectHash = crypto.hash('subject');
  const pending = {
    subjectHash,
    subjectEncrypted: crypto.encrypt('subject', `delete:${subjectHash}`),
    completedAt: null,
  };
  let fetchMock: jest.SpiedFunction<typeof fetch>;
  beforeEach(() => {
    fetchMock = jest.spyOn(globalThis, 'fetch');
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  function fixture() {
    const update = jest.fn().mockResolvedValue(undefined);
    const save = jest.fn().mockResolvedValue(undefined);
    const remove = jest.fn().mockResolvedValue(undefined);
    const tx = {
      execute: jest.fn(),
      insert: () => ({ values: () => ({ onConflictDoNothing: save }) }),
      delete: () => ({ where: remove }),
    };
    const transaction = jest.fn(async (run: (t: typeof tx) => Promise<void>) =>
      run(tx),
    );
    const db = {
      transaction,
      select: () => ({
        from: () => ({
          where: () => ({ limit: () => Promise.resolve([pending]) }),
        }),
      }),
      update: () => ({
        set: update.mockImplementation(() => ({
          where: () => Promise.resolve(),
        })),
      }),
    };
    return {
      service: new AccountDeletionService(
        { db } as unknown as DatabaseService,
        config,
        crypto,
      ),
      transaction,
      update,
      save,
      remove,
    };
  }

  it.each([204, 404])(
    'finishes retries with status %s and erases the encrypted identity',
    async (status) => {
      const f = fixture();
      fetchMock
        .mockResolvedValueOnce(Response.json({ access_token: 'admin-token' }))
        .mockResolvedValueOnce(new Response(null, { status }));
      await f.service.processPending();
      expect(fetchMock.mock.calls[1][0]).toBe(
        'https://identity.test/admin/realms/taxi/users/subject',
      );
      expect(fetchMock.mock.calls[1][1]?.method).toBe('DELETE');
      expect(f.update).toHaveBeenCalledWith(
        expect.objectContaining({ subjectEncrypted: null }),
      );
      expect(f.update).toHaveBeenCalledWith(
        expect.objectContaining({ completedAt: expect.any(Date) as Date }),
      );
    },
  );

  it('keeps the durable job on provider failure and retries successfully', async () => {
    const f = fixture();
    fetchMock
      .mockResolvedValueOnce(Response.json({ access_token: 'admin-token' }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    await f.service.processPending();
    expect(f.update).not.toHaveBeenCalled();
    fetchMock
      .mockResolvedValueOnce(Response.json({ access_token: 'admin-token' }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    await f.service.processPending();
    expect(f.update).toHaveBeenCalledTimes(1);
  });

  it('does not remove local data when provider credentials or permissions fail', async () => {
    const f = fixture();
    fetchMock
      .mockResolvedValueOnce(Response.json({ access_token: 'admin-token' }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    await expect(
      f.service.request({
        id: 'id',
        keycloakSubject: 'subject',
        email: 'a@b.test',
        firstName: null,
        lastName: null,
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(f.transaction).not.toHaveBeenCalled();
  });

  it('records a durable job and removes the account in the same transaction', async () => {
    const f = fixture();
    jest.spyOn(f.service, 'processPending').mockResolvedValue(undefined);
    fetchMock
      .mockResolvedValueOnce(Response.json({ access_token: 'admin-token' }))
      .mockResolvedValueOnce(Response.json({ id: 'subject' }));
    await f.service.request({
      id: 'id',
      keycloakSubject: 'subject',
      email: 'a@b.test',
      firstName: null,
      lastName: null,
    });
    expect(f.transaction).toHaveBeenCalledTimes(1);
    expect(f.save).toHaveBeenCalledTimes(1);
    expect(f.remove).toHaveBeenCalledTimes(1);
    expect(f.save.mock.invocationCallOrder[0]).toBeLessThan(
      f.remove.mock.invocationCallOrder[0],
    );
  });
});
