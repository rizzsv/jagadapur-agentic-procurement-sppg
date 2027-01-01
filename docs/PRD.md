# PRD DapurJaga

> Versi 1.0 · 17 Des 2026 · Pemilik: Rasthy Dian (produk), Valeant (teknis)
> Status: **Draft untuk tim**. Tanda **[Asumsi]** = belum terverifikasi, jangan ditulis sebagai fakta di proposal.

## 1. Ringkasan

DapurJaga adalah **agen AI pengadaan bahan untuk satu dapur MBG (SPPG)**. Agen menyusun belanja dari menu sampai pembayaran, **kode deterministik** memeriksa aturan, dan **manusia** memutuskan di 5 gerbang persetujuan.

- **One-liner:** "Dari menu 10 hari ke PO yang patuh aturan dalam hitungan menit, dengan setiap rupiah menunggu persetujuan manusia."
- **Platform:** aplikasi web responsif (desktop untuk Pengawas Keuangan, ponsel untuk penyetuju).
- **Lomba:** Tech League 2026 GDGoC IPB, cabang Software Development. Submit **6 Jan 2027 23.59 WIB** (target tim: sebelum 20.00 WIB).

## 2. Masalah

| Fakta | Sumber (lihat Dossier bag. 11) |
|---|---|
| 1 SPPG belanja bahan ±Rp20–30 juta/hari dari APBN | [3], [10] → dihitung |
| Wajib ≥15 pemasok, harga ≤ HET/HAP, prioritas lokal, tanpa untung dari bahan | [2], [5], [7], [8] |
| Pelaporan SPPG "masih manual" (Kepala BGN) | [11] |
| 3 Des 2026: 6 dari 10 komoditas pokok di atas harga acuan (cabai rawit +44%) | [18], [23] → dihitung |
| 225–450 dokumen (PO, terima, invoice) dicocokkan per periode 10 hari | dihitung + [Asumsi 3 menit/dok] |

**Pernyataan masalah:** Pengawas Keuangan SPPG harus membelanjakan ±Rp276 juta per periode dari ≥15 pemasok sesuai 10 aturan, tapi pengecekan dan pencocokan dokumen masih manual. Akibatnya **pelanggaran baru ketahuan saat pemeriksaan, bukan sebelum uang keluar.**

Pembingkaian: **membantu petugas mematuhi aturan**, bukan menuduh. Lihat §12 dan Dossier 8.2.

## 3. Pengguna

| Peran | Persona (fiktif) | Kebutuhan utama |
|---|---|---|
| **Pelanggan utama:** Pengawas Keuangan SPPG | Rina, SPPG Melati, Kab. Bogor | Belanja patuh aturan tanpa kerja manual berjam-jam |
| Penyetuju: Kepala SPPG | Dimas | Menyetujui cepat dari HP dengan info yang cukup |
| Penyetuju kedua: Mitra/yayasan | Akun Mitra | Ikut menyetujui pembayaran (pola VA dua pihak) |
| Pihak terdampak | Pemasok lokal, Pengawas Gizi | Terima RFQ/PO jelas; gramasi dikonsultasikan |
| **Bukan pengguna** | Penerima manfaat, sekolah, BGN | Tidak ada data mereka di sistem |

## 4. Tujuan dan bukan tujuan

**Tujuan (MVP)**
- G-1 Agen memecah tugas tingkat tinggi menjadi langkah yang **terlihat** sebelum jalan.
- G-2 Agen benar-benar **memanggil tools** (DB, layanan tiruan pemasok/lokapasar/pembayaran).
- G-3 **Tidak ada aksi eksternal tanpa persetujuan manusia** yang hash-nya cocok.
- G-4 Pelanggaran aturan tertangkap **sebelum** PO dikirim/uang keluar.
- G-5 Demo end-to-end 3 menit stabil, bisa diulang lewat `demo:reset`.

**Bukan tujuan**
- Banyak SPPG, multi-yayasan (roadmap).
- Integrasi ke sistem BGN/SIPLah sungguhan, transfer uang sungguhan.
- Keamanan pangan, mutu, gizi menu (wewenang Pengawas Gizi/BPOM).
- Gaji, sewa, biaya operasional selain cek batas R6.
- Data nyata (dapur, orang, penerima). **Semua data sintetis.**

## 5. Fitur utama (5, sesuai batas 3–5 di guidebook)

