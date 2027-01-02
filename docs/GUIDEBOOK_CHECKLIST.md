# Checklist kepatuhan guidebook Tech League 2026

> Sumber: Guidebook Tech League 2026 (Software Development). Cek ulang ke guidebook resmi sebelum submit; jika beda, guidebook yang berlaku.

## 1. Tenggat

| Tanggal (WIB) | Apa |
|---|---|
| 3 Jan 2027 | Freeze fitur internal tim |
| 6 Jan 2027 23.59 | Submit semua karya (target tim < 20.00) → kode dibekukan |
| 11–19 Jan 2027 | Voting Juara Favorit (poster di Instagram, QR aktif) |
| 16 Jan 2027 23.59 | Upload pitch deck (finalis) |
| 17 Jan 2027 | Final via Zoom: 10 mnt presentasi + live demo, 10 mnt tanya jawab |
| 19 Jan 2027 23.59 | Batas minimal app, video, QR tetap aktif |
| 30 Jan 2027 | Awarding: app diimbau tetap aktif |

## 2. Karya yang dikumpulkan (Dashboard Peserta)

- [ ] **Proposal Teknis** (PDF ≤ 10 MB) — `SoftDev_Nama Tim_Nama Ketua Tim_Proposal`
- [ ] **Poster Karya** — `SoftDev_Nama Tim_Nama Ketua Tim_Poster`
- [ ] **Surat Pernyataan Orisinalitas** (template resmi, ditandatangani ketua)
- [ ] **Tautan repositori** publik (GitHub/GitLab)
- [ ] **Tautan aplikasi berjalan** (URL live, tanpa login atau dengan akun demo)
- [ ] **Video demonstrasi** (YouTube unlisted / Drive "Anyone with the link")

## 3. Proposal Teknis

- [ ] Bab A–I sesuai guidebook
- [ ] Times New Roman 14 (judul) / 12 (isi), spasi 1,5
- [ ] Margin kiri 4 cm, atas/kanan/bawah 3 cm
- [ ] Isi ≤ 10 halaman; daftar pustaka IEEE ≤ 1 halaman; lampiran ≤ 5 halaman
- [ ] Lampiran: 3–6 screenshot; potongan kode ≤ 10 baris, Courier New 10 pt
- [ ] Istilah asing dicetak *miring*
- [ ] Deklarasi alat AI yang dipakai dan untuk apa
- [ ] Deklarasi bagian dari proyek lama (jika ada)
- [ ] Semua data pribadi sintetis; sumber data publik disebut

## 4. Repositori (README wajib 9 bagian)

- [ ] (1) Project header — sudah ditulis; menunggu URL live, API, video, dan proposal (`BELUM_ADA_URL_*`)
- [x] (2) Key features
- [x] (3) Tech stack
- [x] (4) System prerequisites
- [x] (5) Environment variables
- [ ] (6) Getting started — sudah ditulis; langkah yang butuh Postgres belum dijalankan di lokal
- [ ] (7) Usage example — sudah ditulis; urutan `curl` belum dijalankan dari ujung ke ujung
- [x] (8) Demo credentials
- [ ] (9) License & acknowledgments (termasuk daftar library dan alat AI, T-72/T-73) — lisensi dan daftar library selesai; menunggu deklarasi alat AI (`BELUM_DIISI_T73`)
- [x] Repo publik, tanpa secret

## 5. Aplikasi berjalan

- [ ] URL web aktif tanpa hambatan otorisasi, atau dengan akun demo
- [ ] Aktif minimal sampai 19 Jan 2027 23.59 WIB; diimbau sampai 30 Jan
- [ ] Versi live = versi repo = versi video saat submit

## 6. Video demonstrasi

- [ ] 90 detik – 3 menit (di luar rentang: −5 poin), ≥ 720p
- [ ] Satu take berkelanjutan, tanpa potongan yang menyembunyikan error
- [ ] Urutan: alur pengguna inti end-to-end → eksekusi agen nyata (tool calling terlihat) → titik persetujuan manusia sebelum aksi kritis
- [ ] Data sintetis/dummy
- [ ] Aktif minimal sampai 19 Jan 2027 23.59 WIB

## 7. Poster

- [ ] Potret 4:5, 1080 × 1350 px, JPG/PNG ≤ 5 MB
- [ ] Identitas tim, judul karya, arsitektur atau fitur utama, visual antarmuka
- [ ] QR ke video/repo/app, bisa dibuka tanpa login, aktif sampai 19 Jan 2027

## 8. Final (jika lolos)

- [ ] Pitch deck ≤ 15 slide, upload sebelum 16 Jan 23.59, memuat deklarasi AI/library
- [ ] Live demo dari app nyata (bukan video), semua oleh anggota terdaftar
- [ ] Video cadangan siap; waktu pemulihan kendala maks. 2 menit
- [ ] Semua penyaji mampu menjelaskan kode, arsitektur, dan logika agen

## 9. Setelah freeze: boleh vs tidak

| Boleh | Tidak boleh |
|---|---|
| Restart, redeploy commit yang sama | Ubah kode, fitur inti, arsitektur |
| Perpanjang hosting, isi ulang kuota/API key | Migrasi skema baru |
| Reset/tambah akun demo dummy | Mengganti versi yang dinilai |
| Rekam video cadangan dari versi beku | – |

## 10. Sanksi utama

- Format/durasi tidak sesuai → pengurangan nilai (mis. −5 poin).
- AI atau karya pihak lain **tanpa deklarasi**, plagiarisme, pemalsuan data → **diskualifikasi**.
- Pelanggaran satu anggota berlaku untuk seluruh tim.
