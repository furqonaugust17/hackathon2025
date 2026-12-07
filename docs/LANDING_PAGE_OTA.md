# Landing page: halaman unduh yang mengikuti rilis terbaru

Spesifikasi untuk repo landing page (Astro, di-deploy ke Cloudflare Worker di `sidang-panic.furqonaugust.id`).
Tujuannya: tautan unduh, nomor versi, dan SHA-256 di landing page selalu sama dengan rilis terbaru **tanpa build
ulang** landing page. Rilis game dilakukan dari repo ini dengan `npm run rilis` (lihat README, "Rilis dan pembaruan").

## Sumber data

`https://sidang-panic-update.furqonaugust.id/latest.json`, ditulis paling akhir oleh skrip rilis, dikirim dengan
`Cache-Control: no-cache`. Bentuknya (divalidasi `manifestSchema` di `backend/src/version.js`):

```json
{
  "latest": "1.1.0",
  "min": "1.0.0",
  "platforms": {
    "windows": { "url": "https://sidang-panic-update.furqonaugust.id/unduh/1.1.0/sidang-panic-1.1.0-windows.zip", "sha256": "64 hex" },
    "linux":   { "url": "https://sidang-panic-update.furqonaugust.id/unduh/1.1.0/sidang-panic-1.1.0-linux.tar.bz2", "sha256": "64 hex" },
    "android": { "url": "https://sidang-panic-update.furqonaugust.id/unduh/1.1.0/sidang-panic-1.1.0-android.apk", "sha256": "64 hex" },
    "web": { "url": null }
  }
}
```

Platform yang belum punya berkas bisa tidak ada atau `url: null`. Kunci lain di masa depan boleh diabaikan.
Game web dimainkan di `https://sidang-panic-app.furqonaugust.id/` (unggah dokumen dulu), bukan dari manifest.

## Yang dibuat di repo landing page

1. **Route on-demand** (bukan prerender): `export const prerender = false` pada endpoint, dengan adapter
   `@astrojs/cloudflare`. Halaman lain boleh tetap statis.
2. **`GET /unduh/info.json`**: mengambil `latest.json`, memvalidasi, lalu mengembalikan
   `{ latest, platforms: { windows, linux, android } }` dengan `url` dan `sha256`.
   Header `Cache-Control: public, max-age=60`.
3. **`GET /unduh/[platform]`** dengan `platform` = `windows | linux | android`: redirect **302** ke `url` dari
   manifest. Tautan ini yang ditaruh di tombol, README, atau media sosial; tidak pernah berubah antar-rilis.
   Platform lain atau `url` kosong: **404** dengan halaman "Belum tersedia untuk perangkat ini".
4. **Bagian unduh di halaman**: nomor versi, tombol per platform yang menuju `/unduh/<platform>`, dan SHA-256
   tiap berkas. Isi dari `/unduh/info.json`, baik dirender di server (komponen on-demand) maupun lewat skrip kecil
   di halaman. Bila gagal, tampilkan tombol ke `/unduh/<platform>` tanpa nomor versi (tetap berfungsi).
5. **Petunjuk singkat** di dekat tombol:
   - Android: izinkan "Instal aplikasi tak dikenal" untuk browser; memperbarui cukup memasang APK baru di atas
     yang lama (data tetap ada).
   - Windows dan Linux: ekstrak lalu jalankan; versi berikutnya diperbarui dari dalam game (menu utama).
   - Cara memeriksa SHA-256: `certutil -hashfile <berkas> SHA256` (Windows), `sha256sum <berkas>` (Linux).

## Aturan keamanan

- **Ambil manifest lewat URL HTTPS publik, bukan binding R2.** Binding R2 di Worker memberi izin baca *dan tulis*
  ke bucket; landing page cukup baca. Tidak ada kredensial R2 apa pun di Worker.
- **Validasi sebelum dipakai**: `latest` semver `^\d+\.\d+\.\d+$`; `url` wajib diawali
  `https://sidang-panic-update.furqonaugust.id/` (tolak host lain, supaya manifest yang rusak tidak bisa membuat
  redirect terbuka); `sha256` wajib `^[a-f0-9]{64}$`. Gagal validasi: perlakukan seperti manifest tidak ada.
- Gunakan `fetch` dengan batas waktu (misalnya `AbortSignal.timeout(3000)`). Saat gagal, endpoint mengembalikan
  503 untuk `info.json` dan 503 untuk redirect, tanpa detail galat.
- Teks dari manifest ditampilkan sebagai teks biasa (komponen Astro sudah meng-escape `{}`; jangan `set:html`).
- Tidak perlu CORS: landing page dan endpoint berada di origin yang sama.

## Contoh endpoint (Astro)

```ts
// src/pages/unduh/[platform].ts
export const prerender = false;

const MANIFEST = "https://sidang-panic-update.furqonaugust.id/latest.json";
const HOST = "https://sidang-panic-update.furqonaugust.id/";
const PLATFORM = new Set(["windows", "linux", "android"]);

async function manifest() {
  const res = await fetch(MANIFEST, { signal: AbortSignal.timeout(3000) });
  if (!res.ok) return null;
  const m = await res.json();
  return /^\d+\.\d+\.\d+$/.test(m?.latest) ? m : null;
}

export async function GET({ params }: { params: { platform?: string } }) {
  if (!PLATFORM.has(params.platform ?? "")) return new Response("Tidak ditemukan", { status: 404 });
  const m = await manifest().catch(() => null);
  if (!m) return new Response("Sedang tidak tersedia, coba lagi sebentar.", { status: 503 });
  const url = m.platforms?.[params.platform!]?.url;
  if (typeof url !== "string" || !url.startsWith(HOST)) return new Response("Belum tersedia untuk perangkat ini", { status: 404 });
  return Response.redirect(url, 302);
}
```

`info.json` mengikuti pola yang sama dan menambah pemeriksaan `sha256`.

## Uji yang disarankan

- Manifest normal: tombol menuju berkas versi terbaru; SHA-256 tampil.
- Ganti `latest.json` (misalnya di bucket uji): halaman berubah dalam 1 menit tanpa deploy.
- Manifest tidak ada, rusak, `url` http, `url` ke host lain, `sha256` salah format: tidak ada redirect.
- Platform tidak dikenal (`/unduh/ios`, `/unduh/..%2F`): 404.

## Yang tidak ditangani landing page

- Versi minimum dan penolakan versi lama: urusan backend (`/api/version`, HTTP 426) dan game.
- Mengunggah berkas atau mengubah `latest.json`: hanya skrip rilis di laptop, dengan token R2 khusus.
