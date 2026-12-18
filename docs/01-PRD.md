# 01 — Product Requirements Document (PRD)
Versi 0.2 | Project: LinkTok / Tugu Malang | 18 Des 2026 | Status: visual V2 disetujui; spesifikasi perilaku untuk implementasi

## Ringkasan
**Tugu Malang AI Living Store** adalah pengalaman live commerce berupa dunia toko virtual 3D yang hidup: toko berjalan meski tidak ada komentar, memiliki karyawan, NPC pelanggan, alur cerita, kejadian spontan, pembicaraan dan kamera yang mengikuti aktivitas. Penonton yang datang dapat diwakili secara visual; saat berinteraksi, mereka dapat meminta informasi atau rekomendasi produk. AI Director menentukan adegan secara proaktif melalui heartbeat, bukan hanya membalas pesan. Produk nyata menjadi pusat penjualan.

### Problem
Live katalog yang repetitif kehilangan perhatian; game tanpa konteks jualan tidak cukup membantu pembelian. UMKM butuh presentasi katalog yang selalu relevan, interaksi ramah, konten bervariasi dan operasi stabil dari HP yang sama.
### Tujuan
1. Orang berhenti scroll, memahami apa yang ditawarkan, terhibur dan bertahan.
2. Orang bisa bertanya dalam bahasa bebas dan mendapat rekomendasi yang benar.
3. Barang nyata dipresentasikan dengan foto, varian, ukuran pack dan harga jelas; pembelian diarahkan ke kanal yang **telah dikonfirmasi**.
4. Operator mengontrol, menghentikan, memoderasi dan mengevaluasi satu sesi tanpa perangkat kedua.
5. AI benar-benar mengarahkan toko dengan konteks dan memori, bukan daftar cutscene tetap. Engine menjaga batas kemampuan dan fakta komersial.

## Pengguna
- Operator UMKM: membuka scene, mengatur kualitas/AI/katalog/CTA, mulai atau pause; manusia tetap mengawasi.
- Penonton pasif: menonton kehidupan toko; jika ada join terbukti, avatar ilustratif bisa muncul. Tidak diklaim sedang memegang barang atau membeli sungguhan.
- Penonton aktif: bertanya, menjawab, meminta paket, membandingkan produk, atau ikut percakapan.
- Pemilik merek: memvalidasi materi, harga, kanal pemesanan, status izin promosi.

## User journey
Operator impor build -> LinkTok mode WebSocket, mulai service -> buka /scene/ -> panel setup, uji sambungan/audio, pilih demo/live, konfirmasi katalog & kanal -> tap Mulai -> stage penuh portrait. TikTok menangkap layar. Keadaan awal wide shot full-bleed mengikuti HTML V2 terlampir; staf menata toko lalu menjelaskan produk serta informasi lokasi/jam buka/kontak. Jumlah NPC aktif naik turun lewat pintu; bukan roster statis. Join/room nonzero -> CCTV/observasi hanya jika tepat; avatar ilustratif dan NPC berkeliling. Komentar berawalan '..' (default usulan) -> masuk antrean -> staf menyapa, berjalan ke posisi dialog, jawab/rekomendasikan, close-up produk, CTA sesuai kanal -> lanjut adegan yang sedang berlangsung atau buat beat berikutnya. Telepon/kurir/bos/benda jatuh bisa berlangsung saat tidak ada komentar; komedi tetap relevan. Operator sewaktu-waktu pause, skip, mute, clear queue, force product, panic (langsung stage tenang dan batalkan AI/TTS).

## Prinsip dunia
- Bukan rekaman looping. Karakter dan objek ada di ruang 3D yang sama, dapat dilihat dari berbagai kamera; tidak mengganti ruangan setiap scene.
- Autonomous + reactive: adegan pasif, event operasional fiksi dan dialog penonton bergantian. Heartbeat selalu mengamati; AI merencanakan aksi sah.
- Fiksi transparan: label tetap "Toko virtual · karakter AI/simulasi". Viewer avatar indikasi partisipasi, bukan pelacakan/identitas sungguhan; no fake endorsement. Avatar default tanpa wajah profil asli.
- Produk benar sebagai hero; karakter menjual lewat kebutuhan, rekomendasi berdasarkan anggaran, perbandingan kemasan dan cerita lucu. Jangan memaksa beli, membuat kelangkaan atau testimoni palsu.
- Kegagalan AI/TTS/WS tidak membuat layar kosong.

