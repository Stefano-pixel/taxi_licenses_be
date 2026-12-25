import {
  Controller,
  Body,
  Delete,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AuthService } from './auth.service';
import { EmailVerificationRequiredException } from '../users/users.service';
import type { AuthenticatedRequest } from './auth.types';
import { BffAuthGuard } from './guards/bff-auth.guard';
import { AccountDeletionService } from './account-deletion.service';
import { AccountActionDto, DeleteAccountDto } from './dto/account-action.dto';

@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly authService: AuthService,
    private readonly config: ConfigService,
    private readonly accountDeletion: AccountDeletionService,
  ) {}

  @Get('account')
  @UseGuards(BffAuthGuard)
  account(@Req() req: AuthenticatedRequest) {
    return {
      deletionAvailable: this.accountDeletion.available,
      deletionApproved: this.authService.deletionApproved(
        req,
        req.user.keycloakSubject,
      ),
    };
  }

  @Post('account/action')
  @UseGuards(BffAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  accountAction(
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: FastifyReply,
    @Body() dto: AccountActionDto,
  ) {
    return {
      loginUrl: this.authService.getLoginURL(req, res, dto.locale, {
        action: dto.action,
        subject: req.user.keycloakSubject,
      }),
    };
  }

  @Delete('account')
  @UseGuards(BffAuthGuard)
  @HttpCode(HttpStatus.ACCEPTED)
  async deleteAccount(
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: FastifyReply,
    @Body() dto: DeleteAccountDto,
  ) {
    if (
      dto.confirmation !== 'DELETE' ||
      !this.authService.deletionApproved(req, req.user.keycloakSubject)
    ) {
      throw new ForbiddenException(
        'Please sign in again before deleting your account',
      );
    }
    await this.accountDeletion.request(req.user);
    this.authService.clearAccountCookies(res);
    return { status: 'deletion_requested' };
  }

  @Get('me')
  @UseGuards(BffAuthGuard)
  @Header('Cache-Control', 'no-store')
  me(@Req() req: AuthenticatedRequest) {
    const { id, email, firstName, lastName } = req.user;
    return {
      user: { id, email, firstName, lastName },
      csrfToken: req.authSession.csrfToken,
    };
  }

  @Get('login')
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  login(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) res: FastifyReply,
    @Query('locale') locale?: string,
  ) {
    return { loginUrl: this.authService.getLoginURL(req, res, locale) };
  }

  @Get('oidc/redirect')
  @Header('Cache-Control', 'no-store')
  async handleKeycloakRedirect(
    @Req() req: FastifyRequest,
    @Res() res: FastifyReply,
    @Query('code') code?: string,
    @Query('state') state?: string,
    @Query('iss') issuer?: string,
  ) {
    const callback = `${this.config.getOrThrow<string>('auth.frontendOrigin')}/auth/callback`;
    res.header('Cache-Control', 'no-store');
    res.header('Referrer-Policy', 'no-referrer');
    try {
      const authService: AuthService = this.authService;
      await authService.completeLogin(req, res, code, state, issuer);
      return res.redirect(callback, HttpStatus.FOUND);
    } catch (error: unknown) {
      if (error instanceof EmailVerificationRequiredException) {
        return res.redirect(
          `${callback}?error=email_verification_required`,
          HttpStatus.FOUND,
        );
      }
      // Do not leak provider responses, codes, tokens or personal data in logs.
      this.logger.warn('OIDC callback failed');
      return res.redirect(`${callback}?error=login_failed`, HttpStatus.FOUND);
    }
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async logout(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    await this.authService.logout(req, res);
    return { success: true };
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async logoutAll(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    await this.authService.logout(req, res, true);
    return { success: true };
  }
}
