# La Gospa Mater API

The API serves the public product catalog and protects administrator endpoints. It requires Node.js 24 or newer.

## Local setup

1. Run `npm install`.
2. Create a `.env` file with `PORT=3000`, `NODE_ENV=development`, `ADMIN_USERNAME=admin`, `WEB_ORIGIN=http://localhost:5173`, and `DATA_FILE=./data/products.json`.
3. Run `npm run admin:hash` in an interactive terminal. The password is entered without terminal echo. Put the printed `ADMIN_PASSWORD_HASH` value in `.env`; the plaintext password is never saved by the repository.
4. Run `npm run admin:secret` and put the printed `ADMIN_SESSION_SECRET` value in `.env`.
5. Start the API with `npm run dev`.

The server refuses to start without a valid scrypt password hash and a session secret of at least 32 bytes. Do not commit `.env` or put either secret in the frontend.

## Product image uploads

Image uploads are optional. Without storage settings, administrators can continue to paste an HTTPS image URL. To enable uploads:

1. Create a Supabase Storage bucket named `product-images` and make it public so storefront visitors can view catalog photos.
2. Restrict the bucket to `image/jpeg`, `image/png`, and `image/webp` files with a maximum size of 5 MB. The API also validates the image signature and size.
3. Add `SUPABASE_URL`, `SUPABASE_STORAGE_BUCKET=product-images`, and `SUPABASE_SERVICE_ROLE_KEY` to the backend `.env`. Configure all three together. Use the server-side service-role key from Supabase; never put it in the frontend, send it in chat, or commit it.
4. Restart the API. In `/admin`, choose a JPG, PNG, or WebP image; after upload, save the product to apply its public image URL.

The API accepts uploads only from an authenticated administrator and never proxies provider error details to the browser. Uploading a replacement creates a new object; remove unused objects from the Supabase dashboard when appropriate. Supabase Storage is not required for local startup or URL-based images.

## API

- `GET /api/health`
- `GET /api/products` — active catalog
- `GET /api/products/:slug` — active product detail
- `POST /api/admin/login`
- `GET /api/admin/session`
- `POST /api/admin/logout`
- `GET /api/admin/products`
- `POST /api/admin/products`
- `PUT /api/admin/products/:id`
- `POST /api/admin/product-images` — authenticated JPG, PNG, or WebP upload; returns its public URL

Admin mutations require a valid administrator session cookie and an allowed `Origin`. Products are deactivated rather than permanently deleted so the owner can hide an item without losing its data.

The five starter items are explicitly illustrative. They contain no confirmed prices or product photos. The JSON file is ignored by Git and is initialized on first run.

## Storage boundary

The file-backed store serializes concurrent writes within one Node process and persists across local restarts. It is suitable for this local MVP, not for multiple API instances or ephemeral/serverless storage. Hosting is undecided; before deploying to such a host, replace the file store with a database or provide a durable, single-writer volume.
