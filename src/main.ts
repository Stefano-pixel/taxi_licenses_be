import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyCors from '@fastify/cors';
import { config as loadEnvironment } from 'dotenv';
import type { FastifyInstance } from 'fastify';
import { AppModule } from './app.module';
import { trustedProxies } from './config/proxy.config';

export const MAX_JSON_BODY_BYTES = 256 * 1024;
export const MAX_IMAGE_BODY_BYTES = 5 * 1024 * 1024;

export function createHttpAdapter(): FastifyAdapter {
  // Load .env before configuring Fastify: ConfigService is not available yet.
  loadEnvironment({ quiet: true });
  return new FastifyAdapter({
    trustProxy: trustedProxies(),
    requestTimeout: 30_000,
    connectionTimeout: 30_000,
    bodyLimit: MAX_JSON_BODY_BYTES,
  });
}

/** Shared by the listening server and HTTP integration tests. */
export async function configureApp(app: NestFastifyApplication): Promise<void> {
  const config = app.get(ConfigService);
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  await app.register(fastifyCookie);
  await app.register(fastifyCors, {
    origin: config.getOrThrow<string>('auth.frontendOrigin'),
    credentials: true,
    allowedHeaders: ['Content-Type', 'X-CSRF-Token'],
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  const fastify: FastifyInstance = app.getHttpAdapter().getInstance();
  fastify.addContentTypeParser(
    ['image/jpeg', 'image/png', 'image/webp'],
    { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BODY_BYTES },
    (_request, body, done) => done(null, body),
  );
  fastify.addHook('onSend', (request, reply, _payload, done) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    // Authentication failures and redirects must not be cached either.
    const pathname = request.url.split('?', 1)[0];
    if (pathname === '/auth' || pathname.startsWith('/auth/')) {
      reply.header('Cache-Control', 'no-store');
      reply.header('Referrer-Policy', 'no-referrer');
    }
    done();
  });
}

export async function createApp(): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    createHttpAdapter(),
  );
  try {
    await configureApp(app);
    app.enableShutdownHooks();
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    return app;
  } catch (error) {
    await app.close();
    throw error;
  }
}

async function bootstrap(): Promise<void> {
  const app = await createApp();
  const config = app.get(ConfigService);
  await app.listen(
    config.get<number>('PORT') ?? 3000,
    config.get<string>('HOST') ?? '127.0.0.1',
  );
  Logger.log(`Application is running on: ${await app.getUrl()}`, 'Bootstrap');
}

if (require.main === module) {
  bootstrap().catch((error: unknown) => {
    Logger.error(error, undefined, 'Bootstrap');
    process.exitCode = 1;
  });
}
