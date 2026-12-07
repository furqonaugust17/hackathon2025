import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { LIMITS } from "./config.js";

// S-40..S-44: bucket R2 privat. Server hanya menerbitkan URL tulis pendek dan membaca/menghapus objek.
export function r2Storage({ accountId, accessKeyId, secretAccessKey, bucket }) {
  const client = new S3Client({
    region: "auto", forcePathStyle: true, endpoint: `https://${accountId}.r2.cloudflarestorage.com`, credentials: { accessKeyId, secretAccessKey },
    requestChecksumCalculation: "WHEN_REQUIRED", // checksum bawaan SDK ikut tertandatangani dan membuat PUT dari browser ditolak
  });
  const Bucket = bucket;
  return {
    // Content-Type dan Content-Length ikut ditandatangani: R2 menolak isi yang berbeda dari yang diumumkan
    presignPut: (Key, size) => getSignedUrl(client, new PutObjectCommand({ Bucket, Key, ContentType: "application/pdf", ContentLength: size }), { expiresIn: LIMITS.uploadUrlMs / 1000, signableHeaders: new Set(["content-type"]) }),
    head: async (Key) => { try { const r = await client.send(new HeadObjectCommand({ Bucket, Key })); return { size: r.ContentLength }; } catch (e) { if (e.$metadata?.httpStatusCode === 404) return null; throw e; } },
    // membaca paling banyak maxBytes; lebih dari itu dibatalkan
    get: async (Key, maxBytes) => {
      const { Body } = await client.send(new GetObjectCommand({ Bucket, Key }));
      const parts = []; let n = 0;
      for await (const c of Body) { n += c.length; if (n > maxBytes) { Body.destroy?.(); throw Object.assign(new Error("terlalu besar"), { code: "TOO_BIG" }); } parts.push(c); }
      return Buffer.concat(parts);
    },
    del: (Key) => client.send(new DeleteObjectCommand({ Bucket, Key })),
  };
}

// Pengganti untuk uji: meniru perilaku R2 yang diandalkan server (ukuran dan tipe yang ditandatangani)
export function memoryStorage() {
  const objects = new Map(), signed = new Map();
  return {
    objects,
    presignPut: async (key, size) => { signed.set(key, size); return `memory://${key}`; },
    // yang dilakukan browser: PUT ke URL bertanda tangan. R2 menolak bila ukuran atau tipe berbeda.
    put(key, buf, type = "application/pdf") {
      if (!signed.has(key)) throw new Error("URL tidak dikenal");
      if (buf.length !== signed.get(key) || type !== "application/pdf") throw new Error("tanda tangan tidak cocok");
      objects.set(key, buf);
    },
    putUnchecked: (key, buf) => objects.set(key, buf), // simulasi bila batas ukuran di R2 ternyata tidak berlaku
    head: async (key) => (objects.has(key) ? { size: objects.get(key).length } : null),
    get: async (key, max) => { const b = objects.get(key); if (!b) throw new Error("tidak ada"); if (b.length > max) throw Object.assign(new Error(), { code: "TOO_BIG" }); return b; },
    del: async (key) => { objects.delete(key); },
  };
}
