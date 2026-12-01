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

## Product image uploads

Image uploads are optional. Without storage settings, administrators can continue to paste an HTTPS image URL. To enable uploads:

1. Create a Supabase Storage bucket named `product-images` and make it public so storefront visitors can view catalog photos.
2. Restrict the bucket to `image/jpeg`, `image/png`, and `image/webp` files with a maximum size of 5 MB. The API also validates the image signature and size.
3. Add `SUPABASE_URL`, `SUPABASE_STORAGE_BUCKET=product-images`, and `SUPABASE_SERVICE_ROLE_KEY` to the backend `.env`. Configure all three together. Use the server-side service-role key from Supabase; never put it in the frontend, send it in chat, or commit it.
4. Restart the API. In `/admin`, choose a JPG, PNG, or WebP image; after upload, save the product to apply its public image URL.

The API accepts uploads only from an authenticated administrator and never proxies provider error details to the browser. Uploading a replacement creates a new object; remove unused objects from the Supabase dashboard when appropriate. Supabase Storage is not required for local startup or URL-based images.

## Architecture

The service is a single monolith. There is one folder per thing the business does, and inside each folder the routes and the rules live together.

```
src/
  server.ts          starts the service: configuration, catalog, HTTP server
  app.ts             the Express app: shared middleware and the three routers
  config.ts          reads the environment
  middleware.ts      security headers, CORS, origin and session guards
  security.ts        password hashing and session tokens
  products/          the product catalog: read, create, update, hide
    routes.ts        the public and administrator catalog endpoints
    service.ts       the rules: validation, unique slugs, sample products
    store.ts         reading and writing products (Postgres, or a local file)
    postgres.ts      the connection pool and the migration runner
    migrations/      the schema changes, one file per version
  auth/              the administrator sign-in
    routes.ts        sign in, check the session, sign out
    service.ts       sessions, cookies, and the sign-in rate limit
  images/            the product pictures
    routes.ts        the upload endpoint
    storage.ts       the Supabase Storage bucket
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

Administrator sessions and the sign-in rate limiter are still held in the process memory. With a single API instance that is fine; with several instances, replace them with a shared store before scaling out.
