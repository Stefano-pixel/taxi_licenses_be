import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';
import { ConfigService } from '@nestjs/config';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyCors from '@fastify/cors';

async function bootstrap() {
  const trustProxy = process.env.TRUST_PROXY === 'true';
  const adapter = new FastifyAdapter({
    trustProxy: trustProxy ? 1 : false,
  });

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    adapter,
  );
  const config = app.get(ConfigService);

  // Enable validation globally
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // Needed for HttpOnly refresh cookie parsing
  await app.register(fastifyCookie);

  // CORS suitable for a React SPA using cookies (credentials: "include")
  const frontendOrigin = config.get<string>('auth.frontendOrigin');
  await app.register(fastifyCors, {
    origin: frontendOrigin
      ? frontendOrigin.split(',').map((s) => s.trim())
      : [],
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token'],
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  await app.listen(process.env.PORT ?? 3000);
  console.log(
    `Application is running on: http://localhost:${process.env.PORT ?? 3000}`,
  );
}
void bootstrap();
