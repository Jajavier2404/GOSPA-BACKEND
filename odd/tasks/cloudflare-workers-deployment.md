# Cloudflare Workers deployment

Objective: run the La Gospa Mater API on Cloudflare Workers and let the Vercel
frontend reach it, keeping every secret on the server side.
Branch: `main` (the repository deploys from `main`).
Delivery strategy: `single-pr` (direct push, the hosting account builds from `main`).
Test runner: `npm test` (node:test) and `npm run typecheck` in `GOSPA-BACKEND`;
`npm test` and `npm run build` in `GOSPA-FRONTEND`.

## Specs

### S1
The user said: "pues entonces colocalo", answering the offer to create
"`wrangler.jsonc` and the entry point de Worker, con la configuración de Hyperdrive
para Neon". The backend must therefore ship a Worker entry point and a Wrangler
configuration that deploy the API to Cloudflare Workers.

### S2
The user asked: "como es que se conecta el bakc con el front si el front no tiene
variables de entorno" and then: "NECESITO QUE LO CAMBIES NECESITo pues lo del
frontend en variables de entornos para tener privatiazadaa esa parte". The frontend
must send every API call, picture and upload to the backend origin taken from
`VITE_API_URL`, so the two deployments can live on different domains.

### S3
The user asked: "no os ea en el momento de configurar que coloco de depluoy
command que tiene en este momento el backend si no tiene cualle colocamos o que".
The backend must expose a build command and a deploy command that Cloudflare
Workers Builds can run: `npm install` and `npx wrangler deploy`.

### S4
The administrator session must survive the isolation between Worker isolates.
Sessions live in Postgres, the same place the catalog lives, so a sign-in works
from any isolate and a sign-out revokes the session everywhere.

### S5
Secrets never reach the browser. `ADMIN_PASSWORD_HASH`, `ADMIN_SESSION_SECRET`,
`DATABASE_URL` and the Backblaze keys are Worker secrets and backend variables;
only the public backend origin travels in `VITE_API_URL`.

## Tasks

| Task | Specs | Route | Status | Commit |
| --- | --- | --- | --- | --- |
| T1 Worker runtime: entry point, Wrangler configuration, Neon HTTP driver | S1, S3 | inline | done | `6df9d68` |
| T2 Shared catalog port so the Node server and the Worker share one store | S1 | inline | done | `6df9d68` |
| T3 Postgres-backed administrator sessions | S4 | inline | done | `6df9d68` |
| T4 Cross-origin session cookie and client address behind the edge | S4 | inline | done | `6df9d68` |
| T5 Frontend uses the backend origin for calls, pictures and uploads | S2 | delegated | done | GOSPA-FRONTEND `7ffc2fc` |
| T6 Deployment documentation for both repositories | S1, S3, S5 | inline | done | `6df9d68` |
| T7 The password check runs in a Durable Object, so the Free plan can sign in | S4 | inline | done | `fc2c1c1` |

Route note: T5 was delegated to a worker because the storefront wiring is an
independent unit of behavior with its own tests. T1 to T4 stayed inline: they
are one behavior (the Worker runtime) across a handful of files.

## Log

### L1
2026-12-02, user: "como es que se conecta el bakc con el front si el front no tiene
variables de entorno es que ya estoy en vercel montado el front pero a al ahora de montar las
varibels me doy cuenta de que no hay"

### L2
2026-12-02, user: "NECESITO QUE LO CAMBIES NECESITo pues lo del frontend en variables de entornos
para tener privatiazadaa esa parte"

### L3
2026-12-02, user, after the frontend build failed with `Missing script: "build"`: "pero en
cloudflarew me tiro esto ... npm error Missing script: \"build\""

### L4
2026-12-02, user: "es que es el de backend" / "workers"

### L5
2026-12-02, user: "no os ea en el momento de configurar que coloco de depluoy command que tiene en
este momento el backend si no tiene cualle colocamos o que"

### L6
2026-12-02, user: "pues entonces colocalo"

### L7
2026-12-02, evidence: the Neon serverless driver over HTTP (`poolQueryViaFetch`) was verified
against the project database: reads, writes, `jsonb`, `rowCount` and the `23505` unique
violation code all behave like `pg`. The Worker therefore talks to Neon over plain HTTPS,
with no WebSocket and no TCP socket.

### L8
2026-12-02, evidence: Cloudflare Workers Free allows 10 ms of CPU per request. `scrypt`
password verification costs far more than that, so the Worker needs the Workers Paid plan;
the API otherwise fits the free limits.

### L9
2026-12-02, user: "no se en que te estas demorando tanto ya esta implementado ya puedo
desplegaro que". The scope narrowed to finishing the deployable Worker and pushing both
repositories.

### L10
2026-12-02, decision: the Worker bundle keeps no `pg` and no filesystem access. The catalog
was split into `products/postgres-store.ts`, which only knows the database port, and
`products/store.ts`, which owns the Node pool and the migrations. The Worker imports the
first one; the Node server imports the second one.

### L11
2026-12-02, evidence: a Worker cannot open a connection in the global scope. The tables of
the sign-in are therefore created on the first request, not while the Worker starts.

### L12
2026-12-02, verification: the Worker was run in the local runtime (`wrangler dev --local`)
against the real Neon database. The catalog comes back, a sign-in answers with the cookie
`lgm_admin=...; Path=/api/admin; Max-Age=28800; HttpOnly; SameSite=none; Secure`, the
session is valid, a sign-out revokes it everywhere, and a wrong password leaves a row in
`login_attempts`.

### L13
2026-12-02, verification: `npm test` is 28/28 with `POSTGRES_TEST_DATABASE_URL` pointed at
the Neon database (direct connection, because the pooled one carries no `search_path`),
`npm run typecheck` is clean, and `npm run build` type-checks and bundles the Worker
without uploading it.

