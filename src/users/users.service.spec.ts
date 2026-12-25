import { ConflictException, ForbiddenException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import type { User } from '../database/schema';
import { UsersService, type OidcIdentity } from './users.service';

describe('UsersService OIDC account linking', () => {
  const identity: OidcIdentity = {
    subject: 'keycloak-subject',
    email: 'Owner@Example.com',
    emailVerified: true,
    firstName: 'Owner',
    lastName: null,
  };
  const legacy: User = {
    id: 'local-user',
    email: 'owner@example.com',
    keycloakSubject: null,
    firstName: null,
    lastName: null,
    phoneNumber: null,
    createdAt: null,
    updatedAt: null,
  };

  function fixture(existing: User | null, emailMatches: User[]) {
    const results = jest
      .fn<Promise<User[]>, []>()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(existing ? [existing] : [])
      .mockResolvedValueOnce(emailMatches);
    const set = jest.fn((profile: Partial<User>) => ({
      where: () => ({
        returning: () =>
          Promise.resolve([{ ...(existing ?? legacy), ...profile }]),
      }),
    }));
    const values = jest.fn((profile: Partial<User>) => ({
      onConflictDoNothing: () => ({
        returning: () => Promise.resolve([{ ...legacy, ...profile }]),
      }),
    }));
    const tx = {
      execute: jest.fn().mockResolvedValue(undefined),
      select: () => ({ from: () => ({ where: () => ({ limit: results }) }) }),
      update: () => ({ set }),
      insert: () => ({ values }),
    };
    const db = {
      transaction: (run: (transaction: typeof tx) => Promise<User>) => run(tx),
    };
    return {
      service: new UsersService({ db } as unknown as DatabaseService),
      set,
      values,
    };
  }

  it('updates an already-linked account by immutable provider subject without creating another user', async () => {
    const existing = { ...legacy, keycloakSubject: identity.subject };
    const f = fixture(existing, [existing]);
    const user = await f.service.upsertOidcUser(identity);
    expect(user.id).toBe(existing.id);
    expect(f.set).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'owner@example.com',
        firstName: 'Owner',
      }),
    );
    expect(f.values).not.toHaveBeenCalled();
  });

  it('links a pre-BFF account only after the provider verifies its email', async () => {
    const f = fixture(null, [legacy]);
    await expect(
      f.service.upsertOidcUser({ ...identity, emailVerified: false }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(f.set).not.toHaveBeenCalled();
    expect(f.values).not.toHaveBeenCalled();
  });

  it('preserves the local id and ownership when linking a verified legacy account', async () => {
    const f = fixture(null, [legacy]);
    const linked = await f.service.upsertOidcUser(identity);
    expect(linked.id).toBe(legacy.id);
    expect(linked.keycloakSubject).toBe(identity.subject);
    expect(f.values).not.toHaveBeenCalled();
  });

  it('never claims an account linked to another subject based on matching email', async () => {
    const f = fixture(null, [
      { ...legacy, keycloakSubject: 'another-subject' },
    ]);
    await expect(f.service.upsertOidcUser(identity)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(f.set).not.toHaveBeenCalled();
    expect(f.values).not.toHaveBeenCalled();
  });

  it('rejects ambiguous legacy emails instead of selecting an arbitrary owner', async () => {
    const f = fixture(null, [
      legacy,
      { ...legacy, id: 'other-user', email: 'Owner@example.com' },
    ]);
    await expect(f.service.upsertOidcUser(identity)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(f.set).not.toHaveBeenCalled();
  });

  it('creates a new account once with a normalized email and provider subject', async () => {
    const f = fixture(null, []);
    const created = await f.service.upsertOidcUser(identity);
    expect(created.keycloakSubject).toBe(identity.subject);
    expect(created.email).toBe('owner@example.com');
    expect(f.set).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'allows unverified email for new and subject-linked accounts: %s',
    async (exists) => {
      const existing = { ...legacy, keycloakSubject: identity.subject };
      const f = fixture(exists ? existing : null, exists ? [existing] : []);
      const user = await f.service.upsertOidcUser({
        ...identity,
        emailVerified: false,
      });
      expect(user.keycloakSubject).toBe(identity.subject);
      if (exists) {
        expect(f.set).toHaveBeenCalled();
        expect(f.values).not.toHaveBeenCalled();
      } else {
        expect(f.values).toHaveBeenCalled();
        expect(f.set).not.toHaveBeenCalled();
      }
    },
  );
});
