# Infrastruktur, deploy, dan operasional

> PIC: Valeant (backend, DB, secret), Jonathan (Vercel). Langkah deploy dari nol: [DEPLOY_RUNBOOK.md](DEPLOY_RUNBOOK.md). Berbayar: Cloud Run yang selalu menyala, Gemini, dan kemungkinan Neon (§8).

## 1. Topologi

| Komponen | Layanan | Region | Catatan |
|---|---|---|---|
| Frontend | Vercel Hobby | otomatis | deploy dari `main` |
| Backend | Cloud Run (instance-based) | `asia-southeast1` | satu instance yang selalu menyala, CPU selalu dialokasikan, timeout 3.600 dtk (§10) |
| DB | Neon (Postgres 17), project khusus demo | Singapura | Free: 1 GB, 100 CU-jam/bln. Tidak cukup untuk API yang menyala sebulan (§8) |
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
| `GEMINI_THINKING_LEVEL` | api | tidak | `minimal` / `low` / `medium` / `high` / `xhigh`, default `low`. Dikirim sebagai `thinkingConfig.thinkingLevel`. gemini-3 berpikir dinamis kalau tidak diberi tahu, dan giliran rencana pertama di run live memakan 163 detik untuk 1.776 token masuk — PRD meminta menu→G1 di bawah lima menit untuk delapan giliran (KAN-21) |
| `GEMINI_TIMEOUT_MS` | api | tidak | `45000`. Batas satu panggilan model; yang lewat dibatalkan dan dihitung `SERVER_ERROR`, jadi tangga coba-ulang dan model cadangan mengambil alih. Sisa waktu run selalu menang kalau lebih pendek |
| `GEMINI_INPUT_TPM_BUDGET` | api | tidak | `200000`. Token input per menit per model yang boleh dikirim; giliran yang melewatinya menunggu dulu. Sengaja di bawah kuota gratis 250.000 karena ukurannya perkiraan (KAN-24) |
| `AGENT_MODE` | api | tidak | `live` / `replay` / `manual` (AI_AGENT.md §8). Dua yang terakhir tidak memanggil Gemini |
| `REPLAY_SOURCE_RUN_ID` | api | tidak | Run yang diputar ulang saat `AGENT_MODE=replay`. Kosong = run live terakhir dapur itu yang mencapai G1 |
| `AGENT_MAX_TOOL_CALLS` | api | tidak | `40` — batas panggilan tool per run |
| `AGENT_MAX_RUN_SECONDS` | api | tidak | `300` — batas waktu per run |
| `AGENT_MAX_CONCURRENT_RUNS` | api | tidak | `2` — run yang boleh bekerja bersamaan, untuk semua pengunjung |
| `AGENT_MAX_NEW_RUNS` | api | tidak | `20` — run baru per jendela, untuk semua pengunjung |
| `AGENT_MAX_NEW_RUNS_PER_IP` | api | tidak | `8` — run baru per jendela dari satu alamat IP (IPv6: satu jaringan /64). Dihitung di memori |
| `AGENT_NEW_RUNS_WINDOW_MINUTES` | api | tidak | `360` — panjang jendela itu, maksimal 1.440 |
| `DEMO_LOGIN_MAX_PER_MINUTE` | api | tidak | `30` — login demo per alamat IP per menit |
| `TRUST_PROXY_HOPS` | api | tidak | `0`; `deploy.yml` mengirim `1` untuk Cloud Run. Jumlah proxy tepercaya di depan API, dihitung dari kanan `X-Forwarded-For` |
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
- `deploy.yml` mengirim `DEMO_AS_OF=2027-01-04`. `--set-env-vars` mengganti seluruh env, jadi nilai yang diisi manual di Cloud Run hilang pada deploy berikutnya.
- Hari yang terkunci berarti jatah RFQ juga terkunci: satu RFQ per pemasok per hari. Tujuan yang **sama** boleh diulang tanpa reset, karena penawarannya dipakai lagi: empat run berturut-turut sampai G1, satu di antaranya sesudah PO sebelumnya disetujui (diuji 27 Des, mode `manual`). **Reset dulu sebelum tujuan yang bahannya berbeda**, kalau tidak run bisa berhenti `QUOTES_INCOMPLETE`.

### Model demo