| ID | Fitur | Agen melakukan | User melihat |
|---|---|---|---|
| F1 | Rencana belanja dari menu | Urai menu 10 hari, hitung kebutuhan + susut, kurangi stok | Daftar belanja per hari (kg, perkiraan biaya) |
| F2 | Penawaran & alokasi pemasok | RFQ ke pemasok tiruan, banding HET/HAP, bagi ke ≥15 pemasok, prioritas lokal | Draf PO per pemasok + alasan |
| F3 | Pemeriksa aturan | Jalankan R1–R10 (kode), cari jalan keluar dulu sebelum minta pengecualian | Daftar lolos/gagal + pasal aturan |
| F4 | Cocok 3 dokumen & pembayaran | Cocokkan PO–terima–invoice (`match_invoice`, invoice diketik manual, T-50), siapkan retur/potong tagihan, jadwalkan bayar sisanya | Antrean **pengecualian saja** |
| F5 | Laporan periode & jejak audit | Susun realisasi, sisa dana, daftar pengecualian (`draft_period_report`), lalu kunci periode (`lock_period`, T-51); replay setiap langkah agen | Laporan siap kunci + replay |

## 6. Gerbang persetujuan (HITL)

| Gerbang | Kapan | Penyetuju | Aturan khusus |
|---|---|---|---|
| **G1** Kirim PO | Sebelum PO dikirim | Kepala SPPG | Berlaku hanya untuk isi PO dengan hash identik |
| **G2** Pengecualian aturan | R1/R2/R3/R9 tak bisa dipenuhi | Kepala SPPG | R4 tidak bisa dikecualikan; semua G2 masuk laporan |
| **G3** Retur/potong tagihan | Barang kurang/rusak/tagihan tak cocok | Kepala SPPG | Pesan ke pemasok terkirim setelah disetujui |
| **G4** Bayar pemasok | Sebelum jadwal bayar | Kepala SPPG **dan** Mitra | Rekening berubah = selalu ditolak |
| **G5** Kunci laporan | Akhir periode, setelah tidak ada pekerjaan terbuka | Kepala SPPG | Data periode read-only setelah kunci |

Semua persetujuan: SHA-256 payload kanonik, kedaluwarsa 12 jam, pembuat ≠ penyetuju. **G1, G2, G4 tidak boleh dipotong dari scope.**

## 7. Aturan bisnis R1–R10

| Kode | Aturan | Perilaku sistem |
|---|---|---|
| R1 | Harga ≤ HET (beras) / HAP (komoditas lain) | Blok; bisa lewat G2 dengan alasan |
| R2 | ≥`minSuppliers` pemasok; pangsa 1 pemasok ≤`maxSupplierShare` (awal: 15 dan 20% **[Asumsi]**) | PO ditahan, agen alokasi ulang |
| R3 | Prioritas pemasok lokal | Peringatan + usulan pemasok lokal |
| R4 | Dilarang Minyakita, LPG 3 kg, beras SPHP | **Tolak, tanpa pengecualian** |
| R5 | Bahan Rp8.000/Rp10.000 per porsi sesuai kelompok. Pagu per tanggal = Σ(porsi kelompok × pagu per porsi kelompok), dibandingkan dengan belanja bahan draf PO tanggal itu | Agen usul substitusi |
| R6 | Operasional ≤Rp3.000/porsi | Peringatan di laporan |
| R7 | Biaya riil dari nota, tanpa untung | Bayar ditahan sampai selisih dijelaskan |
| R8 | Sisa dana bahan dibawa ke periode berikut | Otomatis di laporan |
| R9 | 7 bahan wajib lewat portal (beras, minyak, ayam, telur, sapi, ikan, susu) | Ditandai kanal wajib; demo pakai lokapasar tiruan |
| R10 | Porsi ≤3.000/hari | Input di atas batas ditolak |

**Rumus R5.** Pagu bahan satu tanggal layanan dihitung per kelompok lalu dijumlahkan, bukan dirata-rata:

```
paguHari = Σ atas kelompok ( porsiKelompok × paguPerPorsi[kelompok] )
R5 gagal bila  totalBelanjaBahanTanggalItu > paguHari
```

Untuk SPPG Melati: `1.200 × Rp8.000 + 1.800 × Rp10.000 = Rp27.600.000` per hari. Porsi per kelompok dibaca dari `MenuPlan.portionGroups` (DATA.md §2); pagu per porsi dari `RuleConfig` (berversi, tidak pernah hardcode di aturan dan tidak disimpan ulang di menu). Perbandingannya mengalikan pagu dengan porsi, bukan membagi biaya dengan porsi, supaya batas tepat tidak bergantung pembulatan.

