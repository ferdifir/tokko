# 10 — Referensi pengembangan & dasar riset
Diakses/diperiksa 18 Desember 2026. Referensi menjadi panduan, bukan jaminan performa, izin, atau konversi. Referensi LinkTok adalah dokumentasi proyek yang disediakan user, bukan hasil pengujian APK.

## A. Sumber primer proyek
- assets/reference/02-01-cara-kerja.md: loopback dan delapan event LinkTok, mode WebSocket dan import scene.
- assets/reference/05-04-rakit-uji.md: pilih HTML (maks 5MB), import folder, /scene/ path, QA, perkiraan zona aman.
- assets/reference/08-07-lampiran.md: JSON field, `test` action, port 8080–8089 dan coins total.
- Project source Bab 3 (Master Prompt) berisi pembatasan scene sederhana yang eksplisit dapat berbeda dari proyek ini. Bukan kontrak network LinkTok; scoped override: modular build dan API AI disetujui konsep. Aset runtime tetap lokal.
- Tiga gambar user di assets/reference/pricelists: sumber nama/pack/harga referensi; cek contact sheet asli.

## B. Referensi teknis resmi
- Three.js WebGLRenderer: https://threejs.org/docs/pages/WebGLRenderer — set pixel ratio, rendering controls. Gunakan WebGL baseline dan probe HP.
- Three.js AnimationMixer: https://threejs.org/docs/pages/AnimationMixer — animasi tiap actor, mixer per instance.
- Three.js Animation System: https://threejs.org/manual/pages/animation-system.html — clips/actions, GLTFLoader and blending.
- Vite Building for Production: https://vite.dev/guide/build — relative base './', generated asset paths; smoke /scene/.
- MDN CORS: https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS — API jaringan lintas origin perlu dukungan server, auth header dapat trigger preflight.
- MDN SpeechSynthesis: https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesis — cari voice di perangkat, queue, cancel. Bukan jaminan TTS capture TikTok.
- MDN WebGLRenderingContext.isContextLost(): https://developer.mozilla.org/en-US/docs/Web/API/WebGLRenderingContext/isContextLost — context loss scenario; recovery/fallback.
- Provider/model M4: endpoint OpenAI-compatible KiosAPI `https://kiosapi.com/v1/chat/completions` diprobe 19 Des 2026 (18 model, 15 hidup, CORS `*`, `json_object`/`json_schema` per model, model mati 524). Bukti: `evidence/m4/provider-probe.json`; keputusan dan rantai fallback: docs/03-AI-DIRECTOR.md. Jangan embed master API key pada klien/repo; key diinput lewat modal dan tidak disimpan. Dokumentasi resmi provider/structured output dan harga aktual tetap perlu diverifikasi sebelum rilis publik.
- JSON Schema draft 2020-12: https://json-schema.org/draft/2020-12 — schema kontrak dalam paket; verifikasi validator runtime yang mendukung draft tersebut.

## C. Riset live-commerce (implikasi desain)
1. Razafinandrasana C. (2024), *Exploring the Factors Which Impact Impulse Purchase Intention in TikTok Live Streaming Shopping in Indonesia*, IJEC Studies 15(2), 383 responden yang eligible. DOI https://doi.org/10.7903/ijecs.2279. Studi survei & PLS-SEM: visualisasi, komunikasi, kemudahan, manfaat dan enjoyment berkaitan positif dengan purchase intention. Implikasi: product close-up, jawaban interaktif dan rekomendasi anggaran, bukan hiburan lepas produk.
2. *Socio-technical systems and trust transfer in live streaming e-commerce: analyzing stickiness and purchase intentions with SEM-fsQCA* (2024), Frontiers in Communication, 682 partisipan Indonesia. DOI https://doi.org/10.3389/fcomm.2024.1305409. Interaktivitas, entertainment, visualisasi berhubungan dengan cognitive trust yang menjembatani affective trust; kedua trust berkaitan dengan retention/purchase intention. Implikasi: world yang menarik, transparansi fiksi, price accuracy dan kemudahan menemukan produk.
3. Chandra M., Sukmaningsih D.W., Sriwardiningsih E. (2024), *The Impact of Live Streaming On Purchase Intention In Social Commerce In Indonesia*, Procedia Computer Science, 401 responden. DOI https://doi.org/10.1016/j.procs.2024.03.088. Perceived usefulness dan psychological distance berhubungan positif dengan purchase intention dalam model penelitian. Implikasi terutama: bantuan memilih produk, budgeting dan CTA nyata.

