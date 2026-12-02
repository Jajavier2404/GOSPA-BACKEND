import { createHash, randomUUID } from "node:crypto";

/**
 * Backblaze B2 credentials. The application key is a server-side secret: it
 * must never reach the browser or the repository.
 */
export interface ImageStorageConfig {
  keyId: string;
  applicationKey: string;
  bucketId: string;
  bucketName: string;
}

export const MAX_PRODUCT_IMAGE_BYTES = 5 * 1024 * 1024;
export const PRODUCT_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

/**
 * A picture stored in the bucket is kept in the catalog as its key, marked
 * with this prefix, and the API turns it into a served address. The bucket
 * itself stays private: Backblaze only offers public buckets on paid plans.
 */
export const STORAGE_KEY_PREFIX = "b2:";

const B2_AUTHORIZE_URL = "https://api.backblazeb2.com/b2api/v4/b2_authorize_account";
const DOWNLOAD_AUTHORIZATION_TTL_MS = 50 * 60 * 1000;

interface B2Account {
  authorizationToken: string;
  apiUrl: string;
  downloadUrl: string;
  expiresAt: number;
}

interface B2UploadTarget {
  uploadUrl: string;
  authorizationToken: string;
}

export function getImageExtension(buffer: Buffer, contentType: string): string | undefined {
  if (contentType === "image/png" && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "png";
  if (contentType === "image/jpeg" && buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpg";
  if (contentType === "image/webp" && buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "webp";
  return undefined;
}

/**
 * Uploads one picture to the bucket and returns the key the catalog keeps.
 * The file is never public: the API serves it.
 */
export async function uploadProductImage(
  storage: ImageStorageConfig,
  bytes: Buffer,
  contentType: string,
  storageFetch: typeof fetch = fetch,
): Promise<string> {
  const extension = getImageExtension(bytes, contentType);
  if (!extension) {
    throw new ImageUploadError("The file contents do not match a supported image type.", 400);
  }
  const fileName = `catalog/${randomUUID()}.${extension}`;
  const imageBytes = new Uint8Array(bytes.length);
  imageBytes.set(bytes);

  const account = await authorizeAccount(storage, storageFetch);
  const target = await getUploadTarget(account, storage.bucketId, storageFetch);
  const uploaded = await storageFetch(target.uploadUrl, {
    method: "POST",
    headers: {
      Authorization: target.authorizationToken,
      "X-Bz-File-Name": encodeURIComponent(fileName),
      "X-Bz-Content-Sha1": createHash("sha1").update(bytes).digest("hex"),
      "Content-Type": contentType,
    },
    body: imageBytes,
  });
  if (!uploaded.ok) {
    throw new ImageUploadError("The image could not be saved to storage. Check the bucket configuration.", 502);
  }
  return `${STORAGE_KEY_PREFIX}${fileName}`;
}

/**
 * Reads one picture from the private bucket so the API can serve it.
 */
export async function readProductImage(
  storage: ImageStorageConfig,
  key: string,
  storageFetch: typeof fetch = fetch,
): Promise<{ bytes: Buffer; contentType: string }> {
  const fileName = key.startsWith(STORAGE_KEY_PREFIX) ? key.slice(STORAGE_KEY_PREFIX.length) : key;
  const account = await authorizeAccount(storage, storageFetch);
  const authorization = await getDownloadAuthorization(account, storage.bucketId, storageFetch);
  const url = `${account.downloadUrl}/file/${storage.bucketName}/${encodeURI(fileName)}?Authorization=${encodeURIComponent(authorization.authorizationToken)}`;
  let response: Response;
  try {
    response = await storageFetch(url);
  } catch {
    throw new ImageUploadError("The image could not be read from storage. Try again.", 502);
  }
  if (!response.ok) {
    throw new ImageUploadError("The image could not be read from storage. Try again.", response.status === 404 ? 404 : 502);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  return { bytes, contentType: contentTypeFor(fileName) };
}

export function contentTypeFor(fileName: string): string {
  if (fileName.endsWith(".png")) return "image/png";
  if (fileName.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

let cachedAccount: B2Account | undefined;
let cachedDownload: { authorizationToken: string; expiresAt: number } | undefined;

/** Step one: exchange the application key for an account token. */
async function authorizeAccount(storage: ImageStorageConfig, storageFetch: typeof fetch): Promise<B2Account> {
  if (cachedAccount && cachedAccount.expiresAt > Date.now()) return cachedAccount;
  const credentials = Buffer.from(`${storage.keyId}:${storage.applicationKey}`).toString("base64");
  let response: Response;
  try {
    response = await storageFetch(B2_AUTHORIZE_URL, {
      method: "POST",
      headers: { Authorization: `Basic ${credentials}`, "Content-Type": "application/json" },
      body: "{}",
    });
  } catch {
    throw new ImageUploadError("Image storage is temporarily unavailable. Try again.", 502);
  }
  if (!response.ok) {
    throw new ImageUploadError("The image could not be saved to storage. Check the bucket configuration.", 502);
  }
  const payload = await response.json() as {
    authorizationToken?: string;
    apiInfo?: { storageApi?: { apiUrl?: string; downloadUrl?: string } };
  };
  const apiUrl = payload.apiInfo?.storageApi?.apiUrl;
  const downloadUrl = payload.apiInfo?.storageApi?.downloadUrl;
  if (!payload.authorizationToken || !apiUrl || !downloadUrl) {
    throw new ImageUploadError("The image could not be saved to storage. Check the bucket configuration.", 502);
  }
  cachedAccount = {
    authorizationToken: payload.authorizationToken,
    apiUrl,
    downloadUrl,
    expiresAt: Date.now() + 23 * 60 * 60 * 1000,
  };
  return cachedAccount;
}

/** Step two: ask for a one-time upload address for the bucket. */
async function getUploadTarget(account: B2Account, bucketId: string, storageFetch: typeof fetch): Promise<B2UploadTarget> {
  let response: Response;
  try {
    response = await storageFetch(`${account.apiUrl}/b2api/v4/b2_get_upload_url`, {
      method: "POST",
      headers: { Authorization: account.authorizationToken, "Content-Type": "application/json" },
      body: JSON.stringify({ bucketId }),
    });
  } catch {
    throw new ImageUploadError("Image storage is temporarily unavailable. Try again.", 502);
  }
  if (!response.ok) {
    throw new ImageUploadError("The image could not be saved to storage. Check the bucket configuration.", 502);
  }
  const payload = await response.json() as { uploadUrl?: string; authorizationToken?: string };
  if (!payload.uploadUrl || !payload.authorizationToken) {
    throw new ImageUploadError("The image could not be saved to storage. Check the bucket configuration.", 502);
  }
  return { uploadUrl: payload.uploadUrl, authorizationToken: payload.authorizationToken };
}

/** Step three: ask for a temporary authorization to read the private files. */
async function getDownloadAuthorization(account: B2Account, bucketId: string, storageFetch: typeof fetch): Promise<{ authorizationToken: string; expiresAt: number }> {
  if (cachedDownload && cachedDownload.expiresAt > Date.now()) return cachedDownload;
  let response: Response;
  try {
    response = await storageFetch(`${account.apiUrl}/b2api/v4/b2_get_download_authorization`, {
      method: "POST",
      headers: { Authorization: account.authorizationToken, "Content-Type": "application/json" },
      body: JSON.stringify({ bucketId, fileNamePrefix: "catalog/", validDurationInSeconds: 3600 }),
    });
  } catch {
    throw new ImageUploadError("The image could not be read from storage. Try again.", 502);
  }
  if (!response.ok) {
    throw new ImageUploadError("The image could not be read from storage. Try again.", 502);
  }
  const payload = await response.json() as { authorizationToken?: string };
  if (!payload.authorizationToken) {
    throw new ImageUploadError("The image could not be read from storage. Try again.", 502);
  }
  cachedDownload = {
    authorizationToken: payload.authorizationToken,
    expiresAt: Date.now() + DOWNLOAD_AUTHORIZATION_TTL_MS,
  };
  return cachedDownload;
}

export class ImageUploadError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ImageUploadError";
    this.status = status;
  }
}