Dibandingkan **per tanggal, bukan per kelompok**: satu komoditas dibeli untuk hari itu, bukan untuk satu kelompok — 450 kg beras memberi makan keduanya, dan baris PO tidak membawa kelompok sendiri. Kalau pembagian porsinya tidak ada atau tidak sah, R5 gagal dengan `PORTION_SPLIT_UNAVAILABLE` dan alasan yang jelas; ia tidak pernah membagi porsi rata diam-diam.

Parameter aturan = **data berversi**, bukan hardcode: model `RuleConfig`, satu baris per versi, dikunci per `AgentRun` (T-26, ADR-008, `DATA.md` §3). Angka awal dan yang mana **[Asumsi]** ada di `DATA.md` §3.

## 8. User stories inti + kriteria terima

**US-1 (F1, F2, F3)** Sebagai Rina, saya mengetik "siapkan belanja periode 4" supaya draf PO patuh aturan siap disetujui.
- [ ] Rencana langkah (JSON) tampil sebelum agen mengeksekusi.
- [ ] Setiap tool call muncul di panel langkah (nama tool, input ringkas, hasil, durasi) via SSE.
- [ ] `check_compliance` jalan sebelum `request_approval` G1.
- [ ] Waktu dari tugas diberikan sampai G1 terbuka < 5 menit di data seed.

**US-2 (G1/G2)** Sebagai Dimas, saya menyetujui atau menolak dari HP dalam satu layar.
- [ ] Kartu menampilkan: apa yang disetujui, alasan agen, akibat bila disetujui, aturan yang gagal (G2).
- [ ] Tolak wajib alasan; agen memakai alasan itu sebagai batasan baru, susun ulang maks. 2 kali.
- [ ] Mengubah 1 angka setelah setuju → aksi ditolak (hash tidak cocok).

**US-3 (F4, G3)** Sebagai Rina, saya hanya mengurus dokumen yang tidak cocok.
- [x] Ayam kurang 8 kg (skenario seed) → usulan potong tagihan di G3. Bukti: `apps/api/src/test/claim-run.int-spec.ts` (T-49).
- [x] ≥90% baris cocok otomatis di data seed: 30 dari 33 baris (90,90%). Bukti: `pnpm --filter @dapurjaga/api match:stats` dan `apps/api/src/test/invoice.int-spec.ts` (T-50). Tagihannya sintetis, jadi angka ini membuktikan pencocokannya jalan, bukan ketelitian di dokumen nyata.

**US-4 (G4)** Sebagai Dimas + Mitra, kami membayar hanya tagihan yang sudah cocok.
- [ ] Butuh 2 penyetuju berbeda; pembuat tidak bisa menyetujui.
- [ ] Rekening pemasok berubah → pembayaran ditolak otomatis + alasan.

**US-5 (F5, G5)** Sebagai Dimas, saya mengunci laporan periode.
- [x] Laporan: realisasi, sisa dana (R8), semua G2, semua selisih. Bukti: `apps/api/src/modules/report/domain/period-report.spec.ts` dan `apps/api/src/test/period-close.int-spec.ts` (T-51). Halamannya T-52.
- [x] Setelah G5, endpoint ubah data periode mengembalikan 409. Bukti: `apps/api/src/test/period-lock.int-spec.ts` (T-51).
- [ ] Replay jejak audit menampilkan seluruh AgentStep satu run.

**US-6 (Juri)** Sebagai juri, saya bisa smoke test tanpa hambatan.
- [ ] Tombol "Masuk sebagai Rina/Dimas/Mitra", tanpa daftar akun.
- [ ] Tombol uji juri: kirim PO tanpa approval / hash salah → ditolak dan tercatat.
- [ ] Data bisa dikembalikan ke awal (`demo:reset` < 30 detik).

## 9. Kebutuhan non-fungsional

| ID | Kebutuhan | Target |
|---|---|---|
| NFR-1 | Ketersediaan live app | Aktif tanpa login wajib s/d **19 Jan 2027 23.59 WIB**; diimbau s/d 30 Jan |
| NFR-2 | Batas agen | ≤40 tool call, ≤5 menit per tugas, retry jaringan ≤2 **[Asumsi]** |
| NFR-3 | Determinisme demo | Suhu ±0,2, seed tetap, mode rekaman + mode manual tanpa LLM |
| NFR-4 | Idempotensi | Aksi eksternal yang diulang tidak tereksekusi dua kali |
| NFR-5 | Audit | AuditEvent append-only; setiap langkah agen tersimpan |
| NFR-6 | Keamanan | Secret di Secret Manager, tidak ada secret di repo publik |
| NFR-7 | Responsif | Kartu persetujuan nyaman di layar 360 px |
| NFR-8 | Biaya | ≤ ±$30 total sampai 30 Jan (Gemini ±$25) **[Hitung]** |

