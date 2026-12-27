# Infrastruktur, deploy, dan operasional

> PIC: Valeant (backend, DB, secret), Jonathan (Vercel). Semua di free tier kecuali Gemini.

## 1. Topologi

| Komponen | Layanan | Region | Catatan |
|---|---|---|---|
| Frontend | Vercel Hobby | otomatis | deploy dari `main` |
| Backend | Cloud Run (request-based) | `asia-southeast1` | timeout 900 dtk, min instance 0 (1 saat jendela juri) |
| DB | Neon Free (Postgres) | Singapura | 1 GB, 100 CU-jam/bln, autosuspend 5 mnt |
| Secret | Secret Manager | – | maks. 6 versi aktif (free) |
| LLM | Gemini API (billing aktif) | – | budget alert wajib |
| Queue | **Tergantung ADR-004**: tidak ada (A) atau Upstash Redis (B) | – | – |
| Log | Cloud Logging + Error Reporting | – | log JSON |
| Repo + CI | GitHub (publik) + GitHub Actions | – | – |

## 2. Environment variable

| Nama | Di mana | Rahasia | Keterangan |
|---|---|---|---|
| `DATABASE_URL` | api | ya | Neon pooled |
| `DIRECT_DATABASE_URL` | CI migrasi | ya | Neon direct |
| `GEMINI_API_KEY` | api | ya | Wajib hanya saat `AGENT_MODE=live` |
| `GEMINI_MODEL` | api | tidak | `gemini-3.8-flash` |
| `GEMINI_FALLBACK_MODEL` | api | tidak | `gemini-3.5-flash-lite`. Harus beda dari `GEMINI_MODEL`; kalau sama, API memberi WARN saat start dan tidak ada cadangan |
| `GEMINI_THINKING_LEVEL` | api | tidak | `minimal` / `low` / `medium` / `high` / `xhigh`, default `low`. `gemini-3.8-flash` hanya mendukung `low`, `medium`, `high`. Dikirim sebagai `thinkingConfig.thinkingLevel`. gemini-3 berpikir dinamis kalau tidak diberi tahu, dan giliran rencana pertama di run live memakan 163 detik untuk 1.776 token masuk — PRD meminta menu→G1 di bawah lima menit untuk delapan giliran (KAN-21) |
| `GEMINI_TIMEOUT_MS` | api | tidak | `45000`. Batas satu panggilan model; yang lewat dibatalkan dan dihitung `SERVER_ERROR`, jadi tangga coba-ulang dan model cadangan mengambil alih. Sisa waktu run selalu menang kalau lebih pendek. **Usulan untuk demo: `12000`**, supaya layar diam paling lama 12 detik sebelum model cadangan mengambil alih (giliran terlama model cadangan di smoke 27 Des: 4,5 detik). Batas ini juga berlaku untuk model cadangan |
| `GEMINI_INPUT_TPM_BUDGET` | api | tidak | `200000`. Token input per menit per model yang boleh dikirim; giliran yang melewatinya menunggu dulu. Sengaja di bawah kuota gratis 250.000 karena ukurannya perkiraan (KAN-24) |
| `AGENT_MODE` | api | tidak | `live` / `replay` / `manual` (AI_AGENT.md §8). Dua yang terakhir tidak memanggil Gemini |
| `REPLAY_SOURCE_RUN_ID` | api | tidak | Run yang diputar ulang saat `AGENT_MODE=replay`. Kosong = run live terakhir dapur itu yang mencapai G1 |
| `AGENT_MAX_TOOL_CALLS` | api | tidak | `40` — batas panggilan tool per run |
| `AGENT_MAX_RUN_SECONDS` | api | tidak | `300` — batas waktu per run |
| `JWT_SECRET` | api | ya | ≥ 32 karakter. **Wajib di production**; di luar production boleh kosong dan API memakai kunci pengembangan yang bukan rahasia, sambil memperingatkan di log saat boot |
| `WEB_ORIGINS` | api | tidak | Daftar origin browser dipisah koma. Default `http://localhost:3000`. **Tidak pernah `*`** |
| `DEMO_MODE` | api | tidak | `true` di live demo; menyalakan `/mock/*` |
| `DEMO_ENDPOINTS` | api | tidak | `true` menyalakan `GET /demo/agent-run-sample/stream` (putar ulang fixture golden run) dan `POST /demo/reset`. Default `false`, dan **404 saat mati** |
| `DEMO_AS_OF` | api, `agent:smoke` | tidak | Tanggal (`YYYY-MM-DD`) yang dianggap "hari ini" oleh dashboard **dan dunia tiruan**: harga, balasan RFQ, ACK PO, pembayaran, dan hari RFQ dikirim. Kosong = jam sungguhan. Untuk demo: `2027-01-04` |
| `DEMO_RESET_CONFIRM` | shell yang menjalankan `pnpm demo:reset` | tidak | Host database yang boleh dikosongkan, ditulis lengkap. Tanpa ini, atau kalau tidak sama persis, CLI keluar dengan kode 1 sebelum membuka koneksi. Jangan disimpan di `.env` |
| `REDIS_URL` | api | ya | **hanya jalur B** |
| `NEXT_PUBLIC_API_BASE_URL` | web | tidak | URL Cloud Run |

