# Strategi pengujian

> Fokus: aturan dan gerbang harus terbukti benar. UI cukup smoke test.

## 1. Piramida

| Level | Alat | Isi | Target |
|---|---|---|---|
| Unit | Jest 30 (api), Vitest 5.1.2 (web/shared) | R1–R10, solver alokasi, hash kanonik, state machine run/approval | Domain ≥ 90% line coverage |
| Integrasi | Jest + Postgres (Docker/Neon branch) | Tool executor, gerbang G1–G5, outbox, idempotensi, transaksi | Semua gerbang |
| Agen (eval) | Jest, `AGENT_MODE=replay` | Golden run: rencana → PO → nota → laporan | Lulus di CI tanpa memanggil Gemini |
| E2E smoke | Playwright 1.66 | Login demo, jalankan run, setujui G1, lihat audit | Jalan ke URL live setelah deploy |

## 2. Kasus wajib (T-30, T-45)

**Aturan:**
- R1 harga di atas HET/HAP → ditandai, butuh G2.
- R4 barang terlarang (Minyakita) → ditolak, tidak bisa dikecualikan.
- Pangsa satu pemasok > 20% → solver memecah.
- Target pemasok lokal ≥ 50% **[Asumsi]** terpenuhi pada seed.
- Selisih nota > toleransi → pengecualian (G3).

**Gerbang:**
- Kirim PO tanpa approval → 403 (uji juri).
- Payload berubah setelah approve → ditolak (hash).
- Approval kedaluwarsa (> 12 jam) → ditolak.
- Approval dipakai ulang → tidak ada PO ganda.
- Pembuat = penyetuju → ditolak.
- G4 dengan satu penyetuju → belum boleh bayar.
- Rekening pemasok berubah → G4 menolak.

**Agen:**
- Melebihi 40 tool call → berhenti dengan status jelas.
- Gemini error → retry 2x, lalu FAILED + bisa lanjut mode manual.
- Teks injeksi di data pemasok tidak mengubah alur **[Usulan]**.

## 3. Aturan menulis test

- Nama: `should <hasil> when <kondisi>`.
- Data uji dari factory bersama, bukan copy-paste.
- Waktu di-inject (fake clock), acak dengan seed tetap.
- Tidak ada test yang memanggil Gemini asli di CI.
- Bug yang ditemukan → tulis test yang gagal dulu, baru perbaiki.

## 4. QA demo (T-60)

- Jalankan skenario demo penuh **3 kali berturut-turut** dari URL live setelah `demo:reset`, catat waktu dan hasil.
- Uji di laptop presentasi + koneksi cadangan (hotspot).
- Uji cold start: buka app setelah idle > 15 menit.
- Catat KPI aktual (T-61) dari hasil QA, bukan perkiraan.
