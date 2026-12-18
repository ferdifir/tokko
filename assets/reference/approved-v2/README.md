# Acuan visual yang disetujui owner — 18 Desember 2026

- `Tugu-Malang-Living-Store-3D-Prototype.html`: prototype V2 **persis** yang disetujui. Buka langsung di browser (WebGL), tanpa server eksternal/CDN. Buka kontrol dengan tap scene, pilih kamera dan kejadian.
- `mockup-03-quality-target.png`: mockup konseptual ketiga yang disetujui sebelumnya; target peningkatan detail art dan pencahayaan, bukan layout lain atau background pengganti 3D.
- `PROTOTYPE.sha256`: fingerprint HTML yang harus tetap utuh sebagai referensi.

HTML merupakan scene Three.js nyata, aset geometri prosedural/canvas, produk lokal inline, karakter berartikulasi; bukan source runtime yang harus dipelihara monolitik. Codex boleh mengekstrak/port kode asli (Three.js vendor license dipertahankan) atau membangun ulang modul dengan kesetaraan visual; jangan menyusun ulang estetika, layout, atau membungkus scene dalam kartu. **Jangan mengimpor file referensi ini sebagai index.html final tanpa pengembangan.** V2 hanya memiliki beberapa event, NPC terbatas, AI lokal, koneksi LinkTok parsial. Produksi menambah dinamika, orkestrasi, protocol dan keamanan.

Pengujian V2 sebelumnya: Chromium headless viewport 432×768 dan 390×844; kamera, info toko, rekomendasi Brownies Keju regular Rp42.000, gerak NPC, tidak ada fetch eksternal/error JS saat smoke test. Tidak ada benchmark fisik Android, capture TikTok, integrasi AI nyata atau LinkTok aktual. Jangan menganggap tes tersebut membuktikan kompatibilitas produksi. Art target bukan fotorealisme.
