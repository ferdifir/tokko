# Bab 4 — Rakit, Jalankan, dan Uji Simulasi di HP

## 4.1 Menyimpan kode hasil AI

Kamu akan mendapat satu blok kode HTML. Langkahnya:

1. Buka Acode, Spck, atau editor HP lain.
2. Buat folder proyek, misalnya `scene`.
3. Buat file `index.html` di dalamnya.
4. Tempel seluruh kode dari chatbot, lalu simpan.
5. Buat cadangan, misalnya `index.v1.html`, setiap kali kode berhasil berjalan.

Kamu tidak perlu menjalankan server lokal sendiri. Setelah file tersimpan, pindahkan ke `LinkTok`:

1. Di layar utama `LinkTok`, cari kartu **Halaman scene**.
2. Tekan **Pilih HTML**, lalu pilih `index.html` tadi. File disalin ke penyimpanan aplikasi (maks 5 MB).
3. Kalau halaman memakai CSS, JS, gambar, atau suara pendamping, tekan **Tambah aset** (bisa beberapa file sekaligus) atau **Impor folder** (subfolder ikut terbawa; `index.html` di akar folder diabaikan).
4. Setelah service berjalan, tekan **Buka halaman scene**. Chrome akan membuka:

```text
http://127.0.0.1:8080/scene/
```

Port mengikuti yang tertulis di kartu **Server event**. Di kartu Halaman scene, nama file dan jumlah aset yang tersimpan akan tampil; **Hapus file scene** dan **Hapus semua aset** tersedia kalau ingin mengulang dari bersih. Aset pendamping dirujuk dengan path relatif dari `index.html`, misalnya `<script src="app.js">` atau `<img src="assets/sprite.png">`.

## 4.2 Urutan menjalankan

Gunakan urutan ini setiap kali mulai menguji:

1. **Simpan kode** hasil AI sebagai `index.html` di editor HP.
2. **Pilih file di `LinkTok`** — kartu **Halaman scene → Pilih HTML** (tambah aset bila ada).
3. **Nyalakan Mode simulasi**, pilih mode **WebSocket** atau **Keduanya**, lalu tekan **Mulai**.
4. **Catat alamat WebSocket** di kartu Server event. Contoh: `ws://127.0.0.1:8080/live`.
5. **Buka halaman scene** lewat tombol **Buka halaman scene** di `LinkTok`. Chrome membuka `http://127.0.0.1:8080/scene/`. Jangan membuka file HTML langsung lewat `file://`, karena Chrome Android sering mengalihkannya ke `content://media/...` dan `localStorage` gagal berjalan.
6. **Periksa indikator sambungan** di halaman. Sebagian besar halaman hasil Master Prompt akan menampilkan status "tersambung" atau titik hijau.
7. **Buka halaman tes `LinkTok`** di tab lain (`http://127.0.0.1:8080/`) untuk memancing event.

Kalau langkah 6 belum tersambung, jangan lanjut ke pengujian event. Perbaiki sambungan dulu. Kesalahan paling sering adalah lupa menekan **Mulai** di `LinkTok`, atau salah mode (mode **Overlay** memang tidak membuka server).

## 4.3 Menguji tiap event dengan halaman tes

Halaman tes `LinkTok` punya tombol event palsu. Klik satu per satu dan lihat reaksi halaman scene di tab sebelahnya:

| Tombol di halaman tes | Yang harus terjadi di halaman scene |
|---|---|
| `follow` | Reaksi mengikuti nama penonton palsu |
| `gift` | Efek gift muncul, nilainya masuk bila ada papan skor |
| `like` | Meter atau latar bereaksi sesuai `count` |
| `share` | Reaksi share muncul |
| `join` | Sapaan atau penanda masuk muncul |
| `comment` | Komentar diproses sesuai aturan halaman |
| `room` | Jumlah penonton berubah |

Khusus `comment`, halaman tes menyediakan isian pesan. Uji beberapa variasi:

- Komentar biasa: `keren banget`
- Komentar dengan tag: `#hujan`
- Komentar dengan tanda petik: `"hidup itu seperti kopi"`
- Komentar berisi simbol atau tag HTML: `<b>tes</b>`
- Komentar kosong atau sangat panjang

