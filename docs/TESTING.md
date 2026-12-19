# Strategi pengujian

> Fokus: aturan dan gerbang harus terbukti benar. UI cukup smoke test.

## 1. Piramida

| Level | Alat | Isi | Target |
|---|---|---|---|
| Unit | Jest 30 (api), Vitest 5.1.2 (web/shared) | R1–R10, solver alokasi, hash kanonik, state machine run/approval | Domain ≥ 90% line coverage |
| Integrasi | Jest + Postgres lokal (`docker compose up -d postgres`) | Tool executor, gerbang G1–G5, outbox, idempotensi, transaksi, batas laju | Semua gerbang |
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

**Layanan tiruan (T-28):**
- Determinisme: input sama → harga dan keputusan RFQ sama persis di dua kali jalan.
- Lokapasar: bahan terlarang tidak pernah muncul (`unavailableReason: 'PROHIBITED'`); bahan R9 bertanda `PORTAL_WAJIB`; ada minimal satu listing di atas HET.
- Portal: PO dengan `idempotencyKey` sama → satu ACK, objek identik termasuk `acknowledgedAt`.
- Pembayaran: idempoten; rate 0 → tidak pernah gagal acak; `SUP-BAYARGAGAL-05` gagal deterministik; tidak ada field rekening di input maupun output.
- `request_quotes`: pemasok kedua kali di hari yang sama → `RATE_LIMITED`; dua panggilan bersamaan → hanya satu `RfqDispatch` tersimpan (integrasi); pemasok yang diam → Quote tetap `REQUESTED`.
- `DEMO_MODE=false` → `/api/v1/mock/*` 404; `true` → 200 dan respons lolos skema (integrasi).

### Jalur integrasi (T-28; dipakai juga T-29 dan T-38)

Config terpisah, bukan flag: jalur unit harus tetap bisa jalan tanpa database.

| | Unit | Integrasi |
|---|---|---|
| Config | `apps/api/jest.config.mjs` | `apps/api/jest.integration.mjs` |
| Berkas | `*.spec.ts` | `*.int-spec.ts` |
| Perintah | `pnpm test` | `pnpm --filter @dapurjaga/api test:int` |
| Database | tidak ada | `DATABASE_URL`, **wajib** |

```bash
docker compose up -d postgres
export DATABASE_URL=postgresql://dapurjaga:localdev@localhost:5432/dapurjaga
pnpm --filter @dapurjaga/api exec prisma migrate deploy
pnpm --filter @dapurjaga/api test:int
```

- `maxWorkers: 1` menanggung beban: tiap test di jalur ini men-truncate dan menyemai ulang satu database, dan dua worker akan saling menghapus fixture sehingga kegagalannya terlihat seperti flake. Konkurensi **di dalam** satu test — yang justru inti test balapan RFQ — tidak terpengaruh.
- `DATABASE_URL` wajib, bukan punya default: jalur yang diam-diam skip ketika database tidak ada adalah jalur yang melapor hijau tanpa menguji apa pun.
- Fixture ada di `apps/api/src/test/integration-db.ts`, bukan seed sintetis T-23: test ini tidak boleh rusak ketika seed berubah. `resetDatabase()` sengaja tidak menyentuh `RuleConfig` (append-only, ADR-008).
- Di CI jalur ini jalan setelah langkah migrate + seed, memakai container Postgres yang sama, karena ia men-truncate.

Isinya hanya yang tidak bisa dibuktikan fake: indeks unik yang menyala di bawah balapan sungguhan, batas hari WIB terhadap kolom `DATE` asli, dan route yang terdaftar atau tidak terdaftar.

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
