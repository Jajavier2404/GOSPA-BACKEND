# La Gospa Mater API

The API serves the public product catalog and protects administrator endpoints. It requires Node.js 24 or newer.

## Local setup

1. Run `npm install`.
2. Create a `.env` file with `PORT=3000`, `NODE_ENV=development`, `ADMIN_USERNAME=admin`, `WEB_ORIGIN=http://localhost:5173`, and `DATA_FILE=./data/products.json`.
3. Run `npm run admin:hash` in an interactive terminal. The password is entered without terminal echo. Put the printed `ADMIN_PASSWORD_HASH` value in `.env`; the plaintext password is never saved by the repository.
4. Run `npm run admin:secret` and put the printed `ADMIN_SESSION_SECRET` value in `.env`.
5. Start the API with `npm run dev`.

The server refuses to start without a valid scrypt password hash and a session secret of at least 32 bytes. Do not commit `.env` or put either secret in the frontend.

## Database

The catalog lives in **Postgres**. It is the only engine: the products and the categories are data, and adding a product is a data operation, never a code change. The persistence port (`src/catalog/product-store.ts`) is the only contract the HTTP layer knows.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Pooled connection used by the application. On Neon this is the hostname ending in `-pooler`. |
| `DATABASE_URL_UNPOOLED` | Direct connection used for schema migrations. On Neon this is the hostname without `-pooler`. |
| `DATABASE_POOL_MAX` | Optional. Maximum pooled connections, 10 by default, capped at 50. |

`DATABASE_URL` is required: the service refuses to start without it.

- The pending migrations run on boot, before the first request.
- Migrations are versioned SQL files in `src/products/migrations`. Each one runs inside a transaction together with its `schema_migrations` row, and re-running is safe.
- The pooled connection cannot carry startup parameters such as `search_path`, so migrations always use the direct connection.

```bash
npm run db:migrate   # applies the pending migrations
```

### The tables

- `categories` — the categories of the store: name, slug, position, and whether they are visible. The storefront menu is built from the visible ones, so a new category appears without touching the code.
- `products` — every piece: it points at one category and keeps its own name, description, colors, price, image, and visibility.

A product is never deleted from the catalog; hiding it takes it out of the storefront while the record stays.

### Local Postgres

Point the service at any local Postgres to work offline. Create a database and a role, then put the connection string in `.env`:

```bash
createdb gospa
psql -c "CREATE ROLE gospa LOGIN PASSWORD 'a-local-password'"
psql -c "GRANT ALL PRIVILEGES ON DATABASE gospa TO gospa"
```

```env
DATABASE_URL=postgresql://gospa:a-local-password@localhost:5432/gospa
DATABASE_URL_UNPOOLED=postgresql://gospa:a-local-password@localhost:5432/gospa
```

Then run `npm run db:migrate` once and `npm run dev`.

### Neon

The project is linked to Neon through the tracked `neon.ts` policy; `.neon` holds the local project pointer and is ignored by Git.

```bash
npm i -g neon@latest
neon init -y --org-id <org-id> --project-id <project-id> --branch production --services postgres
neon deploy          # applies neon.ts and pulls the connection strings into .env
```

`neon deploy` writes `DATABASE_URL` (pooled) and `DATABASE_URL_UNPOOLED` (direct) into `.env`. Copy them into the hosting provider's environment settings; never commit them.

### Catalog tests

The Postgres integration test needs a throwaway database and is skipped otherwise:

```bash
POSTGRES_TEST_DATABASE_URL=postgresql://gospa:a-local-password@localhost:5432/gospa_test npm test
```

The test creates and drops its own schema, so it never touches the development data.

## Deploying to Cloudflare Workers

The API runs on Cloudflare Workers. The Worker keeps the same Express application and the same rules; only the database driver and the state that must survive between requests change.

### What the Worker needs

| Setting | Where | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Secret | The pooled Neon connection. |
| `ADMIN_PASSWORD_HASH` | Secret | The administrator password, hashed with scrypt. |
| `ADMIN_SESSION_SECRET` | Secret | At least 32 bytes; it signs the session cookie. |
| `B2_KEY_ID`, `B2_APPLICATION_KEY`, `B2_BUCKET_ID`, `B2_BUCKET_NAME` | Secrets | The image bucket. Optional. |
| `WEB_ORIGIN` | Variable | The origins allowed to call the API, separated by commas. |
| `SESSION_SAME_SITE` | Variable | `none` while the storefront is on another domain. |
| `CLIENT_ADDRESS_HEADER` | Variable | `CF-Connecting-IP`, the header Cloudflare adds with the address of the visitor. |
| `NODE_ENV` | Variable | `production`, so the session cookie is always `Secure`. |

The variables live in `wrangler.jsonc`. `WEB_ORIGIN` is the comma-separated allowlist of exact storefront origins; keep each deployed storefront domain there, or set the same value in the Cloudflare dashboard to override it.

Add the secrets once, from a terminal with the Cloudflare credentials logged in:

```bash
npx wrangler secret put DATABASE_URL
npx wrangler secret put ADMIN_PASSWORD_HASH
npx wrangler secret put ADMIN_SESSION_SECRET
```

The secrets never reach the browser: only the public origin of the API travels to the storefront, in `VITE_API_URL`.

### Workers Builds

| Field | Value |
| --- | --- |
| Build command | `npm install && npm run build` |
| Deploy command | `npx wrangler deploy` |