Variasi terakhir penting untuk memastikan halaman tidak menampilkan HTML mentah dan tidak rusak.

## 4.4 Menguji tanpa halaman tes

Kalau halaman tes tidak bisa dibuka, kamu bisa mengirim event palsu dari komputer yang terhubung ke HP, atau dari Node.js. Contoh:

```javascript
const ws = new WebSocket("ws://127.0.0.1:8080/live");
ws.onopen = () => {
  ws.send(JSON.stringify({ action: "test", type: "follow" }));
  ws.send(JSON.stringify({ action: "test", type: "comment", message: "halo semua" }));
};
ws.onmessage = (e) => console.log(e.data);
```

Simpan sebagai `uji.js`, lalu jalankan `node uji.js`. Pesan `action: test` didukung untuk `follow`, `gift`, `like`, `share`, `join`, `comment`, dan `room`.

## 4.5 Menguji sambungan putus dan pulih

Live tidak selalu stabil. Halaman yang baik harus pulih sendiri.

1. Saat halaman scene terbuka dan tersambung, tekan **Hentikan** di `LinkTok`.
2. Halaman scene harus menunjukkan status terputus dan mencoba menyambung ulang.
3. Tekan **Mulai** lagi di `LinkTok`.
4. Dalam beberapa detik halaman harus tersambung kembali tanpa perlu di-refresh.

Kalau halaman macet di status terputus, periksa apakah kode benar-benar mencoba ulang port `8080–8089`, bukan hanya port yang pertama.

## 4.6 Menguji di atas aplikasi lain dan layar live

Setelah simulasi lolos, saatnya mencoba alur nyata:

1. Hentikan service di `LinkTok`.
2. Ganti mode ke **Keduanya** bila ingin popup bawaan juga tampil, atau tetap **WebSocket** bila hanya halaman scene.
3. Matikan Mode simulasi, isi username TikTok yang sedang live.
4. Tekan **Mulai**.
5. Buka Chrome dengan halaman scene, lalu pindah ke aplikasi TikTok dan mulai live dengan mode screen share.
6. Minta satu akun lain mengirim komentar, like, dan gift.

Beberapa hal yang perlu diperhatikan:

- **Jangan biarkan layar mati.** Atur waktu tidur layar ke "tidak pernah" selama pengujian.
- **Aktifkan mode Jangan Ganggu** agar notifikasi lain tidak muncul di layar live.
- **Kunci aplikasi di daftar recent** agar `LinkTok` dan Chrome tidak ditutup paksa.
- **Uji dengan akun tes dulu.** Jangan langsung live di akun besar dengan kode yang belum teruji.
- **Geser floating widget TikTok ke tepi.** Saat memakai mode Mobile Gaming / Screen Share, TikTok memunculkan ikon kamera atau komentar kecil yang ikut terekam bila dibiarkan di tengah layar.
- **Sembunyikan bilah alamat Chrome.** Buka menu Chrome lalu pilih **Tambahkan ke Layar Utama** (Add to Home Screen). Halaman akan terbuka seperti aplikasi penuh tanpa bilah URL, sehingga siaran terlihat bersih.

## 4.7 Opsional — Zona aman UI TikTok LIVE

Bagian ini **opsional**. Lewati saja kalau halaman scene hanya diuji di Chrome atau di layar terpisah. Lakukan kalau halaman scene akan ditumpuk di atas siaran TikTok LIVE di HP yang sama, karena UI TikTok akan menutupi sebagian layar.

**Tidak ada angka resmi dari TikTok untuk LIVE.** Angka safe zone yang sering dikutip (atas 130 px, bawah 484 px, kiri 44 px, kanan 140 px) berlaku untuk video/iklan In-Feed, **bukan** LIVE. Angka di bawah adalah estimasi komunitas dari pengukuran layar HP; anggap sebagai margin, bukan ukuran pasti.

Estimasi area yang tertutup UI TikTok LIVE pada kanvas 1080×1920:

