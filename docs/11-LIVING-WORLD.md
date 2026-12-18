# 11 — Living world, cast dinamis & interaksi
**Spesifikasi perilaku tambahan dari owner setelah menyetujui V2.** Angka waktu/pool di bawah adalah default usulan yang dapat disetel dan diuji, bukan angka viewer nyata.

## Tujuan
Ruang yang hidup, bukan enam karakter berjalan dalam loop selamanya. Jumlah karakter, komposisi, aktivitas, percakapan, dan kejadian berubah secara wajar; penonton pasif mendapat pengalaman mengamati, penonton aktif dapat memengaruhi adegan. Promosi tetap inti; event lucu memberi variasi tanpa harus selalu menjual secara paksa.

## Pemisahan presence vs cast
- `audience.roomCount`: agregat LinkTok bila fresh, null jika unknown; bukan jumlah avatar. Tidak ada leave event atau gerakan viewer nyata.
- `staff`: kasir Nara dan staf Dimas tetap berada di toko kecuali perubahan tugas (jangan hilangkan keduanya). Mereka bisa menyusun produk, memeriksa kemasan, ngobrol, menjawab telepon, menerima barang, membantu viewer.
- `npc_customer`: fiksi independen dari viewer. Walk-in, browse, tanya staf, bercanda dengan teman, tunggu, pergi. Berbagai look/kepribadian/suara.
- `viewer_proxy`: representasi ilustratif dari join/comment, alias anonim default, bukan klaim gerak/ucapan nyata. Pasif hanya browse/idle/look/leave ilustratif, tidak memalsukan pertanyaan, transaksi atau testimoni. Aktif menampilkan pertanyaan viewer yang valid dan telah dimoderasi (atau parafrase intent yang jelas) sebagai caption, staf menjawab. TTS viewer tidak otomatis membaca komentar mentah.
- `special_npc`: bos/manajer fiksi, kurir, tamu bertanya arah, orang ingin tukar uang, dll. Boleh sementara masuk dan keluar lewat pintu; bukan karyawan/pemilik nyata.
- Total aktor terlihat = staf + NPC + proxy + special. Max tier 4/6/8 (usulan); slot nonstaff **0 sampai max-2**. Reserve satu slot peristiwa/layanan bila memungkinkan, bukan memaksa slot kosong permanen. Saat penuh defer/retire NPC yang tidak sibuk di boundary; jangan teleport. `role` dan `appearanceId` terpisah sehingga variasi identitas visual dapat digunakan pada pool.

## Presence mode dan target ritme
| Kondisi | Perilaku wajib |
|---|---|
| Fresh room=0, tidak ada intent | Wide sebagai anchor, staf kerja/menjelaskan produk dan info toko. NPC fiksi boleh datang-pergi; contoh occupancy 2→3→2→5→2 dalam beberapa menit (medium). Tidak membuat avatar viewer palsu. Autonomous event tetap jalan, tidak menunggu komentar. |
| Positive room, diam/tidak ada comment | OBSERVE: kamera CCTV atau shelf/door mengikuti proxy/karakter yang hanya lihat-lihat, kadang wide/promo natural dari staf. Viewer tidak perlu komentar untuk melihat aktivitas. Bila hanya room count tanpa join, perlihatkan NPC fiksi, jangan buat identitas viewer. |
| Accepted comment / pertanyaan | SERVE: ack singkat, tentukan karakter staf/posisi dialog; bila kapasitas ada proxy dari pintu/eksisting menuju area layanan (tanpa blind teleport), close-up cashier/dialogue, offer/info store bila cocok, tanggapan AI atau resolver lokal; kembali ke event sebelum atau episode baru. Jangan menunda jawaban menunggu perjalanan panjang. |
| Unknown/stale/WS putus | Local autonomous; count disembunyikan, proxy retirement TTL, semua karakter fiksi tetap boleh bergerak. Bukan room=0 yang dipalsukan. |
| Event internal | Lapisan EVENT dapat terjadi dalam EMPTY atau OBSERVE, juga saat service safe boundary. AI menimbang scene, role dan resource. |

Default local clock: heartbeat 1s, occupancy recompute setiap 12–25s/ketika join/event; target dwell NPC 25–120s, cooldown antara arrivals 4–12s, maksimal 1 arrival/exit pada jalur sempit bersamaan. Jitter seeded untuk demo. Promosi/ask-help tetap muncul minimal tiap 60–90s ketika tidak dilayani; info toko initial setelah wide unobscured, lalu berkala 2–4 menit (usulan) atau pertanyaan. Jangan memaksa CCTV terus-menerus; shot penting menahan dialog/offer. No burst teleport. Room changes tidak langsung menghapus semua actor di tengah aksi.

## Lifecycle & resource
`INACTIVE → RESERVED → ENTERING → ACTIVE_BROWSE / ACTIVE_TASK ↔ INTERACTING → LEAVING → INACTIVE`.
- Pool ID slot stabil, `instanceGeneration` meningkat tiap reuse; alias/props/animation/queued callbacks dibersihkan. Slot reserved + entering + active + leaving diperhitungkan ke max; kapasitas menjalankan service bisa pakai staff saja bila penuh.
- Spawn/enter di luar ambang, bell optional, jalan ke standing slot (walk animation/turn). Despawn hanya setelah mencapai exit atau fallback off-camera jika nav error dicatat; jangan cut actor di layar. Stage reset/panic pengecualian seluruh scene.
- Path graph & radius collision, per node dan edge reservations, tidak melintas tabel/kasir; tiap browse area banyak standing slot. Queue menunggu, alternate route, timeout, release. Body/head face target, gaze and hand gesture saat inspect; prop ambil/letakkan pada jarak valid. Tidak ada objek/aktor hilang di tengah shot.
- Prioritas actor lock untuk dialog, jangan memindahkan karakter yang sedang bicara/memegang prop. Preemption cancel speech/animasi, release reservation, safe return prop, kembali idle/leave; story dapat berlanjut tanpa stale actor ID setelah reuse. Turun quality retire least-recent inactive/non-interacting NPC lalu proxy if required; preserve active scene participant hingga boundary.
- Engine owns population quotas & path, AI meminta `enter` untuk available reserved **fiction NPC** slot atau `exit` untuk active fiction NPC. Viewer proxies diatur presence controller saja. AI tidak menciptakan role/ID baru di luar inventory; slot role preset oleh engine, tidak spawn massal. Staff tidak dapat exit melalui AI. Scene action ID+generation harus cocok dengan snapshot dan revalidate tiap step.

