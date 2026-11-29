import type { getStorage } from "firebase-admin/storage";
import type { PhotoStore } from "./store.js";

type Bucket = ReturnType<ReturnType<typeof getStorage>["bucket"]>;

/** Menu photos under `menu-photos/` in a private bucket; guests get them through /api/photos and the CDN. */
export class BucketPhotoStore implements PhotoStore {
  constructor(private readonly bucket: Bucket) {}

  async put(name: string, bytes: Uint8Array, contentType: string): Promise<void> {
    await this.bucket.file(`menu-photos/${name}`).save(Buffer.from(bytes), { contentType, resumable: false, metadata: { cacheControl: "public, max-age=31536000, immutable" } });
  }

  async get(name: string): Promise<{ bytes: Uint8Array; contentType: string } | null> {
    const file = this.bucket.file(`menu-photos/${name}`);
    try {
      const [bytes] = await file.download();
      return { bytes, contentType: "image/webp" };
    } catch (err) {
      if ((err as { code?: number }).code === 404) return null;
      throw err;
    }
  }
}
