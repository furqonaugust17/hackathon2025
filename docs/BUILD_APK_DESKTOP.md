# Build APK dan desktop

Belum dibangun atau diuji.

1. Isi `config.backend_url` di `game/sidang.rpy` dengan domain **HTTPS**. Jangan mematikan verifikasi sertifikat.
2. Pastikan `config.developer = False` dan tidak ada rahasia di folder `game/`.
3. Android: launcher → Android → pasang SDK → Configure. Izin hanya **INTERNET** (periksa `android.json` dan manifest hasil build).
4. Keystore (S-37): buat sendiri, backup di dua tempat, jangan commit (`*.keystore` sudah di-`.gitignore`; simpan password di password manager).
5. Desktop: **Build Distributions**.
6. Bagikan dari satu sumber resmi (S-39):
   ```bash
   sha256sum hackathon-*.apk hackathon-*.zip > SHA256SUMS.txt
   ```
7. Uji di perangkat asli: login, buka browser untuk upload, kembali ke game (polling tiap 5 detik), keyboard tidak menutupi kotak jawaban, tutup aplikasi lalu lanjutkan sidang.
