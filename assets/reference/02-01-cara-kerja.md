# Bab 1 — Cara Kerja & Persiapan 10 Menit (HP Only)

## 1.1 Tiga bagian yang saling terhubung

Bayangkan live TikTok sebagai keramaian. Setiap ada penonton masuk, berkomentar, memberi like, atau mengirim gift, keramaian itu mengeluarkan sinyal. Tugas kita adalah menangkap sinyal tersebut lalu mengubahnya menjadi reaksi di layar.

Ada tiga bagian:

```
TikTok Live
    │  follow, comment, gift, like, share, join, room
    ▼
LinkTok (HP yang sama)
    │  WebSocket lokal: ws://127.0.0.1:8080/live
    │  Server file lokal: http://127.0.0.1:8080/scene/
    ▼
Halaman HTML/JS milikmu
    │  gambar, suara, animasi, teks
    ▼
Layar live (di-capture TikTok)
```

- **TikTok** adalah sumber event. Aplikasi TikTok sendiri yang menangkap layar saat live, jadi `LinkTok` tidak perlu merekam atau meng-encode apa pun.
- **`LinkTok`** membaca event TikTok Live, menampilkannya sebagai overlay bila diminta, dan menyiarkannya lewat WebSocket lokal.
- **Halaman HTML/JS** adalah panggungmu. Halaman ini bisa berupa apa saja: layar kutipan, game mini, papan peringkat, atau panggung 3D. `LinkTok` sekaligus menyajikannya lewat `/scene/`, jadi Chrome cukup membuka alamat itu.

Karena WebSocket hanya mendengarkan di `127.0.0.1`, semua komunikasi terjadi di dalam HP yang sama. Tidak ada port yang dibuka ke Wi-Fi atau internet. Ini disengaja: lebih aman dan tidak bergantung pada jaringan.

## 1.2 Tiga mode LinkTok

`LinkTok` punya tiga pilihan mode di layar utama:

| Mode | Overlay popup | Server WebSocket | Izin overlay |
|---|---|---|---|
| **Overlay** | Hidup | Mati | Wajib |
| **WebSocket** | Mati | Hidup | Tidak wajib |
| **Keduanya** | Hidup | Hidup | Wajib |

- Pilih **WebSocket** kalau kamu hanya butuh halaman HTML/JS bereaksi dan tidak ingin popup bawaan menutupi layar.
- Pilih **Overlay** kalau kamu hanya ingin popup + TTS bawaan `LinkTok`.
- Pilih **Keduanya** kalau ingin popup bawaan dan halaman scene berjalan bersamaan.

Pilihan mode disimpan otomatis dan **dikunci selama service berjalan**. Kalau ingin mengganti mode, tekan **Hentikan** dulu, baru pilih mode lain.

## 1.3 Delapan sinyal penonton

`LinkTok` mengirim delapan jenis event dalam format JSON. Bentuk lengkapnya ada di Lampiran, tetapi ringkasnya:

| Event | Isi utama | Kapan muncul |
|---|---|---|
| `comment` | `username`, `message` | Penonton menulis komentar |
| `gift` | `username`, `giftName`, `count`, `coins` | Penonton mengirim gift |
| `like` | `username`, `count` | Gelombang like (1–5 per event) |
| `follow` | `username` | Penonton baru mengikuti |
| `share` | `username` | Penonton membagikan live |
| `join` | `username` | Penonton masuk ruang live |
| `room` | `count` | Jumlah penonton di ruang |
| `status` | `state`, `message` | Status sambungan ke TikTok |

Setiap event juga membawa `ts` dalam milidetik. Anggap saja delapan sinyal ini sebagai bahan mentah. Bab 2 akan membantu mengubahnya menjadi ide.

## 1.4 Persiapan 10 menit

### Langkah 1 — Pasang dan buka LinkTok

Pasang APK `LinkTok`, lalu buka. Di layar utama ada kartu izin berisi tiga baris:

- **Tampil di atas aplikasi lain** — hanya wajib untuk mode Overlay dan Keduanya.
- **Notifikasi** — agar service foreground tidak dimatikan diam-diam.
- **Bebas dari baterai** — agar Android tidak menghentikan service saat layar terkunci.