- Semua env divalidasi Zod saat boot; gagal validasi = app tidak start.
- `.env.example` di repo (tanpa nilai rahasia). `.env*` lain di `.gitignore`.

### Env baru di KAN-31

**`JWT_SECRET`** sudah ada di skema sejak phase 1 tetapi belum dipakai; mulai KAN-31 ia menandatangani token login demo. Yang berubah: di luar production, kosong bukan lagi berarti "tidak dipakai" melainkan "pakai kunci pengembangan". Kunci itu **ada di dalam kode dan sengaja begitu** (`INSECURE_DEV_JWT_SECRET` di `config/env.schema.ts`), supaya `git grep` menemukannya dan tidak ada yang mengira itu kebocoran. Production tetap menolak start tanpa `JWT_SECRET`.

**`CORS_ORIGINS` berganti nama jadi `WEB_ORIGINS`.** Nilainya sama persis dan formatnya sama. Kalau sudah ada `gh variable set CORS_ORIGINS`, setel ulang dengan nama baru sebelum deploy berikutnya — variabel lama akan diabaikan dan API jatuh ke default `http://localhost:3000`, yang di production berarti browser memblokir semua request dari Vercel.

**`DEMO_ENDPOINTS` biarkan `false` di production**, kecuali sengaja dinyalakan saat jendela juri (SECURITY.md). Sejak KAN-45 ia juga menyalakan `POST /demo/reset`.

### Jam demo (KAN-45)

**Tanggal demo adalah 4 Januari 2027, dan `DEMO_AS_OF=2027-01-04` wajib diisi untuk demo juri**, di API maupun saat `agent:smoke`. Pemasok tiruan menjawab menurut hari RFQ dikirim. Dengan jam asli, tujuan yang sama menghasilkan belanja yang berbeda setiap hari.

Hasil tujuan "Siapkan belanja untuk 4 Januari 2027." di mode manual pada seed bersih:

| `DEMO_AS_OF` | Akhir run | Total |
|---|---|---|
| `2026-12-31` | G1, 15 PO | Rp26.549.994 |
| `2027-01-01` | `STOPPED`, R5 di atas pagu | Rp34.391.965 |
| `2027-01-02`, `2027-01-03` | `STOPPED`, alokasi `INFEASIBLE` | – |
| **`2027-01-04`** | **G1, 15 PO, sama dengan golden run** | **Rp25.776.112** |

- Jam mulai pukul 10.00 WIB dan maju mengikuti waktu sejak proses mulai. Ia berhenti di 23.59 WIB, jadi instance yang menyala berhari-hari tetap di tanggal yang sama.
- Dengan `2027-01-04`, dashboard menulis **5 Januari** sebagai tanggal layanan berikutnya, karena 4 Januari sudah "hari ini". `2026-12-31` menampilkan 4 Januari dan juga sampai G1, tetapi totalnya bukan angka golden run.
- **`deploy.yml` belum mengisi `DEMO_AS_OF`**, dan `--set-env-vars` mengganti seluruh env. Nilai yang diisi manual di Cloud Run hilang pada deploy berikutnya: isi ulang sesudah deploy terakhir sebelum demo, lalu cek `asOf` di dashboard.
- Hari yang terkunci berarti jatah RFQ juga terkunci: satu RFQ per pemasok per hari. **Reset dulu sebelum menjalankan tujuan lain**, kalau tidak run berhenti `QUOTES_INCOMPLETE`.

## 3. Docker (apps/api)

- Multi-stage: `node:24-slim` build → runtime minimal.
- `corepack enable && pnpm install --frozen-lockfile`.
- `prisma generate` di stage build.
- Jalan sebagai user non-root, `PORT` dari env, `NODE_ENV=production`.
- Tidak ada secret di image; `.dockerignore` untuk `.env`, `node_modules`, `.git`.

## 4. CI/CD (GitHub Actions)

**Setiap PR:** install (frozen) → format:check → lint → typecheck → unit test → `prisma validate` → cek drift migrasi → `migrate deploy` + `db seed` (2x, bukti idempoten) ke Postgres sekali pakai → build api + web → secret scan.
**Merge ke `main`:**
1. Build image → push Artifact Registry.
2. `prisma migrate deploy` (direct URL).
3. `gcloud run deploy` dengan secret dari Secret Manager.
4. Vercel deploy otomatis.
5. Smoke test Playwright ke URL live (`/health`, login demo, buka dashboard).

Auth GitHub → GCP: Workload Identity Federation **[Usulan]**; jangan simpan JSON key service account di repo.