| Zona | Yang menutupi | Estimasi cakupan |
|---|---|---|
| Atas | Avatar host, nama, jumlah penonton, tombol tutup | 12–15% → ±230–280 px |
| Bawah | Feed komentar, input, tombol gift/like/share | 25–36% → ±480–690 px |
| Kanan (dari tengah ke bawah) | Hati/like dan gift combo | 12% → ±130 px |
| Tengah | Kosong — area paling aman | Y ±280–1240 px (±50% tinggi) |

Pedoman praktis:

- Taruh konten penting di **tengah-atas**, kira-kira Y 280–1240 px pada kanvas 1080×1920.
- Jangan taruh teks penting di **kuartal bawah** (di bawah ±1240–1400 px) atau di **tepi kanan bagian bawah**.
- Gift alert dan goal bar paling aman di tengah atau tepat di bawah header (±260 px dari atas), bukan di pojok.
- Label minimal ±500–600 px lebarnya di kanvas 1080 agar terbaca di HP.
- `env(safe-area-inset-top)` dan `env(safe-area-inset-bottom)` hanya menangani notch/gesture bar HP, **bukan** UI TikTok.
- Posisi UI bergeser antar versi aplikasi, rasio layar, ukuran font sistem, dan jumlah komentar. Verifikasi dengan live tes singkat di HP.

Kalau ingin menerapkannya, kamu bisa meminta chatbot menyesuaikan tata letak tanpa mengubah logika. Kirim prompt tambahan ini ke percakapan yang sama:

```text
Ubah HANYA posisi dan batas tata letak halaman. Jangan mengubah logika WebSocket, penanganan event, atau keamanan teks.

Anggap halaman ditampilkan di atas UI TikTok LIVE pada kanvas portrait 9:16, dengan estimasi area tertutup: atas 14% tinggi layar, bawah 34% tinggi layar, dan tepi kanan 13% lebar layar mulai dari tengah ke bawah.

Terapkan:
1. Definisikan variabel CSS --safe-top: 14vh; --safe-bottom: 34vh; --safe-right: 13vw; dan pakai di seluruh elemen HUD, sapaan, dan lampion.
2. Letakkan HUD (jumlah penonton/status) di bawah --safe-top dan tidak melewati --safe-right.
3. Letakkan sapaan follow/share/join di atas --safe-bottom.
4. Batasi kemunculan lampion dan efek gift di antara --safe-top dan --safe-bottom, dan jangan sampai masuk tepi kanan.
5. Teks penting tetap berada di tengah-atas layar; jangan ada elemen penting di kuartal bawah.
6. Tampilan harus tetap enak dilihat saat tidak ada event dan tidak ada elemen yang keluar layar.

Kembalikan kode utuh yang sudah diubah dalam satu blok kode.
```

Setelah kode baru dipasang, uji ulang Bab 4.3 dan lihat hasilnya di HP dengan UI TikTok aktif. Kalau ada elemen yang masih tertutup, geser ke atas atau ke tengah, lalu minta chatbot menyesuaikan lagi.

## 4.8 Checklist sebelum Go Live

- [ ] Semua event di Bab 4.3 sudah diuji dan bereaksi benar.
- [ ] File HTML sudah dipilih di kartu **Halaman scene** dan aset pendamping ikut termuat.
- [ ] Komentar dengan simbol HTML tidak merusak halaman.
- [ ] Sambungan pulih otomatis setelah `LinkTok` dihentikan dan dimulai lagi.
- [ ] Port berpindah dengan benar saat port utama bentrok.
- [ ] Halaman tetap enak dilihat saat tidak ada event.
- [ ] Halaman tidak error saat menerima event yang tidak dikenal.
- [ ] Tidak ada permintaan jaringan selain WebSocket `LinkTok`.
- [ ] Tampilan muat di layar portrait dan teks terbaca.
- [ ] Layar tidak tidur, notifikasi lain dimatikan, aplikasi dikunci.
- [ ] Akun tes sudah mencoba alur penuh.

Kalau ada yang gagal, jangan langsung menyalahkan AI atau `LinkTok`. Bab 5 berisi cara mencari penyebabnya dengan cepat.
