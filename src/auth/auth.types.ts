import type { FastifyRequest } from 'fastify';
import type { PublicUser } from '../users/users.service';

export type AuthenticatedUser = PublicUser & { keycloakSubject: string };

export type AuthSession = {
  id: string;
  user: AuthenticatedUser;
  csrfToken: string;
};

export type AuthenticatedRequest = FastifyRequest & {
  user: AuthenticatedUser;
  authSession: AuthSession;
};