Keterbatasan: penelitian berbasis survei/model statistik, bukan uji kausal atas toko virtual AI Tugu Malang. Purchase intention bukan transaksi. Jangan memakai data tersebut sebagai klaim persentase peningkatan penjualan. Uji eksperimen kampanye asli dan catat metrik pembelian sumber terpercaya.

## D. Policy/platform (risiko yang perlu konfirmasi wilayah Indonesia)
- TikTok Help Center, konten AI: https://support.tiktok.com/id/using-tiktok/creating-videos/ai-generated-content — aturan label konten AI, khususnya visual/audio realistis; gunakan label virtual/AI sendiri dan cek mekanisme pengungkapan platform.
- TikTok Help Center, promoting brand/product/service: https://support.tiktok.com/en/business-and-creator/creator-and-business-accounts/promoting-a-brand-product-or-service — persyaratan content disclosure ketika promosi. Periksa pengaturan untuk format live/account.
- TikTok Shop Academy Malaysia, Non-Interactive Content: https://seller-my.tiktok.com/university/essay?knowledge_id=2070542820067089&lang=en — peringatan terhadap live minim interaksi, host tidak tampil dan konten repetitif; gunakan sebagai risk signal, bukan aturan spesifik Indonesia.
- TikTok Shop Academy Filipina, Non-Interactive Content: https://seller-ph.tiktok.com/university/essay?knowledge_id=7654203686192897&role=1 — menganggap kurangnya interaksi verbal real-time termasuk penggunaan suara rekaman/komputer dalam konteks tertentu sebagai berisiko. Ini dokumen regional lain, **tidak otomatis berlaku di Indonesia**.
- TikTok Shop Academy Malaysia, AI-Generated Content: https://seller-my.tiktok.com/university/essay?knowledge_id=6461832677721873&lang=en — contoh pedoman AI untuk promosi yang tidak boleh menyesatkan representasi produk. Bukan izin umum fully autonomous LIVE.

Belum ditemukan sumber resmi Indonesia yang secara eksplisit mengizinkan virtual host otomatis penuh untuk akun user. Jangan simpulkan permitted dari penelitian/aturan regional. Owner perlu periksa Seller Center/Academy Indonesia dan izin akun; jika kebijakan meminta host manusia real-time atau menolak voice sintetis, gunakan simulasi sebagai elemen visual pendamping manusia yang benar-benar memenuhi aturan, atau demo nonjualan. Operator harus mengawasi, label fiksi, pakai foto produk benar, tidak memalsukan transaksi.

## E. Acuan visual disetujui (prioritas di atas floorplan lama)
- assets/reference/approved-v2/Tugu-Malang-Living-Store-3D-Prototype.html — exact V2 disetujui, buka dan bandingkan setiap milestone.
- assets/reference/approved-v2/mockup-03-quality-target.png — konsep ketiga; target estetika detail, bukan background runtime.
- data/store.json.storeInfo — alamat, jam, kontak dari owner (18 Desember 2026); tidak memerlukan pencarian lokasi eksternal untuk menggunakan data ini.
- docs/11-LIVING-WORLD.md — update perilaku cast dinamis dan scene grammar dari diskusi. Referensi penelitian/teknis bagian atas diwarisi handoff v0.1, bukan pencarian ulang hari ini; verifikasi dokumentasi provider dan kebijakan terkini saat implementasi.
