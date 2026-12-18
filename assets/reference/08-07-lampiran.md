# Lampiran — Contekan JSON & Template Reset Chat

## A. Alamat dan port

| Hal | Nilai |
|---|---|
| WebSocket | `ws://127.0.0.1:8080/live` |
| Port cadangan | `8080` sampai `8089`, dicoba berurutan |
| Halaman tes | `http://127.0.0.1:8080/` |
| Halaman scene | `http://127.0.0.1:8080/scene/` |
| Batas jaringan | Loopback saja, satu HP yang sama |
| Mode yang membuka server | **WebSocket** dan **Keduanya** |

Alamat `/scene` tanpa garis miring di akhir otomatis diarahkan ke `/scene/` agar path aset relatif tetap benar.

Selalu pakai alamat yang tertulis di kartu **Server event** pada layar utama `LinkTok`.

## B. Kontrak event

Setiap pesan adalah satu objek JSON.

### follow

```json
{"type":"follow","username":"@budi","ts":1797337187288}
```

### gift

```json
{"type":"gift","username":"@budi","giftName":"Rose","count":1,"coins":1,"ts":1797337187288}
```

`count` adalah jumlah gift. `coins` adalah total nilai koin untuk pengiriman itu.

### like

```json
{"type":"like","username":"@ani","count":5,"ts":1797337187288}
```

`count` adalah jumlah like pada gelombang tersebut, biasanya 1 sampai 5. Popup overlay bawaan menggabungkan like sampai ambang tertentu, tetapi event WebSocket tetap dikirim per gelombang.

### share

```json
{"type":"share","username":"@ani","ts":1797337187288}
```

### join

```json
{"type":"join","username":"@dewi","ts":1797337187288}
```

### comment

```json
{"type":"comment","username":"@e","message":"keren","ts":1797337187288}
```

`message` adalah teks bebas penonton. Filter komentar di Alert pack hanya memengaruhi popup overlay; event `comment` tetap dikirim ke WebSocket walaupun tidak lolos filter.

### room

```json
{"type":"room","count":120,"ts":1797337187288}
```

### status

```json
{"type":"status","state":"connected","message":"..."}
```

Beberapa versi juga mengirim event internal bertipe `server` dengan `state` bernilai `ready` atau `stopped`. Halaman yang baik mengabaikan tipe yang tidak dikenal tanpa error.

### Tabel ringkas field

| Tipe | Field wajib | Field opsional |
|---|---|---|
| `follow` | `type`, `username` | `ts` |
| `gift` | `type`, `username`, `giftName`, `count`, `coins` | `ts` |
| `like` | `type`, `username`, `count` | `ts` |
| `share` | `type`, `username` | `ts` |
| `join` | `type`, `username` | `ts` |
| `comment` | `type`, `username`, `message` | `ts` |
| `room` | `type`, `count` | `ts` |
| `status` | `type`, `state` | `message` |

## C. Mengirim event palsu

Klien boleh mengirim perintah berikut ke WebSocket:

```json
{"action":"test","type":"follow"}
{"action":"test","type":"gift"}
{"action":"test","type":"like"}
{"action":"test","type":"share"}
{"action":"test","type":"join"}
{"action":"test","type":"comment"}
{"action":"test","type":"room"}
{"action":"test","type":"comment","message":"teks bebas"}
```

Tanpa `message`, halaman tes memakai contoh komentar bawaan. Perintah `test` didukung saat `LinkTok` berjalan dengan mode simulasi maupun mode biasa.

## D. Template reset chat

Gunakan saat percakapan dengan chatbot sudah terlalu panjang, AI mulai lupa kontrak, atau hasilnya makin berantakan.

```text
Kita mulai ulang. Lupakan percakapan sebelumnya.

Berikut ringkasan proyek saya:
- Nama: [nama halaman]
- Tujuan: [satu kalimat]
- Event yang dipakai: [daftar tipe event]
- Yang sudah berjalan: [daftar singkat]
- Yang bermasalah: [gejala]

Kontrak event LinkTok:
{"type":"follow","username":"@budi","ts":...}
{"type":"gift","username":"@budi","giftName":"Rose","count":1,"coins":1,"ts":...}
{"type":"like","username":"@ani","count":5,"ts":...}
{"type":"share","username":"@ani","ts":...}
{"type":"join","username":"@dewi","ts":...}
{"type":"comment","username":"@e","message":"keren","ts":...}
{"type":"room","count":120,"ts":...}
{"type":"status","state":"connected","message":"..."}

Aturan: satu file HTML mandiri, tanpa backend, tanpa fetch, tanpa library atau font dari internet, WebSocket hanya ke ws://127.0.0.1:8080/live dengan percobaan port 8080-8089, sambung ulang tiap 2,5 detik, semua teks penonton lewat textContent.

Tolong [tugas baru]. Kembalikan kode utuh.
```

