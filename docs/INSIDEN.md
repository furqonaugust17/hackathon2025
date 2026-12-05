# Langkah insiden

1. **Matikan AI:** dashboard → **Matikan AI** → **Yakin matikan semua?**
2. **Cabut semua token:** halaman Token pemain → centang konfirmasi → **Cabut semua token**.
3. **Ganti key:** API key provider LLM, API key dan password 9router, `JWT_SECRET`. Reset admin dengan `create-admin`.
4. **Hapus sesi admin:** `create-admin` ulang menghapus sesi akun itu.
5. **Periksa log:** tabel error/aktivitas di dashboard, log platform, tagihan provider.
6. Jika data pemain mungkin bocor: beri tahu pemain terdampak. UU PDP (UU 27/2022) mewajibkan pemberitahuan tertulis paling lambat 3 x 24 jam; pastikan ketentuannya untuk kasus Anda.
7. Jika aplikasi tidak bisa dipercaya: hentikan service, simpan salinan `/data` untuk diperiksa.
