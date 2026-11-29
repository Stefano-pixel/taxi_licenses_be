import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { AuthService } from '../auth.service';
import type { AuthenticatedRequest } from '../auth.types';

@Injectable()
export class BffAuthGuard implements CanActivate {
  constructor(private readonly authService: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const request = http.getRequest<AuthenticatedRequest>();
    const response = http.getResponse<FastifyReply>();
    const mutation = !['GET', 'HEAD', 'OPTIONS'].includes(
      request.method.toUpperCase(),
    );
    if (mutation) this.authService.validateOrigin(request);
    const session = await this.authService.authenticate(request, response);
    if (mutation) this.authService.validateCsrf(request, session.csrfToken);
    request.user = session.user;
    request.authSession = session;
    response.header('Cache-Control', 'no-store');
    return true;
  }
}