## E. Contekan kartu Halaman scene

Kartu **Halaman scene** di layar utama `LinkTok` menggantikan server lokal terpisah:

| Tombol | Fungsi |
|---|---|
| **Pilih HTML** | Menyalin satu file HTML (maks 5 MB) ke penyimpanan aplikasi |
| **Buka halaman scene** | Membuka `http://127.0.0.1:<port>/scene/` di browser |
| **Hapus file scene** | Menghapus HTML; `/scene/` kembali 404 sampai ada file baru |
| **Tambah aset** | Memilih beberapa file pendamping sekaligus (CSS, JS, gambar, suara) |
| **Impor folder** | Menyalin satu folder beserta subfoldernya; `index.html` di akar folder diabaikan |
| **Hapus semua aset** | Mengosongkan aset pendamping tanpa menyentuh HTML |

- Halaman dan aset hanya tersedia saat service berjalan dalam mode **WebSocket** atau **Keduanya**.
- Path aset ditulis relatif dari `index.html`, misalnya `style.css` atau `assets/sprite.png`.
- Berkas HTML/CSS/JS/JSON dikirim tanpa cache (`no-store`), jadi suntingan langsung terlihat setelah muat ulang.
- Berkas yang mencoba keluar dari folder scene (`../`, `%2e%2e`, path absolut) ditolak dengan kode 403.

## F. Contekan pemeriksaan cepat

| Pertanyaan | Jawaban cepat |
|---|---|
| Kenapa server tidak terbuka? | Mode mungkin masih **Overlay**. Ganti ke **WebSocket** atau **Keduanya**, hentikan dulu service-nya. |
| Kenapa `/scene/` 404? | Belum ada HTML yang dipilih. Tekan **Pilih HTML** di kartu Halaman scene. |
| Kenapa CSS atau gambar tidak muncul? | Path aset diawali `/` atau file belum ditambahkan lewat **Tambah aset** / **Impor folder**. |
| Kenapa port bukan 8080? | Port 8080 sedang dipakai. Pakai alamat di kartu Server event dan pastikan halaman mencoba 8080–8089. |
| Kenapa event masuk di halaman tes tapi tidak di halaman saya? | Periksa nama field dan tipe event. Mulai chat baru dengan Master Prompt bila perlu. |
| Kenapa suara tidak berbunyi? | Browser butuh satu sentuhan pengguna sebelum memutar audio. Tambahkan tombol aktifkan suara. |
| Kenapa halaman lambat? | Terlalu banyak elemen atau animasi. Batasi jumlah reaksi dan bersihkan elemen lama. |
| Apakah perlu API key? | Tidak. Halaman scene hanya bicara dengan WebSocket lokal. API key hanya relevan untuk sumber TikTok di dalam `LinkTok`. |

## G. Istilah

- **Event** — satu pesan JSON dari `LinkTok`, misalnya satu komentar.
- **Payload** — isi event, misalnya `username` dan `message`.
- **WebSocket** — saluran dua arah yang tetap terbuka antara `LinkTok` dan halaman.
- **Loopback** — alamat `127.0.0.1` yang hanya bisa diakses dari HP yang sama.
- **Mode simulasi** — event palsu dari `LinkTok` untuk pengujian tanpa TikTok.
- **Halaman scene** — fitur `LinkTok` yang menyajikan satu file HTML milikmu (dan aset pendampingnya) di `http://127.0.0.1:<port>/scene/`.
- **Alert pack** — pengaturan popup bawaan `LinkTok` (ikon, judul, posisi, ukuran, suara).
- **Master Prompt** — prompt panjang di Bab 3 yang menjelaskan kontrak dan batasan ke chatbot.
