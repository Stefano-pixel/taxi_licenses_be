<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

Taxi Licenses Backend API built with NestJS and Drizzle ORM. This API provides CRUD operations for managing taxi licenses.

## Project setup

```bash
$ npm install
```

## Database Setup

1. Make sure you have PostgreSQL installed and running.

2. Create a `.env` file in the root directory with the following variables:
```env
DB_HOST=localhost
DB_PORT=5432
DB_USER=postgres
DB_PASSWORD=postgres
DB_NAME=taxi_licenses
PORT=3000
```

3. Create the database:
```bash
createdb taxi_licenses
```

4. Generate and run migrations:
```bash
# Generate migration files
npm run db:generate

# Push schema to database (or use migrations)
npm run db:push
```

Alternatively, you can use Drizzle Studio to manage your database:
```bash
npm run db:studio
```

## Compile and run the project

```bash
# development
$ npm run start

# watch mode
$ npm run start:dev

# production mode
$ npm run start:prod
```

## API Endpoints

The API provides the following endpoints for managing taxi licenses:

- `POST /licenses` - Create a new license
- `GET /licenses` - Get all licenses
- `GET /licenses/:id` - Get a specific license by ID
- `PATCH /licenses/:id` - Update a license
- `DELETE /licenses/:id` - Delete a license

## Auth (production-ready for React SPA)

This backend includes an `AuthModule` + `UsersModule` using **Passport JWT (RS256)**.

- **Access token**: short-lived (default **15 minutes**) returned in JSON (store in memory in the SPA).
- **Refresh token**: long-lived (default **30 days**) stored **only** in an **HttpOnly** cookie with rotation + reuse detection.
- **CSRF protection for refresh**: double-submit token (a non-HttpOnly `csrf_token` cookie) + require `X-CSRF-Token` header match.
- **Login brute-force protection**: rate limited with `@nestjs/throttler` on `POST /auth/login`.

### Generate RS256 keys

Using OpenSSL:

```bash
openssl genrsa -out jwtRS256.key 2048
openssl rsa -in jwtRS256.key -pubout -out jwtRS256.key.pub
```

### Required env vars

Add these to `.env` (example):

```env
# DB
DB_HOST=localhost
DB_PORT=5432
DB_USER=postgres
DB_PASSWORD=postgres
DB_NAME=taxi_licenses
PORT=3000

# CORS
FRONTEND_ORIGIN=http://localhost:5173

# JWT (RS256) - paste PEMs with \n escapes (the app converts \\n -> newlines)
JWT_ISSUER=taxi-licenses-api
JWT_AUDIENCE=taxi-licenses-spa
JWT_PRIVATE_KEY=-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n
JWT_PUBLIC_KEY=-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----\n

# Cookies
NODE_ENV=development
AUTH_COOKIE_SECURE=false
AUTH_COOKIE_SAMESITE=lax
AUTH_REFRESH_COOKIE_PATH=/auth
```

### SPA usage (fetch examples)

All requests that need cookies must use `credentials: "include"`.

**Login**

```ts
const res = await fetch("http://localhost:3000/auth/login", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  credentials: "include",
  body: JSON.stringify({ email, password }),
});
const { data } = await res.json();
// data.accessToken -> keep in memory
// data.csrfToken -> keep in memory OR read from csrf_token cookie
```

**Refresh access token**

```ts
const res = await fetch("http://localhost:3000/auth/refresh", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "X-CSRF-Token": csrfToken, // must match csrf_token cookie
  },
  credentials: "include",
  body: "{}",
});
const { data } = await res.json();
// data.accessToken -> replace in memory
```

**Call protected endpoint**

```ts
await fetch("http://localhost:3000/auth/me", {
  headers: { Authorization: `Bearer ${accessToken}` },
});
```

**Logout (single device)**

```ts
await fetch("http://localhost:3000/auth/logout", {
  method: "POST",
  credentials: "include",
});
```

### Example Request Bodies

**Create License:**
```json
{
  "licenseNumber": "TL-12345",
  "ownerName": "John Doe",
  "city": "New York",
  "status": "active",
  "issueDate": "2024-01-01",
  "expiryDate": "2025-01-01",
  "price": 5000.00,
  "description": "Taxi license for city center",
  "carImage": "https://example.com/car.jpg"
}
```

**Update License:**
```json
{
  "status": "inactive",
  "price": 5500.00
}
```

## Run tests

```bash
# unit tests
$ npm run test

# e2e tests
$ npm run test:e2e

# test coverage
$ npm run test:cov
```

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ npm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