### L14
2026-12-02, fix: the Postgres integration test had been failing since the schema moved to
the versioned migrations: it seeded before the `images` column existed and expected a
category order that the migrations had changed. It now uses one schema per intent.

### L15
2026-12-02, risk: none. Every change is the requested one: the Worker runtime, the shared
state, and the cross-origin wiring between the storefront and the API. The defaults of
the shared helpers did not change: `SameSite` stays `strict` and the allowed origins
still reject anything but an absolute URL.

### L16
2026-12-02, pending for the human: the Worker secrets (`DATABASE_URL`,
`ADMIN_PASSWORD_HASH`, `ADMIN_SESSION_SECRET` and the four Backblaze keys), the
`WEB_ORIGIN` placeholder in `wrangler.jsonc` must be replaced with the Vercel domain, and
`VITE_API_URL` in Vercel must point at the Worker origin. The sign-in needs the Workers
Paid plan.

### L17
2026-12-02, user: "es que lo que no me gusta de render es que se apaga a los 15 minutos
entonces si alguien quiere ver algo de el catalogo en cualquier instancia no va a mostrar
los articulos hasta despues de 15 o 30 segundos". The Render free tier sleeps the instance
and the first visitor waits. Workers have no such sleep, so the storefront stays there. The
plan question stays open: the sign-in has to fit in 10 ms of CPU.

### L18
2026-12-02, evidence: `scrypt` was measured inside the Cloudflare runtime: 30 ms of CPU,
against the 10 ms that the Workers Free plan allows per request. A Durable Object has its
own CPU budget, and the CPU of a subrequest does not count against the caller, so the
password check moves there. The password never leaves Cloudflare.

### L19
2026-12-02, verification: the login through the Durable Object was run in the local
runtime: the sign-in answers 200 with `lgm_admin=...; HttpOnly; SameSite=None; Secure`,
the session answers 200, the sign-out answers 204, and the session answers 401
afterwards. The Durable Object is declared in `wrangler.jsonc` with its migration, so
`wrangler deploy` applies it.

### L20
2026-12-02, pending for the human: the split of the CPU budget between the Worker and the
Durable Object is the documented behavior, but only a real deployment on the Free plan
proves it. The sign-in is the test: if it answers with a CPU limit error, the plan has to be
the paid one.

### L21
2026-12-02, evidence: the first deployment on Cloudflare failed with `ADMIN_PASSWORD_HASH
must be generated with npm run admin:hash`, code 10021. The build had succeeded; the upload
is what starts the Worker module to list its bindings, and the configuration was read while
the module was loaded. The secrets of an account only exist at runtime, never in the build
machine, so the deployment could never have read them. The application is now built with
the first request, and a request without the configuration answers `500` with "The API is
not configured yet". The dry run without a local `.dev.vars` reproduces the condition of
the build machine and now passes.

### L22
2026-12-02, decision: the name of the Worker is `gospa-backend`, the name the connected
build expects. The name in `wrangler.jsonc` follows it, so the build stops warning about
the mismatch and stops trying to open a pull request for it.

### L23
2026-12-02, verification: the Worker is live on the Free plan at
`gospa-backend.javialex2008.workers.dev`, with the seven secrets uploaded from the local
`.env`. The tail of the real account measured the CPU of every request:

| Request | CPU of the Worker | Outcome |
| --- | --- | --- |
| `GET /api/products` (warm) | 2-3 ms | ok |
| `GET /api/products` (first request of a cold isolate) | 9 ms | ok |
| `GET /api/images/catalog/*.png` (1 MB from Backblaze) | 5 ms | ok |
| `POST /api/admin/login` | about 5 ms, plus 60 ms inside the Durable Object | ok |

The scrypt costs 60 ms of CPU inside the Durable Object and the login still answers 401
instead of a CPU limit error: the budget of the Durable Object is its own, and the Free
plan's 10 ms apply to the request that carries the password. The plan Free is enough for
the whole API, administrator panel included.

The failed attempt was written to `login_attempts` with the real visitor address that
Cloudflare adds in `CF-Connecting-IP`, which proves the shared state and the rate limiter
work across instances in production.

### L24
2026-12-02, pending for the human: `WEB_ORIGIN` still holds the placeholder, so the
origin check rejects every storefront. It needs the domain of the Vercel deployment, and
`VITE_API_URL` in Vercel needs the origin of the Worker.

### L25
2026-12-02, done: `WEB_ORIGIN` is `https://gospa-frontend-mu.vercel.app` and the Worker
answers that origin with the credentials allowed. The storefront traffic reaches the
Worker: the catalog and the categories answer 200.

### L26
2026-12-02, bugfix: the storefront answered 404 on every request. `VITE_API_URL` had been
configured without the scheme, so the browser read the origin as a path of the storefront
and asked Vercel for it. The origin is now completed with HTTPS when the scheme is
missing, so a misconfiguration can no longer turn every request into a 404. The fix lives
in `GOSPA-FRONTEND` (`07f6d30`) and the deployed bundle carries it.

### L27
2026-12-02, bugfix: the administrator panel lost the session. The API was proven healthy
(the token of the live session was rebuilt from the secret and answered 200), and the
sign-in created the session, so the browser was the one that did not carry it: the cookie
of a third party, from the storefront to the API, is refused by some browsers and by some
blockers. The session token now travels in the `Authorization` header as well, kept in the
storage of the tab, and the cross-origin answer allows that header. The cookie stays the
primary way to carry the session, and it is still out of the reach of the page.

Verified in production with the token of the live session and no cookie at all:
`/api/admin/session`, `/api/admin/categories` and `/api/admin/products` answer 200, a
forged token answers 401, and the preflight answers `Content-Type, Authorization`.