**Aplikasi demo memakai `gemini-3.5-flash-lite` sebagai model utama dan cadangan.** Keputusan owner 27 Des: `gemini-3.8-flash` sedang lambat atau penuh di sisi Google (prompt delapan token dijawab 81 detik, rincian di PR #30). Default di kode tetap `gemini-3.8-flash`; yang berbeda hanya env di `deploy.yml`.

| Cadangan | Akibat satu gangguan di model lite |
|---|---|
| `gemini-3.8-flash` | Sisa run menempel ke model yang lambat (KAN-28), dan batas lima menit habis untuk menunggu |
| **`gemini-3.5-flash-lite` (dipakai)** | Model yang sama dicoba dua kali lagi (jeda 0,5 lalu 1 detik), lalu run gagal dengan nama model itu |

- Run dan `AgentStep` mencatat nama model yang benar-benar menjawab, dan run tidak pernah ditandai pindah ke cadangan.
- Saat start API menulis satu WARN "model cadangan sama dengan model utama". Di demo itu memang diharapkan.
- `GEMINI_TIMEOUT_MS=20000` di `deploy.yml`: panggilan yang menggantung dilepas sesudah 20 detik, bukan 45. Giliran lite terlama yang pernah diukur 4,5 detik, tetapi giliran rencananya belum pernah diukur, jadi ada ruang.
- Run penuh dengan lite sebagai model utama **belum pernah dicoba live**.

**Kembali ke `gemini-3.8-flash`:** ganti `GEMINI_MODEL` di `deploy.yml`, biarkan cadangannya lite, lalu deploy lewat PR sebelum freeze. Sesudah freeze, lihat §6 dulu; perintahnya di [DEPLOY_RUNBOOK.md](DEPLOY_RUNBOOK.md) §13.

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
2. `prisma migrate deploy` (direct URL), lalu seed **hanya kalau database masih kosong**.
3. `gcloud run deploy` dengan secret dari Secret Manager.
4. Smoke test: `/health` harus `ok` dengan versi commit ini, dan login demo menjawab 200.
5. Vercel deploy otomatis, di luar workflow ini.

Sebelum langkah 1, `.github/scripts/check-deploy-config.sh` menghentikan deploy kalau ada variable atau secret GitHub yang kosong, masih teks contoh, atau salah bentuk (termasuk `DIRECT_DATABASE_URL` yang memakai host `-pooler`). Sesudah login ke Google, workflow memastikan ketiga secret runtime punya versi aktif. Nilainya tidak pernah dicetak. Merge ke `main` dilewati selama `GCP_WORKLOAD_IDENTITY_PROVIDER` belum diisi; workflow yang dijalankan manual tidak dilewati, tetapi gagal dengan daftar yang kurang.

Auth GitHub → GCP: Workload Identity Federation **[Usulan]**; jangan simpan JSON key service account di repo.

## 5. Kalender operasional

| Kapan | Aksi |
|---|---|
| 17 Des | Kerangka kosong live (T-19, T-21, T-22) |
| Setiap CP | Demo dari URL live, bukan localhost |
| 3 Jan | Freeze fitur; catat commit SHA kandidat |
| 6 Jan | Tag rilis `v1.0.0-submission`, catat SHA di README; video direkam dari versi ini |
| 7–10 Jan | Jendela smoke test juri. Jangan deploy saat ada run berjalan (§10) |
| 11–19 Jan | Pantau uptime harian (T-68), QR poster aktif tanpa login |
| 17 Jan | Buka `/health` 1 menit sebelum tampil |
| sesudah 19 Jan | Boleh dimatikan (DEPLOY_RUNBOOK.md §14); bandingkan dengan baris 30 Jan dulu |
| 30 Jan | Awarding: app tetap aktif (diimbau) |

## 6. Aturan setelah freeze (guidebook)

**Boleh:** restart, redeploy **commit yang sama**, perpanjang hosting, isi ulang kuota/API key, reset/tambah akun demo dummy, rekam video cadangan.
**Tidak boleh:** ubah kode, arsitektur, fitur inti, skema.
**Abu-abu (hindari):** mengganti `GEMINI_MODEL` lewat env. Siapkan model final sebelum 6 Jan.
**Perlu dicek ke aturan lomba dulu:** mengubah setelan operasional di bawah sesudah submit. Kedua daftar di atas tidak menyebutnya, jadi jangan anggap boleh sebelum ada jawaban panitia.

### Setelan operasional

Empat batas run ini mengatur pemakaian, bukan cara agen bekerja. Owner mengubahnya lewat **variable GitHub opsional** bernama sama, yang dikirim `deploy.yml` di setiap deploy. Tanpa variable, default di tabel yang dipakai.

| Variable | Default | Rentang |
|---|---|---|
| `AGENT_MAX_CONCURRENT_RUNS` | `2` | 1–20 |
| `AGENT_MAX_NEW_RUNS` | `20` | 1–500 |
| `AGENT_MAX_NEW_RUNS_PER_IP` | `8` | 1–500 |
| `AGENT_NEW_RUNS_WINDOW_MINUTES` | `360` | 1–1.440 |

Nilai di luar rentang menghentikan deploy sebelum apa pun dibangun. Tetapkan nilainya sebelum submit. Perintahnya di DEPLOY_RUNBOOK.md §13.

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
- Batas tool call per run, dan batas run untuk semua pengunjung (§2).

**Biaya terburuk Gemini.** Default 20 run per 6 jam berarti paling banyak 80 run sehari, dan hanya kalau orang terus menghabiskan kuotanya. Kalau disalahgunakan, turunkan (DEPLOY_RUNBOOK.md §13).

| 80 run sehari, semuanya | `gemini-3.5-flash-lite` | `gemini-3.8-flash` |
|---|---|---|
| belanja satu hari (AI_AGENT.md §10) | ±US$4 per hari | ±US$17 per hari |
| belanja satu periode penuh, 2–2,5 kali token | ±US$10 per hari | ±US$42 per hari |

Ini perkiraan, bukan plafon: persetujuan yang ditolak membuat run menyusun ulang dan menambah giliran, sampai 40 tool call per run.

**Neon tidak pernah tidur selama API menyala.** `OutboxWorker` membaca database tiap 30 detik, sedangkan autosuspend butuh 5 menit sepi. Pada 0,25 CU itu 6 CU-jam per hari, jadi 100 CU-jam Neon Free habis dalam 16–17 hari dan database berhenti sampai bulan berikutnya. Untuk Januari pakai plan Launch, atau pantau CU-jam setiap hari.

**Cloud Run dibayar sepanjang waktu.** Satu vCPU dan 512 MiB pada harga dasar (US$0,000018 per vCPU-detik dan US$0,000002 per GiB-detik) sekitar US$1,64 per hari. Singapura Tier 2, jadi lebih mahal; cek kalkulator harga. Bersama Neon dan Gemini, ini **melewati NFR-8 (±US$30)**.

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
| Panel menampilkan 429 "Batas … run baru" atau "Agen sedang mengerjakan …" | Batas untuk semua pengunjung, atau untuk satu jaringan kalau pesannya menyebut "satu jaringan" (§2). Pesannya menyebut kapan bisa lagi. Untuk melonggarkan: DEPLOY_RUNBOOK.md §13. `demo:reset` mengosongkan hitungan semua pengunjung, karena yang dihitung baris `AgentRun`; hitungan per jaringan kosong saat API dimulai ulang |
| Run tertulis `RUNNING` padahal tidak bergerak | Instance berganti di tengah run (§10). Mulai run baru |
| Outbox FAILED | Buka run → tombol Kirim ulang |
| Neon tersuspend karena kuota | Cek CU-jam di dashboard Neon; pindah ke cadangan (Cloud SQL) hanya jika darurat |

## 10. Satu instance, deploy, dan restart

**Kenapa satu instance.** Run bekerja di latar belakang sesudah request-nya dijawab. Event run, state pemasok tiruan, dan hitungan per alamat IP ada di memori proses. Instance kedua akan melihat dunia yang berbeda, dan CPU yang hanya ada saat request akan membekukan agen begitu tidak ada yang menonton.

| Setelan `deploy.yml` | Alasan |
|---|---|
| `--min 1 --max 1` | Tingkat service, bukan revisi, supaya revisi lama tidak ikut menyala dan ditagih |
| `--no-cpu-throttling` | CPU selalu dialokasikan (instance-based billing); minimal 512 MiB |
| `--timeout 3600` | Maksimum Cloud Run. Satu stream SSE adalah satu request; ia harus lebih lama dari orang yang sedang menimbang persetujuan |
| `--concurrency 250` | Setiap panel yang terbuka memegang satu request, dan tidak ada instance kedua untuk menampung yang ke-81 |

**Deploy revisi baru memutus run yang sedang jalan.** Diuji 27 Des dengan image production di Docker, dihentikan di tengah run dengan stream terbuka:

| Kejadian | Akibat |
|---|---|
| SIGTERM saat run berjalan | Proses menunggu stream ditutup, lalu dipaksa mati sesudah 10 detik |
| Nasib run itu | Barisnya tetap `RUNNING` selamanya dan **tidak dilanjutkan** oleh proses berikutnya |
| Kuota run bersamaan | Baris itu berhenti dihitung sesudah 6 menit (`AGENT_MAX_RUN_SECONDS` + 60 detik), jadi demo tidak terkunci |
| Kuota run per jendela | Tetap dihitung, karena dibaca dari database |
| Run `WAITING_APPROVAL` | Aman. Keputusan disimpan di database dan run dilanjutkan saat panelnya dibuka lagi |
| PO atau pembayaran yang belum terkirim | Aman. Outbox proses berikutnya yang mengirim |
| Login | Aman selama `JWT_SECRET` tidak diganti |

Di Cloud Run ada satu beda yang **belum dicoba**: menurut dokumentasinya, request yang sedang diproses di revisi lama diselesaikan dulu. Run yang panelnya sedang terbuka mungkin sempat selesai di instance lama, dan untuk sementara ada dua instance. Jangan mengandalkannya: **deploy hanya saat tidak ada run yang berjalan.** Google juga boleh mengganti instance kapan saja di luar deploy, jadi siapkan satu run yang sudah sampai G1 untuk demo langsung.
