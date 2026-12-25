import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Throttle } from '@nestjs/throttler';
import { BffAuthGuard } from '../auth/guards/bff-auth.guard';
import { AuthService } from '../auth/auth.service';
import { LicensesService } from './licenses.service';
import { CreateLicenseDto } from './dto/create-license.dto';
import { UpdateLicenseDto } from './dto/update-license.dto';
import { ListLicensesQueryDto } from './dto/list-licenses-query.dto';
import { PhotoQueryDto } from './dto/photo-query.dto';
import { LanguageQuery } from '../taxi-bases/locations.controller';

type UserRequest = FastifyRequest & { user: { id: string } };

@Controller('licenses')
export class LicensesController {
  constructor(
    private readonly licensesService: LicensesService,
    private readonly authService: AuthService,
  ) {}

  @Post()
  @UseGuards(BffAuthGuard)
  create(@Body() dto: CreateLicenseDto, @Req() req: UserRequest) {
    return this.licensesService.create(dto, req.user.id);
  }

  @Get()
  async findAll(
    @Query() query: ListLicensesQueryDto,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    // Public browsing needs no session; requesting private listings must authenticate.
    const userId =
      query.mine === 'true'
        ? (await this.authService.authenticate(req, res)).user.id
        : undefined;
    if (userId) res.header('Cache-Control', 'no-store');
    return this.licensesService.findAll(query, userId);
  }

  @Get(':id')
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: LanguageQuery,
  ) {
    return this.licensesService.findOne(id, query.lang);
  }

  @Patch(':id')
  @UseGuards(BffAuthGuard)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateLicenseDto,
    @Req() req: UserRequest,
  ) {
    return this.licensesService.update(id, dto, req.user.id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(BffAuthGuard)
  remove(@Param('id', ParseUUIDPipe) id: string, @Req() req: UserRequest) {
    return this.licensesService.remove(id, req.user.id);
  }

  @Put(':id/vehicles/:vehicleId/photo')
  @UseGuards(BffAuthGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  putPhoto(
    @Query() query: PhotoQueryDto,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('vehicleId', ParseUUIDPipe) vehicleId: string,
    @Req() req: UserRequest,
  ) {
    return this.licensesService.putPhoto(
      id,
      vehicleId,
      req.user.id,
      req.body,
      ...(query.slot === undefined ? [] : [query.slot]),
    );
  }

  @Delete(':id/vehicles/:vehicleId/photo')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(BffAuthGuard)
  removePhoto(
    @Query() query: PhotoQueryDto,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('vehicleId', ParseUUIDPipe) vehicleId: string,
    @Req() req: UserRequest,
  ) {
    return this.licensesService.removePhoto(
      id,
      vehicleId,
      req.user.id,
      ...(query.slot === undefined ? [] : [query.slot]),
    );
  }

  @Get(':id/vehicles/:vehicleId/photo')
  async getPhoto(
    @Query() query: PhotoQueryDto,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('vehicleId', ParseUUIDPipe) vehicleId: string,
    @Req() req: FastifyRequest,
    @Res() res: FastifyReply,
  ) {
    const photo = await this.licensesService.getPhoto(
      id,
      vehicleId,
      ...(query.slot === undefined ? [] : [query.slot]),
    );
    const etag = `"${photo.hash}"`;
    res
      .header('ETag', etag)
      .header('Cache-Control', 'public, no-cache')
      .header('X-Content-Type-Options', 'nosniff');
    if (req.headers['if-none-match'] === etag) return res.status(304).send();
    return res.type('image/webp').send(photo.data);
  }
}
