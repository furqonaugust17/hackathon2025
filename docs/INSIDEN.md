# Langkah insiden

1. **Matikan AI:** dashboard → **Matikan AI** → **Yakin matikan semua?**
2. **Cabut semua token:** halaman Token pemain → centang konfirmasi → **Cabut semua token**.
3. **Ganti key:** API key provider LLM, API key dan password 9router, `CRON_SECRET`, token API R2, password role `sidang_app` dan database (Supabase), lalu deploy ulang. Reset admin dengan `create-admin`.
4. **Hapus sesi admin:** `create-admin` ulang menghapus sesi akun itu.
5. **Periksa log:** tabel error/aktivitas di dashboard, log platform, tagihan provider.
6. Jika data pemain mungkin bocor: beri tahu pemain terdampak. UU PDP (UU 27/2022) mewajibkan pemberitahuan tertulis paling lambat 3 x 24 jam; pastikan ketentuannya untuk kasus Anda.
7. Jika aplikasi tidak bisa dipercaya: jeda atau hapus deployment di Vercel (Settings), cabut token API R2, dan simpan `pg_dump` untuk diperiksa.
8. Proyek Supabase dijeda (Free, sepi 1 minggu): pemain melihat pesan `DB_DOWN`; buka dashboard Supabase dan **Restore project**.