## Kebutuhan fungsional (ID untuk tests)
| ID | Prioritas | Kebutuhan | Kriteria penerimaan |
|---|---|---|---|
| FR-01 | Must | Dunia toko 3D utuh, wide camera default, staf + etalase, pintu, kasir, gudang ringan | 2 staf tetap, 0–N NPC/proxy berubah sesuai pool/tier; dunia memenuhi viewport portrait; screenshot tidak downgrade dari HTML V2; 7 angle V2 + dialogue di dunia yang sama |
| FR-02 | Must | Simulasi lokal tanpa penonton/API | 10 menit seeded demo dengan aktivitas, percakapan lokal, promosi, info toko; ≥6 family event, termasuk telepon, bos tanya penjualan, tukar uang, tanpa macet; no network AI |
| FR-03 | Must | LinkTok adapter | Semua 8 tipe JSON diproses; port/reconnect, invalid data tidak crash; simulasi LinkTok dan fixture lewat handler sama |
| FR-04 | Must | Room/presence | 0/unknown/nonzero dibedakan; join dapat avatar ilustratif terbatas; tanpa leave event ada TTL dan count reconciliation tanpa menebak siapa keluar |
| FR-05 | Must | Komentar dan layanan | '.. pertanyaan' diproses, user diberi acknowledgment singkat; dalam antrean wajar jawab 1–2 turn karyawan, harga dari catalog, CTA bila verified; komentar injeksi/toxic tidak ditayangkan mentah |
| FR-06 | Must | AI Director proaktif | Dua atau lebih autonomous plan berbeda dari konteks saat tidak ada komentar; plan valid melaksanakan beberapa aksi/shot/percakapan, memperhitungkan beat sebelumnya dan SKU exposure; invalid/timeout fallback |
| FR-07 | Must | Kamera sinematik | Wide, CCTV, cashier, dialogue, shelf, door, storage, product; pergantian dibatasi, karakter tidak terpotong pada shot penting, teks di safe zone |
| FR-08 | Must | Katalog & rekomendasi | 35 SKU unik, resolver lokal harga/total/budget/pack; data yang belum diketahui diakui; produk tampil dari gambar sumber, bukan generasi AI |
| FR-09 | Must | TTS + caption | Satu speaker pada satu saat, subtitle tetap bila suara unavailable; operator unlock audio, mute/skip; tidak ada suara tumpang tindih |
| FR-10 | Must | Kontrol | Setup sebelum live, pause/continue, kill AI/audio, skip, force SKU, hide avatar usernames, clear queue, mode demo/live jelas; tidak menampilkan key/log ketika captured |
| FR-11 | Must | Resilience | WS drop, timeout, malformed plan, overload, missing asset dan context lost punya state/fallback; tidak menambah listener/timer tanpa batas; 4h soak di HP menjadi gate |
| FR-12 | Must | Privasi & keselamatan merek | Key tidak dibundel, data minimal, moderation, perintah viewer bukan system instruction, tidak ada klaim palsu atau transaksi otomatis |
| FR-13 | Should | Keranjang virtual | Tambah/hapus dan hitung subtotal per penonton, status "simulasi — belum pesan"; reset/TTL; tersedia di fase commerce |
| FR-14 | Should | Arsip sesi | Ekspor agregat lokal exposure, pertanyaan, scene, fallback, biaya AI; pengukuran pesanan manual atau sumber tervalidasi |
| FR-15 | Should | Cerita berkelanjutan | Thread state singkat, recall beberapa event sebelumnya tanpa menyimpan pesan personal tanpa batas |
| FR-16 | Could | Multi-brand skin | Katalog & palette terpisah; reuse modul tanpa menggeneralisasi UI sebelum Tugu selesai |
| FR-17 | Must | Populasi + interaksi dinamis | pool, lifecycle enter/exit/appearance, 10 menit medium ≥4 perubahan jumlah dan ≥3 jumlah berbeda, min 2 interaksi antar NPC/staf dua turn dengan gesture; docs/11 |
| FR-18 | Must | Info toko Gending | Papan informasi in-world, card berkala, jawab lokasi/jam/kontak dari storeInfo; alamat/jam/nomor tepat, bukan CTA checkout |
| FR-19 | Must | Visual lock | HTML approved V2 sebagai baseline wajib M0+; screenshot full-bleed scene pada 432×768 dan 390×844; no dashboard / tiny viewport; scene same world dan setara visual V2 |