## Event grammar, tidak dibatasi daftar
Ketika heartbeat memutuskan beat baru, AI menerima facts/capabilities: active/available roles, room mode, event cooldown, prop locations, who is doing what, past scenes, unfinished threads, aging SKU, queue. AI dapat menciptakan premis/dialogue/twist baru dari kombinasi aksi yang didukung, bukan memilih 4 cutscene tetap. LocalPlanner memakai seeded curated templates dan parameter berbeda sebagai fallback. Tidak usah memanggil API tiap frame, TTS per dialog; scene panjang dipecah multi-beat agar comments diprioritaskan.

| Contoh family | Alur fisik + interaksi + kamera | Peluang promosi alami |
|---|---|---|
| Telepon | bunyi → close kasir → angkat telepon → dialog fiksi (remote caller via phone_voice) → taruh → kembali wide | titipan varian, info toko, atau bahas kemasan |
| Bos mengecek toko | bos masuk via door → wide → two-shot dengan staf → tanya penjualan/display → response (angka aktual tidak tersedia) → periksa rak/keluar | staf membahas katalog, SKU belum dipromosikan |
| Tukar uang | tamu masuk → kasir tanya jawab lucu → gestur, tidak melakukan transaksi nyata → pergi/browse | hanya bila cocok, jelaskan opsi mini |
| Kurir | bell, pintu, jalan gudang, prop kardus, staf memberi petunjuk, kurir keluar | highlight bakpia/kemasan, bukan klaim restock nyata |
| Dua pengunjung | dua NPC memilih untuk keluarga/teman, berbincang, staf menerangkan perbedaan; reaksi/gesture | bandingkan pack dan harga nyata |
| Produk tertukar/label miring | staf notice, tunjukkan kotak, koreksi fakta tanpa mengubah harga | hero product detail |
| Tanya alamat/jam | tamu/penonton tanya, angle pintu/landmark board, staf jawab dari storeInfo | lokasi/jam dan kontak yang diberikan owner |
| Toko tenang | staf bereskan etalase, menyapa; telepon/bell, NPC masuk/keluar | demo rotasi SKU, prompt tanya anggaran |
| Kejadian baru | contoh teman terburu-buru, orang salah pintu, pelanggan bingung mini vs regular, bos minta latihan pitch, kemasan jatuh ringan, mencari dompet (fiksi), salah sebut rasa, tamu minta foto, staf debat susun etalase | tidak wajib offer di setiap beat; jika muncul fakta produk gunakan resolver |

Setiap event memiliki awal, aksi fisik, konsekuensi/respons karakter, penutup/unfinished thread, camera reason dan pilihan event berikut. Jangan memaksa penonton melihat promo berulang setiap 10 detik; jaga pacing. Tidak ada emergency atau klaim nyata yang menyesatkan; dialog aman dan singkat, jangan fake testimoni/GMV/pembelian. Contoh scene baru yang belum ada di seed harus bisa diekspresikan tanpa mengedit runtime code (capabilities tersedia). Aksi yang belum ada tidak boleh dibuat melalui kode AI.

## Active chat
- Prefix `..` adalah default opt-in usulan, boleh ubah ke all moderated comments dengan operator setting. Tanya produk, budget, paket, alamat/jam/kontak, bercanda, permintaan interaksi, tanggapan ke event; tidak hanya filter kata produk. 
- Service actor menjawab singkat natural, relevan, lucu bila sesuai; bisa ajukan klarifikasi 1 turn dan lanjut saat comment valid berikutnya (TTL). Gunakan resolver untuk harga/fakta storeInfo, bukan LLM angka. 
- Gift/like/follow/share memberi reaksi natural yang dibatasi rate, bukan transaksi atau paid queue. Join tidak harus memicu speech (pasif CCTV).
- Operator scenario simulator: set room 0/3/unknown, trigger join/comment, random event, force scene, pause, skip; manual spawn/despawn via bounded controller untuk QA saja. Real live tidak mengirim test event otomatis.

## Acceptance (M1 local, M3 LinkTok, M4 AI)
Dalam 10 menit demo seeded: jumlah actor aktif berubah ≥4 kali dan mencakup ≥3 jumlah berbeda pada medium (2, 3–4, 5–6); low min 2 distinct. Minimal 6 family event (termasuk 3 contoh owner), 4+ pergantian angle sebab aksi, dua interaksi antar NPC/staf (minimal dua turn + gesture), info toko, promo dan scene tenang. Uji room 0→positive silent→comment→0→unknown, burst 100 join, repeat join, TTL, queue/paths penuh, 2→6→4 saat quality berubah, preemption saat actor masuk/telepon/prop, stale generation. Assert no cap breach/ghost prop/duplicate actor/teleport/false viewer action. M4 live API test opt-in: dua konteks berbeda, satu plan naratif yang tidak tersedia sebagai fixed seed, data catalog/storeInfo benar; mock tests bukan bukti actual AI.
