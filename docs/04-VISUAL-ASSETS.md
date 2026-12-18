# 04 — Visual lock, scene, kamera dan aset
**v0.2 — baseline visual disetujui owner, 18 Desember 2026.**

## Referensi wajib, dalam urutan prioritas
1. Buka `assets/reference/approved-v2/Tugu-Malang-Living-Store-3D-Prototype.html` di browser. Ini visual dan blocking yang telah owner setujui: **seluruh layar adalah dunia toko 3D**, perspektif portrait, detail furniture/produk, karakter dewasa stylized, signage dan lighting hangat. Jangan redesign.
2. `assets/reference/approved-v2/mockup-03-quality-target.png` adalah aspirasi kualitas lebih halus; bukan foto toko asli atau izin mengubah layout V2.
3. `data/store.json` adalah koordinat **seed** yang dicocokkan dengan V2, bukan hasil uji collision. Floorplan hanya bantuan blocking. Bila ada konflik, HTML V2 menang untuk tampilan; sesuaikan graph/footprint dengan scene nyata.
4. Pricelist & crop produk asli dipakai untuk informasi nyata. Prop kotak dalam scene boleh generik; hero card harus memakai foto sumber yang tepat.

## Non-negotiable visual
- Stage 9:16 full bleed pada portrait (gunakan 100dvh / ukuran aktual viewport dengan fallback), renderer/canvas memenuhi width **dan** height. Pada HP lebih tinggi, adapt FOV dan framing, bukan letterbox landscape di tengah. Bila desktop/landscape, jaga preview portrait; jangan mengecilkan dunia pada portrait.
- Wide *perspective* dari depan-atas, seluruh toko memenuhi frame hingga sisi layar: dinding belakang dan branding besar di bagian atas, rak samping, dua island memanjang di tengah, pintu/jalur di depan, kasir kanan-depan dan kaca display. Karakter terbaca pada aisle dengan scale dan framing V2. DILARANG diorama mini di tengah background kosong, dashboard/toolbar menetap, panel split, area scene horizontal kecil, CSS landscape object-fit contain, tekstur mockup statis atau kamera yang hanya melihat lantai kosong.
- Material warna warm cream/oak/burgundy/red/gold, bakpia green, tanda Tugu Malang, kotak produk tersusun, kaca etalase, poster, pot tanaman, pencahayaan dan kontak bayangan. Pertahankan detail/pencahayaan V2; optimalisasi melalui instancing, LOD, bake, shared geometry, bukan kembali ke kubus sederhana.
- Character cast: Mbak Nara kasir hijab merah, Mas Dimas staf display merah; beberapa visitor dengan gaya/rambut/pakaian/aksesori bervariasi, bentuk manusia dewasa stylized, wajah/eye blink, mulut berbicara, gerak tangan/kaki dan ekspresi. Bos/kurir/pengunjung khusus dapat muncul dari pintu. Tidak meniru orang nyata.
- Scene seluruh toko satu world coordinate: posisi, objek, lighting, NPC tetap sama ketika angle berganti. Tidak mengganti gambar atau room, tidak teleport demi shot. Shot baru boleh ditambah jika menguntungkan storytelling.

## Layout (seed V2, Y up; front +Z)
Lebar ruang ~8.9m, kedalaman area toko ~12m, floor di depan lebih luas untuk kamera, back wall tinggi ~5m. Sisi rendah/cutaway agar kamera melihat interior. Pintu depan kiri jalur masuk, kasir kanan depan, etalase produk/kue di kanan depan, rak penuh dinding kiri/kanan, brand sign dan rak bakpia di belakang, gudang kanan belakang, dua island sekitar x = ±1.17. Jalur tengah dan samping tetap kosong untuk NPC. `data/store.json` memiliki zona, graph, prop home dan kamera. Perbaiki collision untuk actual mesh + radius, reserve titik browse/queue, jalur staff-only di belakang meja, no customer walking behind counter. Tidak ada asumsi ukuran toko fisik sebenarnya.

## Kamera wajib
Nilai pos/lookAt/FOV portrait di JSON seed V2, adaptasi fit agar detail tidak hilang, director memotong kamera sesuai aksi dan subjek.

| ID | Komposisi dan penggunaan |
|---|---|
| wide | Perspective high front; identitas utama, terlihat ruangan penuh, pintu/aisle/kasir; kembali berkala |
| cctv | High corner view berbeda, lihat karakter yang browsing; gerak kamera minimal, label CCTV virtual singkat; tidak merekam pelanggan sungguhan |
| cashier | close/medium Mbak Nara menjelaskan produk, wajah dan tangan terbaca, background rak tetap terlihat |
| shelf | close/medium karakter menghadapi etalase, paket di tangan atau pointing; framing target adaptif |
| door | dari area pintu, karakter datang/keluar, kurir, orang bertanya arah; jangan membuat kamera melihat dinding |
| storage | sudut gudang/packing, pengiriman, staf mengambil kemasan |
| product | detail etalase/kotak dan hero card foto/pack/harga |
| dialogue | tambahan two-shot atau shot/reverse shot di titik percakapan; pakai pose kamera yang benar untuk pasangan tokoh, jangan paksa semua dialog dari kasir |