Di HP Xiaomi, Oppo, Vivo, atau Realme, aktifkan juga **autostart** dan **kunci aplikasi** di daftar recent. Tanpa itu, Android sering mematikan service di tengah live.

### Langkah 2 — Pilih mode WebSocket

Di kartu **Mode**, pilih **WebSocket**. Untuk mode ini kamu tidak perlu memberi izin overlay. Kalau nanti ingin popup bawaan juga muncul, hentikan service dan pilih **Keduanya**.

### Langkah 3 — Nyalakan mode simulasi dan tekan Mulai

Nyalakan saklar **Mode simulasi** agar `LinkTok` memancarkan event palsu tanpa perlu akun TikTok. Tekan **Mulai**.

Di kartu **Server event** akan tampil:

- Status **Server aktif**.
- Alamat WebSocket, biasanya `ws://127.0.0.1:8080/live`.
- Tombol **Salin** dan **Buka halaman tes**.

Kalau port 8080 sedang dipakai aplikasi lain, `LinkTok` otomatis mencoba 8081 sampai 8089. Selalu pakai alamat yang tertulis di kartu Server event, bukan hafalan.

### Langkah 4 — Buka halaman tes

Tekan **Buka halaman tes**. Browser akan membuka `http://127.0.0.1:8080/`. Di sana ada tombol-tombol untuk memancing event palsu dan log JSON real-time. Halaman ini adalah alat uji pertamamu: kalau log di halaman tes bergerak, berarti `LinkTok` sudah bekerja.

### Langkah 5 — Siapkan halaman scene di LinkTok

Kamu tidak perlu memasang server lokal atau Termux. `LinkTok` sudah punya server file sendiri yang berjalan bersama server event (mode **WebSocket** atau **Keduanya**).

1. Simpan kode HTML dari chatbot sebagai `index.html` memakai editor HP seperti Acode atau Spck.
2. Di layar utama `LinkTok`, cari kartu **Halaman scene**, lalu tekan **Pilih HTML** dan pilih file `index.html` tadi.
3. Kalau halaman memakai file pendamping (CSS, JS, gambar, suara), tambahkan lewat **Tambah aset** atau **Impor folder**.
4. Setelah service berjalan, tekan **Buka halaman scene**. Chrome akan membuka `http://127.0.0.1:8080/scene/` (port mengikuti kartu Server event).

Halaman disajikan dari HP yang sama, jadi tetap bisa diuji berdampingan dengan halaman tes `LinkTok`.

Kenapa tidak langsung buka file HTML dengan `file://`? Chrome Android modern sering mengalihkan `file://` ke `content://media/...`, sehingga `localStorage` dan beberapa fitur browser gagal berjalan. Halaman juga akan terblokir begitu memakai modul JavaScript, `fetch`, atau beberapa file terpisah. Karena itu, pakai fitur **Halaman scene** di `LinkTok` sejak awal.

Kalau halaman memakai file pendamping, tulis path-nya relatif terhadap `index.html` — misalnya `style.css`, `app.js`, atau `assets/gambar.png`. Halaman disajikan di folder `/scene/`, jadi path yang diawali garis miring (`/style.css`) akan menunjuk ke akar server dan tidak ditemukan.

## 1.5 Cek kesiapan

Centang semuanya sebelum lanjut:

- [ ] `LinkTok` terpasang dan bisa dibuka.
- [ ] Mode **WebSocket** aktif dan service berjalan.
- [ ] Kartu Server event menampilkan **Server aktif** dan alamat WebSocket.
- [ ] Halaman tes terbuka dan menampilkan log saat tombol event palsu ditekan.
- [ ] Kartu Halaman scene menampilkan nama `index.html` (dan aset pendamping bila ada).
- [ ] Tombol **Buka halaman scene** membuka `http://127.0.0.1:8080/scene/` di Chrome.
- [ ] Satu chatbot AI gratis sudah terbuka di tab lain.

Kalau semua sudah tercentang, kamu siap meracik ide di bab berikutnya.
