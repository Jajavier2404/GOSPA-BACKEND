import { randomUUID } from "node:crypto";

export interface ImageStorageConfig {
  projectUrl: string;
  bucket: string;
  serviceRoleKey: string;
}

export const MAX_PRODUCT_IMAGE_BYTES = 5 * 1024 * 1024;
export const PRODUCT_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

export function getImageExtension(buffer: Buffer, contentType: string): string | undefined {
  if (contentType === "image/png" && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "png";
  if (contentType === "image/jpeg" && buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpg";
  if (contentType === "image/webp" && buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "webp";
  return undefined;
}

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
  const objectPath = `catalog/${randomUUID()}.${extension}`;
  const encodedBucket = encodeURIComponent(storage.bucket);
  const encodedPath = objectPath.split("/").map(encodeURIComponent).join("/");
  const storageRoot = `${storage.projectUrl}/storage/v1/object`;
  const imageBytes = new Uint8Array(bytes.length);
  imageBytes.set(bytes);
  try {
    const uploaded = await storageFetch(`${storageRoot}/${encodedBucket}/${encodedPath}`, {
      method: "POST",
      headers: {
        apikey: storage.serviceRoleKey,
        Authorization: `Bearer ${storage.serviceRoleKey}`,
        "Content-Type": contentType,
        "x-upsert": "false",
      },
      body: imageBytes,
      signal: AbortSignal.timeout(10_000),
    });
    if (!uploaded.ok) {
      throw new ImageUploadError("The image could not be saved to storage. Check the bucket configuration.", 502);
    }
  } catch (error) {
    if (error instanceof ImageUploadError) throw error;
    throw new ImageUploadError("Image storage is temporarily unavailable. Try again.", 502);
  }
  return `${storageRoot}/public/${encodedBucket}/${encodedPath}`;
}

export class ImageUploadError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ImageUploadError";
    this.status = status;
  }
}