Guard: min 4s antar cut normal, hold saat ucapan/offer, transition singkat jika tidak mengaburkan; response/panic boleh safe cut. AI memilih ID/target valid, framing manual local; jangan coordinate arbitrer dari AI. Sudut lebar/cctv harus tetap ada walau dialog banyak; close-up tidak menutup seluruh background dengan UI.

## Overlay dan info toko
Scene dominan. Permanent hanya identitas virtual minimal; informasi produk, caption dan papan info sementara, readable dan tidak menutupi aksi penting. UI operator tersembunyi; tap membuka panel demo/kamera/mute/pause, dismiss cepat. Setup terpisah sebelum siaran; hentikan capture sebelum mengisi kredensial. Safe-zone perkiraan top 14vh/bottom 34vh/right 13vw disesuaikan uji overlay TikTok di HP; jangan shrink viewport demi safe zone. Teks caption 2–3 baris, produk card sekurang-kurangnya 6s, gambar asli contain.
Info toko wajib: papan dinding belakang plus dekat kasir/pintu; card sementara dan TTS saat relevan:
- Jalan Raya Gending, 50 M Barat Pabrik Sasa, pas depan Puskesmas Gending, selatan jalan.
- Buka Setiap Hari 08.00–20.30 WIB.
- 082379790836.
Sumber tunggal `data/store.json.storeInfo` (owner supplied). Tampilkan ejaan/angka persis. Kontak bukan checkout atau klaim nomor WA terverifikasi; tidak perlu menelpon otomatis. Info scene berkala dan ketika viewer tanya lokasi/jam/kontak. Teks dibaca resolver tanpa membuat AI mengarang alamat.

## Karakter & animasi
Pertahankan dua staf tetap. Dynamic actor pool, spawn masuk pintu/exit (bukan fixed 4 NPC selamanya); mekanisme lengkap docs/11. Shared humanoid rig/geometry; style variants baju, rambut, hijab, glasses, bag, warna kulit, tinggi, kecepatan, suara. Prop tangan reusable; tidak membuat rig/material baru setiap join. Idle, walk, turn/face, point, browse, pick/place, hold, phone, talk/lip-sync sederhana, laugh, think, wave, sweep, curious/surprised, packing/handoff, duduk jika ada kursi. Gunakan gerakan natural blend; pasang prop di socket; roll back prop pada cancel. Jangan mendesain ulang jadi karakter blocky. Rig procedural V2 dapat dimigrasi dahulu; GLB berlisensi/original optional improvement bukan syarat memulai.

## Sumber & asset brief
- HTML V2 sudah mengandung world/rig geometris, procedural textures, Three.js lokal & crop 35 produk. Pertahankan licence vendor; pisahkan source, gunakan aset lokal dalam dist. Mockup bukan image produk; visual original.
- `assets/products/`: 35 crop original dengan harga sumber. Jika perubahan harga, sembunyikan crop berharga lama dan ganti foto bersih owner-approved.
- Props: telepon meja, bel pintu, kantong belanja, dus kiriman, keranjang, sapu, kemasan, POS dummy; kursi/uang demo/sound opsional setelah capability siap. Audio lokal original/licensed, phone ring, bell, footsteps, packaging; tidak menggunakan rekaman lagu komersial.
- Aset final model/animasi/audio tambahan belum tersedia. Codex boleh membuat original procedural/rig atau asset berlisensi dengan provenance; jangan menyalin game/UI atau wajah nyata.

## Quality tiers — hipotesis awal
| Tier | DPR cap | total actor aktif termasuk staf/special | Shadows |
|---|---:|---:|---|
| low | 0.85 | 4 (2 staf + 0–2 slot tamu/special) | blob/contact shadows |
| medium | 1.0–1.25 | 6 (2 staf + 0–4 slot) | baked/blob atau 1 shadow low |
| high | 1.45 | 8 (2 staf + 0–6 slot) | single directional soft |
Prototype V2 default ±6 aktor aktif, max pool berbeda; kompleksitas mesh V2 cukup tinggi untuk HP, perlu optimasi detail & pengujian. Target 30fps sustainable (bukan hasil uji fisik), ukur draw calls/triangles p95/frame, kualitas adaptif. Turun tier bila perlu dengan retire aktor aman, bukan merusak framing. Jangan menetapkan limit triangles/draw calls sebagai fakta performa. Gunakan instancing, pooling, LOD, culling, conservative shadows, kurangi texture cost; target dist awal ≤25MB diuji LinkTok. Mode fallback jika WebGL gagal eksplisit fallback, bukan menggantikan acceptance 3D.

## Visual regression gate (blok milestone)
Codex harus membuktikan baseline saat M0 dan semua milestone: capture 432×768, 390×844, actual device, setiap kamera; bandingkan side by side screenshot V2 pada viewport sama dan demo. Canvas 100% stage, tidak blank panel, sign + kasir + islands + karakter jelas pada wide; close-up face/product, side lighting, info board/data benar. Tidak ada visual downgrade yang tidak disetujui owner. Runtime screenshot source vs candidate disimpan pada laporan sesi; perbedaan allowed jika dioptimasi tanpa merusak kualitas. Test 20 jalur representatif dengan aktor banyak, tidak memotong furniture, tidak teleport. Owner approval untuk perubahan art signifikan; performa fisik belum teruji.