## 5. Kalender operasional

| Kapan | Aksi |
|---|---|
| 17 Des | Kerangka kosong live (T-19, T-21, T-22) |
| Setiap CP | Demo dari URL live, bukan localhost |
| 3 Jan | Freeze fitur; catat commit SHA kandidat |
| 6 Jan | Tag rilis `v1.0.0-submission`, catat SHA di README; video direkam dari versi ini |
| 7–10 Jan | Min instance 1 (jendela smoke test juri) |
| 11–19 Jan | Pantau uptime harian (T-68), QR poster aktif tanpa login |
| 17 Jan | Min instance 1, panaskan `/health` 1 menit sebelum tampil |
| 30 Jan | Awarding: app tetap aktif (diimbau) |

## 6. Aturan setelah freeze (guidebook)

**Boleh:** restart, redeploy **commit yang sama**, perpanjang hosting, isi ulang kuota/API key, reset/tambah akun demo dummy, rekam video cadangan.
**Tidak boleh:** ubah kode, arsitektur, fitur inti, skema.
**Abu-abu (hindari):** mengganti `GEMINI_MODEL` lewat env. Siapkan model final sebelum 6 Jan.

## 7. Observability

- `/health`: status app + `SELECT 1` ke DB + versi commit.
- Log JSON: `traceId`, `runId`, `route`, `status`, `latencyMs`.
- Error Reporting aktif; cek setiap hari selama jendela juri.
- AgentStep/AuditEvent = sumber kebenaran untuk perilaku agen.
- Budget alert GCP (mis. 50% / 90% dari anggaran yang disepakati tim).

## 8. Aturan hemat kuota

- **Tidak ada cron per menit ke DB** (Neon jadi nyala terus, CU-jam habis).
- Uji agen di dev pakai `AGENT_MODE=manual` atau `replay` (tanpa kunci), atau `gemini-3.5-flash-lite` sebagai `GEMINI_MODEL`. Kalau begitu, isi `GEMINI_FALLBACK_MODEL` dengan model lain.
- Satu run live di mesin sendiri: `pnpm --filter @dapurjaga/api agent:smoke`. Tanpa `GEMINI_API_KEY` atau `DATABASE_URL` skripnya melewati dirinya sendiri dengan pesan, bukan stack trace. CI tidak pernah memanggil Gemini.
- Batas tool call per run dan rate limit endpoint `POST /agent-runs`.

## 9. Runbook singkat

| Gejala | Langkah |
|---|---|
| App lambat pertama kali dibuka | Cold start Cloud Run/Neon → panggil `/health`, tunggu, coba lagi |
| Gemini 429 kuota per menit | Tidak perlu apa-apa: adapter menunggu (maks. 60 detik sekali tunggu, 3 kali per giliran) lalu mencoba lagi, dan pindah ke model cadangan kalau model utama masih 429. Lama tunggunya di log dan di `AgentStep.quotaWaitMs`. Kalau sering terjadi, turunkan `GEMINI_INPUT_TPM_BUDGET` |
| Gemini 429 kuota harian, 5xx, atau masih gagal sesudah menunggu | Cek kuota & billing. Untuk demo: `AGENT_MODE=manual`, atau `replay` kalau ada run live yang mencapai G1 |
| Replay berhenti `REPLAY_DIVERGED` | Data berubah sejak direkam. Pilih run lain lewat `REPLAY_SOURCE_RUN_ID`, atau pakai `manual` |
| Data demo berantakan | `POST /demo/reset` atau `pnpm demo:reset` (TESTING.md §5). Jangan saat ada run yang masih jalan |
| Angka demo beda dari Rp25.776.112, atau run berhenti di R5 / `INFEASIBLE` | Cek `DEMO_AS_OF=2027-01-04`. Baris pertama `agent:smoke` mencetak jam yang dipakai; di API, lihat `asOf` di dashboard |
| Run berhenti `QUOTES_INCOMPLETE` | Pemasok sudah ditanyai run lain di hari demo yang sama. Reset, lalu ulangi |
| `demo:reset` menolak jalan | `DEMO_RESET_CONFIRM` harus sama persis dengan host di pesannya. Kalau host itu bukan yang dimaksud, periksa `DIRECT_DATABASE_URL`: ia dipakai lebih dulu daripada `DATABASE_URL` |
| `demo:reset` lewat 30 detik | Data tidak berubah kalau pesannya "Reset gagal". Biasanya jaringan: sekitar 125 bolak-balik ke database, jadi 13 detik pada latensi 100 ms dan 25 detik pada 200 ms. Pakai `POST /demo/reset`, yang jalan di dekat Neon |
| Outbox FAILED | Buka run → tombol Kirim ulang |
| Neon tersuspend karena kuota | Cek CU-jam di dashboard Neon; pindah ke cadangan (Cloud SQL) hanya jika darurat |