## Mode scene
- **EMPTY:** room fresh count 0; staf menjelaskan produk/info toko, NPC fiksi dapat berganti, event otonom tidak berhenti.
- **OBSERVE:** room count >0 atau event terbaru; kamera CCTV/shelf/door mengikuti NPC/proxy yang hanya lihat-lihat tanpa klaim perilaku nyata; sesekali wide dan promosi natural.
- **SERVE:** valid comment intent/antrean layanan; interrupt scene pada safe boundary dan kembali ke cerita.
- **EVENT:** aktivitas fiksi (dapat terjadi pada EMPTY/OBSERVE); scheduler layer, bukan menggantikan mode presence.
- **DEGRADED/PAUSED:** AI offline/WS unknown/renderer low quality; lokal bergerak, tidak mengklaim audience/stock; operator pause = stage idle, tanpa pesan baru dikirim.
Definisi formal dan prioritas di AI Director.

## Non-scope MVP
Tidak membuat APK LinkTok baru, checkout/payment gateway, auto pin TikTok Shop, deteksi transaksi atau klik dari LinkTok, scraping, simulasi kota/cabang, multiplayer fisik, inventory real-time, fotorealisme, game gacha/gift pay-to-buy, suara tiruan orang nyata, training LLM, live publik tanpa operator. No guarantees viral/konversi.

## KPI — ukur bukan karang
| Metric | Definisi/sumber | Target awal hipotesis |
|---|---|---|
| Respons komentar | p50/p95 dari accepted message sampai ack & jawaban pertama | ack <2s; first useful response p95 <15s ketika antrean ≤1 & AI sehat |
| Coverage SKU | SKU tampil ≥6s + identitas/harga jelas /35 (event `product_exposed`) | semua 35 dalam rolling 60 menit jika antrean memungkinkan |
| Viewer active rate | unique commenter valid / unique join observed; hanya proxy, tidak denominator penonton akurat | bandingkan baseline, no fixed sales promise |
| Live watch/retention, CTR, order, revenue | statistik asli TikTok Seller/live analytics, input/export manual & traffic comparable | A/B test, bukan estimasi app |
| Reliability | crash-free, missed scene, p95 FPS/latency, queue size, fallback, traffic AI | 4h soak pada HP target; target 30 FPS |
| Factual accuracy | ground-truth catalog / jawaban uji berlabel | 100% harga dan total; 0 unsupported claims pada golden set |

Experiment: dua/lebih sesi live durasi serupa & produk/hari/jam mendekati; bandingkan katalog konvensional vs Living Store, catat jumlah penonton, promosi, durasi, biaya AI dan sales report; hindari menyimpulkan kausalitas dari sesi tunggal. Jangan menggunakan pengenal pribadi untuk tracking lintas live.

## Definition of MVP
FR-01–12 dan FR-17–19 + cakupan produk; stage portrait full-bleed, AI opt-in dan fallback, demo + build siap impor. Uji fixture, real LinkTok simulation, uji screen share private/test dan 4h soak dengan catatan perangkat. Alur jualan hanya kanal terkonfirmasi. Rilis publik menunggu gate kebijakan/katalog/hak/owner.

## Baseline yang disetujui
Visual V2 = HTML di assets/reference/approved-v2/. Mockup ketiga aspirasi detail. Dokumen 04 menetapkan visual lock, dokumen 11 populasi/episode. Tidak ada pengembangan yang boleh kembali ke scene kecil atau room primitif. Informasi owner: Jalan Raya Gending, 50 M Barat Pabrik Sasa, pas depan Puskesmas Gending, selatan jalan; Buka Setiap Hari 08.00–20.30 WIB; 082379790836. Sumber tunggal data/store.json.storeInfo.