`npm run build` type-checks the code and bundles the Worker without uploading it, so a broken build never reaches production.

### The sessions and the rate limiter

A Worker runs many isolated instances that share nothing but the database. The administrator sessions and the sign-in attempts therefore live in Postgres, in the `admin_sessions` and `login_attempts` tables: a sign-in works from any instance and a sign-out revokes the session everywhere. The Node server uses the same tables.

### The password check

Verifying the scrypt hash of the administrator password costs about 30 ms of CPU, and the Workers Free plan allows 10 ms per request. The check therefore happens in a **Durable Object** (`src/auth/password-object.ts`), which has its own CPU budget: the request that carries the password stays cheap, and the password never leaves Cloudflare. The Durable Object is declared in `wrangler.jsonc` and its migration is applied by `wrangler deploy`.

The Node server has no such limit, so it verifies the password in place. Both runtimes share the same `PasswordVerifier` contract.

### The plan

Everything above fits the **Workers Free** plan: the storefront, the catalog, the images, and the administrator panel. The paid plan is only needed if the catalog ever grows enough to want more CPU per request.

### Running the Worker locally

`npm run dev:worker` starts the Worker in the local runtime with the variables of `.dev.vars` (never committed). The migrations still run from Node: `npm run db:migrate`.

## Product image uploads

Image uploads are optional. Without storage settings, administrators can continue to paste an HTTPS image URL. To enable uploads:

1. Create a Backblaze B2 bucket and give the application key the `writeFiles`, `readFiles`, and `listFiles` capabilities for that bucket.
2. Allow public reads on the bucket. The storefront serves these pictures to visitors, so a private bucket answers 404 for them.
3. Add `B2_KEY_ID`, `B2_APPLICATION_KEY`, `B2_BUCKET_ID`, and `B2_BUCKET_NAME` to the backend `.env`. Configure all four together. The application key is a server-side secret: never put it in the frontend, send it in chat, or commit it.
4. Restart the API. In `/admin`, choose a JPG, PNG, or WebP image; after upload, save the product to apply its public image URL.

The API accepts uploads only from an authenticated administrator and never proxies provider error details to the browser. Uploading a replacement creates a new object; remove unused objects from the Backblaze console when appropriate. Backblaze B2 is not required for local startup or URL-based images.

## Architecture

The service is a single monolith. There is one folder per thing the business does, and inside each folder the routes and the rules live together.

```
src/
  server.ts          starts the Node service: configuration, catalog, HTTP server
  worker.ts          starts the Cloudflare Worker: the same app, the Neon HTTP driver
  app.ts             the Express app: shared middleware and the three routers
  config.ts          reads the environment
  database.ts        the database port: the Node pool and the Neon HTTP driver
  middleware.ts      security headers, CORS, origin and session guards
  security.ts        password hashing and session tokens
  products/          the product catalog: read, create, update, hide
    routes.ts        the public and administrator catalog endpoints
    service.ts       the rules: validation, unique slugs, sample products
    postgres-store.ts  reading and writing products through the database port
    store.ts         opens the catalog on Node: pool, migrations, samples
    postgres.ts      the connection pool and the migration runner
    migrations/      the schema changes, one file per version
  auth/              the administrator sign-in
    routes.ts        sign in, check the session, sign out
    service.ts       sessions, cookies, and the sign-in rate limit
    postgres.ts      sessions and attempts kept in Postgres, for many instances
    password.ts      the password check, as a contract
    password-object.ts  the Durable Object that runs the scrypt check
  images/            the product pictures
    routes.ts        the upload endpoint
    storage.ts       the Backblaze B2 bucket
```

**Where to change what**

| I want to… | Go to |
| --- | --- |
| add or change a product field | `products/service.ts` for the rules and `products/migrations/` for the schema |
| change what the catalog endpoint returns | `products/routes.ts` |
| change how products are stored | `products/store.ts` |
| change the sign-in behavior | `auth/routes.ts` and `auth/service.ts` |
| change the image upload rules | `images/` |
| add a new environment variable | `config.ts` |

## API

- `GET /api/health`
- `GET /api/categories` — the visible categories, in menu order
- `GET /api/products` — active catalog
- `GET /api/products/:slug` — active product detail
- `POST /api/admin/login`
- `GET /api/admin/session`
- `POST /api/admin/logout`
- `GET /api/admin/categories`
- `POST /api/admin/categories`
- `PUT /api/admin/categories/:id`
- `GET /api/admin/products`
- `POST /api/admin/products`
- `PUT /api/admin/products/:id`
- `POST /api/admin/product-images` — authenticated JPG, PNG, or WebP upload; returns its public URL

Admin mutations require a valid administrator session cookie and an allowed `Origin`. Products are deactivated rather than permanently deleted so the owner can hide an item without losing its data.

The five starter items are explicitly illustrative. They contain no confirmed prices or product photos.

## Storage boundary

The Postgres catalog is the system of record: the catalog and its categories survive restarts and redeployments, and more than one API instance can serve them. The file store that used to back a local run without a database was removed, so there is a single source of truth and no risk of the two drifting apart.

The administrator sessions and the sign-in rate limiter live in Postgres too, in the `admin_sessions` and `login_attempts` tables. A deployment with many instances (a Cloudflare Worker) therefore shares them: a sign-in works from any instance and a sign-out revokes the session everywhere.