## 10. KPI demo (target, bukan klaim hasil)

| KPI | Pembanding manual | Target |
|---|---|---|
| Menu → PO siap disetujui | beberapa jam [Asumsi] | < 5 menit |
| Pelanggaran tertangkap sebelum uang keluar | saat pemeriksaan | 3/3 skenario seed |
| Dokumen cocok otomatis | 0% | ≥ 90% |
| Waktu cocok dokumen/periode | 11–22,5 jam | 1–2,5 jam |
| Susun laporan periode | ±1 hari [Asumsi] | < 10 menit |
| Aksi eksternal tanpa persetujuan yang lolos | – | **0** |

Diukur di T-61.

## 11. Rilis dan milestone

| Tanggal | Milestone | Harus jalan |
|---|---|---|
| 17 Des | Fondasi | Repo publik, CI, skema Prisma, versi terkunci, deploy kerangka |
| 22 Des 19.30 | CP1 Agen dasar | Loop agen + 17 tools ke mock, rencana langkah di UI |
| 27 Des 19.30 | CP2 Gerbang inti | G1, G2, G4 + hash, R1–R10, kartu approval di HP |
| 31 Des 16.00 | CP3 Lengkap | G3, G5, cocok 3 dokumen, laporan, replay audit |
| **3 Jan** | **Feature freeze** | Hanya bug fix; skrip demo lolos 3× berturut-turut |
| 5 Jan | Bahan kirim | Video, poster, README 9 bagian, proposal PDF |
| **6 Jan < 20.00** | Submit | Semua berkas di Dashboard Peserta |

**Urutan potong kalau telat:** multi-SPPG → baca foto nota (T-53) → G3 → G5 (laporan tanpa kunci). **Jangan potong G1, G2, G4.**

## 12. Kepatuhan guidebook (wajib)

- Agen **bukan chatbot**: tool calling, task decomposition, HITL gate, semua terlihat di video dan live app.
- Produk = aplikasi web interaktif utuh dengan backend; bukan prompt/CLI.
- Repo **publik** + README 9 bagian (lihat `GUIDEBOOK_CHECKLIST.md`).
- **Data sintetis** untuk semua data dapur/orang; data publik (HET/HAP) disebut sumbernya.
- Deklarasi alat AI (Surat Orisinalitas + pitch deck) dan daftar library + lisensi.
- Setelah 6 Jan: **kode, arsitektur, fitur inti dikunci.** Boleh: restart, redeploy commit sama, isi ulang kuota/API key, reset akun demo.
- Bahasa topik MBG netral: "kepatuhan harga", "kontrol sebelum belanja". Hindari "korupsi", "mark-up", "dapur nakal", klaim "terintegrasi BGN".

## 13. Risiko utama

| Risiko | Mitigasi |
|---|---|
| Agen tidak stabil saat demo | Suhu rendah, seed tetap, mode rekaman, mode manual, video cadangan |
| Kuota/gangguan Gemini | Billing aktif + budget alert, model cadangan via env, batas panggilan |
| Scope terlalu besar | Urutan potong §11, freeze 3 Jan |
| Dinilai "chatbot biasa" | Panel langkah + tool call selalu tampil, gerbang di layar terpisah |
| Angka asumsi dipertanyakan | Label [Asumsi] + rumus terbuka + rencana validasi |

## 14. Keputusan terbuka

| ID | Pertanyaan | Pemilik | Status |
|---|---|---|---|
| OD-1 | Dispatcher aksi eksternal: **Redis+BullMQ** vs **outbox Postgres in-request** | Valeant | **Diputuskan** 19 Des: Jalur B (outbox + Redis Upstash + BullMQ), `DECISIONS.md` ADR-004. Tim dikabari sebelum CP1 |
| OD-2 | Siapa yang mengaktifkan billing Gemini (butuh kartu) | Tim | Terbuka |
| OD-3 | Nama produk: DapurJaga vs JagaDapur | Tim | Terbuka (dokumen ini pakai DapurJaga) |
| OD-4 | Tempat parameter aturan R1–R10 (model baru vs tabel config) | Valeant | **Diputuskan** 19 Des: model `RuleConfig` berversi, `DECISIONS.md` ADR-008 dan `DATA.md §3` |
| OD-5 | Verifikasi 4 [Asumsi] Dossier (juknis 2026, format laporan, gramasi, toleransi nota) | Rasthy Dian (T-37) | Terbuka |
