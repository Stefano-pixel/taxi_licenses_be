import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RefreshDto } from './dto/refresh.dto';
import { UserRegisterDto } from './dto/user-register.dto';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly configService: ConfigService,
  ) {}

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    await this.authService.logout(req, res);
    return { success: true };
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  async logoutAll(
    @Req() req: FastifyRequest & { user?: { id: string } },
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    await this.authService.logoutAll(req.user!.id, res);
    return { success: true };
  }

  @Post('register')
  @UseGuards(JwtAuthGuard)
  async register(@Req() req: { user: UserRegisterDto }) {
    const user = await this.authService.register(req.user);
    return { success: true, data: { user } };
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  me(@Req() req: FastifyRequest) {
    return {
      success: true,
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
      data: { user: (req as any).user },
    };
  }

  @Get('login')
  login(@Res({ passthrough: true }) res: FastifyReply) {
    // we need to pass the response because the service has to write the OIDC state cookie too
    const loginUrl = this.authService.getLoginURL(res);
    return {
      success: true,
      data: { loginUrl },
    };
  }

  @Get('oidc/redirect')
  async handleKeycloakRedirect(
    @Req() req: FastifyRequest,
    @Res() res: FastifyReply,
    @Query('code') code: string,
    @Query('state') state: string,
  ) {
    const frontendOrigin = this.configService.getOrThrow<string>(
      'auth.frontendOrigin',
    );

    this.authService.validateOidcState(req, res, state);

    await this.authService.exchangeAuthorizationCode(req, res, code);

    return res.status(302).redirect(`${frontendOrigin}/auth/callback`);
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) res: FastifyReply,
    // kept for consistent validation; cookie carries the real token
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    @Body() _dto: RefreshDto,
  ) {
    const { accessToken, expiresIn, refreshExpiresIn, tokenType, scope } =
      await this.authService.refresh(req, res);
    return {
      success: true,
      data: { accessToken, expiresIn, refreshExpiresIn, tokenType, scope },
    };
  }
}
