# Infrastruktur, deploy, dan operasional

> PIC: Valeant (backend, DB, secret), Jonathan (Vercel). Langkah deploy dari nol: [DEPLOY_RUNBOOK.md](DEPLOY_RUNBOOK.md). Server dan Gemini memakai jatah gratis; batasnya di §8.

## 1. Topologi

| Komponen | Layanan | Region | Catatan |
|---|---|---|---|
| Frontend | Vercel Hobby | otomatis | deploy dari `main` |
| Backend | Cloud Run (request-based) | `asia-southeast1` | nol sampai satu instance, CPU hanya selama ada request, timeout 3.600 dtk (§10) |
| DB | Neon (Postgres 17), project khusus demo | Singapura | Free: 1 GB, 100 CU-jam/bln (§8) |
| Secret | Secret Manager | – | maks. 6 versi aktif (free) |
| LLM | Gemini API, free tier | – | project sendiri, terpisah dari Cloud Run dan tanpa billing (§8) |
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
| `AGENT_MAX_CONCURRENT_RUNS` | api | tidak | `2` — run yang boleh bekerja bersamaan, untuk semua pengunjung |
| `AGENT_MAX_NEW_RUNS` | api | tidak | `10` — run baru per jendela, untuk semua pengunjung |
| `AGENT_MAX_NEW_RUNS_PER_IP` | api | tidak | `4` — run baru per jendela dari satu alamat IP (IPv6: satu jaringan /64). Dihitung di memori |
| `AGENT_NEW_RUNS_WINDOW_MINUTES` | api | tidak | `360` — panjang jendela itu, maksimal 1.440 |
| `GEMINI_RPM_BUDGET` | api | tidak | `12` — permintaan ke satu model per menit, untuk semua run. Yang melewatinya menunggu dulu. Di bawah 15 yang belum dikonfirmasi (§8) |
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

Batas ini mengatur pemakaian, bukan cara agen bekerja. Owner mengubahnya lewat **variable GitHub opsional** bernama sama, yang dikirim `deploy.yml` di setiap deploy. Tanpa variable, default di tabel yang dipakai.

| Variable | Default | Rentang |
|---|---|---|
| `AGENT_MAX_CONCURRENT_RUNS` | `2` | 1–20 |
| `AGENT_MAX_NEW_RUNS` | `10` | 1–500 |
| `AGENT_MAX_NEW_RUNS_PER_IP` | `4` | 1–500 |
| `AGENT_NEW_RUNS_WINDOW_MINUTES` | `360` | 1–1.440 |
| `GEMINI_RPM_BUDGET` | `12` | 1–10.000 |

Nilai di luar rentang menghentikan deploy sebelum apa pun dibangun. Tetapkan nilainya sebelum submit. Perintahnya di DEPLOY_RUNBOOK.md §13.

Satu variable lagi, `API_ALWAYS_ON` (`true` / `false`, default `false`), memilih antara jatah gratis dan satu instance yang selalu menyala dan berbayar (§10).

## 7. Observability

- `/health`: status app + `SELECT 1` ke DB + versi commit.
- Log JSON: `traceId`, `runId`, `route`, `status`, `latencyMs`.
- Error Reporting aktif; cek setiap hari selama jendela juri.
- AgentStep/AuditEvent = sumber kebenaran untuk perilaku agen.
- Budget alert GCP untuk Cloud Run, mulai dari 10% (DEPLOY_RUNBOOK.md §1).

## 8. Aturan hemat kuota

- **Tidak ada cron per menit ke DB** (Neon jadi nyala terus, CU-jam habis).
- Uji agen di dev pakai `AGENT_MODE=manual` atau `replay` (tanpa kunci), atau `gemini-3.5-flash-lite` sebagai `GEMINI_MODEL`. Kalau begitu, isi `GEMINI_FALLBACK_MODEL` dengan model lain.
- Satu run live di mesin sendiri: `pnpm --filter @dapurjaga/api agent:smoke`. Tanpa `GEMINI_API_KEY` atau `DATABASE_URL` skripnya melewati dirinya sendiri dengan pesan, bukan stack trace. CI tidak pernah memanggil Gemini.
- Batas tool call per run, dan batas run untuk semua pengunjung (§2).

**Gemini free tier: US$0, dan yang bisa habis kuotanya.** Kuota dihitung per project, bukan per kunci, dan kembali tengah malam waktu Pasifik (15.00 WIB di bulan Januari). Permintaan yang dijawab error, termasuk 429, **tetap memakan kuota** ([dokumentasi billing](https://aistudio.google.com/docs/billing)).

Angka untuk `gemini-3.5-flash-lite` **belum dikonfirmasi**: sumber pihak ketiga menyebut 15 permintaan per menit, 250.000 token input per menit, dan 500 permintaan per hari. Google hanya menampilkannya di [AI Studio](https://aistudio.google.com/rate-limit). Owner harus mengeceknya di sana.

| Isi run | Permintaan sampai G1 | Sampai selesai | Run per hari dari 500 |
|---|---|---|---|
| Belanja satu hari (golden run) | 9 | 11 | 45 |
| Satu periode penuh, satu putaran perbaikan | 17 | 19 | 26 |

Hitungan itu dari run bernaskah di tes, tanpa coba-ulang; run live dengan model lite belum pernah diukur. Satu giliran yang gagal bisa memakai sampai tiga permintaan.

- **Default 10 run per 6 jam, paling banyak 40 sehari.** Cukup kalau rata-ratanya paling banyak 12 permintaan per run, yaitu kebanyakan belanja satu hari. Kalau mau tetap cukup walau semuanya satu periode penuh, pakai **6** (24 run × 19 = 456).
- **Per menit.** Dua run bersamaan bisa melewati 15 permintaan. Karena itu adapter menahan permintaan ke-13 sampai ada tempat (`GEMINI_RPM_BUDGET`), bukan menunggu ditolak. Kalau 429 per menit tetap datang, ia ditunggu paling lama 60 detik, tiga kali per giliran.
- **Kuota harian habis.** Run langsung `FAILED` dengan pesan yang menyebut kapan kuota kembali; tidak ada yang macet atau menunggu. Run yang G1-nya sudah disetujui tetapi PO-nya belum masuk antrean ikut gagal, dan harus diulang dari awal.
- **Tidak ada cadangan** saat kuota harian habis, karena model utama dan cadangannya sama. Saran: pakai `AGENT_MODE=manual` sampai kuota kembali. Model kedua hanya berguna kalau AI Studio menunjukkan jatah hariannya sendiri yang cukup, dan itu keputusan owner. `gemini-3.8-flash` bukan pilihan bagus: lambat, dan jatah gratisnya pernah tercatat ±20 permintaan per hari (AI_AGENT.md §10).

**Project kunci Gemini harus terpisah dari project Cloud Run.** Cloud Run wajib tertaut billing, dan Google menulis bahwa semua project yang tertaut mewarisi paket akun billing itu, begitu pula kuncinya. Kunci di project yang sama bisa menjadi berbayar.

**Isi prompt dipakai Google.** Untuk layanan gratis, [syarat Gemini API](https://aistudio.google.com/docs/terms) menyebut konten yang dikirim dan jawabannya dipakai "to provide, improve, and develop Google products", dan "human reviewers may read, annotate, and process your API input and output". Kata mereka: "Do not submit sensitive, confidential, or personal information to the Unpaid Services." Jadi **hanya data sintetis**. Tujuan run diketik pengunjung dan ikut terkirim, jadi jangan mengetik data asli di sana. Syarat yang sama mewajibkan layanan berbayar kalau aplikasinya ditawarkan ke pengguna di EEA, Swiss, atau Inggris.

**Catatan kalau nanti naik ke paket berbayar** (perkiraan, 80 run sehari): model lite ±US$0,05 per run belanja satu hari, jadi ±US$4 per hari, atau ±US$10 kalau semuanya satu periode penuh. `gemini-3.8-flash` ±US$17 dan ±US$42.

**Cloud Run ditagih selama ada request yang terbuka.** Jatah gratisnya 180.000 vCPU-detik (50 jam pada 1 vCPU) dan 360.000 GiB-detik per bulan per akun billing, berupa potongan senilai harga Tier 1. Singapura termasuk, tetapi Tier 2, jadi jam gratisnya lebih sedikit: ±36 jam kalau harganya 1,4 kali Tier 1 (belum dikonfirmasi; halaman harga tidak menampilkannya). Perkiraan per hari ada di DEPLOY_RUNBOOK.md.

**Tab yang lupa ditutup.** Stream SSE yang terbuka adalah satu request, dan tokennya berlaku 12 jam. Karena itu server menutup stream 5 menit sesudah event terakhir kalau run hanya menunggu persetujuan. Panel yang lalu menyambung ulang tiap detik hanya mendapat request pendek, kira-kira sepersepuluh waktu aktif. Penyalahguna yang sengaja menahan API tetap bisa menghabiskan jatah; yang menjaganya hanya pengecekan harian dan budget alert.

**Neon tidur kalau API tidur.** `OutboxWorker` membaca database tiap 30 detik selama ia punya CPU, dan autosuspend butuh 5 menit sepi. Dengan jatah gratis Cloud Run, Neon menyala selama jam aktif ditambah paling banyak ±20 menit per kunjungan: ±10–25 CU-jam dari 100 untuk satu bulan. Selalu menyala berarti 6 CU-jam per hari, dan Free habis dalam 16–17 hari.

**Kenapa bukan Render Free.** Diperiksa 27 Des dari dokumentasinya:

| | Cloud Run, jatah gratis | Render Free |
|---|---|---|
| Tidur | ±15 menit sesudah request terakhir | 15 menit tanpa trafik masuk; tidak disebut apakah SSE yang terbuka dihitung |
| Bangun | belum diukur, perkiraan beberapa detik | ±1 menit |
| Jatah | ±36–50 jam aktif, lalu ditagih | 750 jam menyala, lalu dihentikan |
| CPU / memori | 1 vCPU / 512 MB | 0,1 CPU / 512 MB |
| Restart | bisa kapan saja | bisa kapan saja |

Render lebih pasti nol rupiah, tetapi juri menunggu satu menit dan agennya jauh lebih lambat. Pindah juga berarti menulis ulang workflow, secret, dan runbook seminggu sebelum freeze.

## 9. Runbook singkat

| Gejala | Langkah |
|---|---|
| App lambat pertama kali dibuka | Cold start Cloud Run/Neon → panggil `/health`, tunggu, coba lagi |
| Gemini 429 kuota per menit | Tidak perlu apa-apa: adapter menunggu (maks. 60 detik sekali tunggu, 3 kali per giliran) lalu mencoba lagi, dan pindah ke model cadangan kalau model utama masih 429. Lama tunggunya di log dan di `AgentStep.quotaWaitMs`. Kalau sering terjadi, turunkan `GEMINI_INPUT_TPM_BUDGET` |
| Run `FAILED`, pesannya "kuota harian Gemini … habis" | Semua run live gagal sampai sekitar 15.00 WIB. Sampai saat itu pakai `AGENT_MODE=manual` (DEPLOY_RUNBOOK.md §13): tetap sampai G1, tanpa Gemini |
| Gemini 5xx, atau masih gagal sesudah menunggu | Cek kuota di AI Studio. Untuk demo: `AGENT_MODE=manual`, atau `replay` kalau ada run live yang mencapai G1 |
| Replay berhenti `REPLAY_DIVERGED` | Data berubah sejak direkam. Pilih run lain lewat `REPLAY_SOURCE_RUN_ID`, atau pakai `manual` |
| Data demo berantakan | `POST /demo/reset` atau `pnpm demo:reset` (TESTING.md §5). Jangan saat ada run yang masih jalan |
| Angka demo beda dari Rp25.776.112, atau run berhenti di R5 / `INFEASIBLE` | Cek `DEMO_AS_OF=2027-01-04`. Baris pertama `agent:smoke` mencetak jam yang dipakai; di API, lihat `asOf` di dashboard |
| Run berhenti `QUOTES_INCOMPLETE` | Pemasok sudah ditanyai run lain di hari demo yang sama. Reset, lalu ulangi |
| `demo:reset` menolak jalan | `DEMO_RESET_CONFIRM` harus sama persis dengan host di pesannya. Kalau host itu bukan yang dimaksud, periksa `DIRECT_DATABASE_URL`: ia dipakai lebih dulu daripada `DATABASE_URL` |
| `demo:reset` lewat 30 detik | Data tidak berubah kalau pesannya "Reset gagal". Biasanya jaringan: sekitar 125 bolak-balik ke database, jadi 13 detik pada latensi 100 ms dan 25 detik pada 200 ms. Pakai `POST /demo/reset`, yang jalan di dekat Neon |
| Panel menampilkan 429 "Batas … run baru" atau "Agen sedang mengerjakan …" | Batas untuk semua pengunjung, atau untuk satu jaringan kalau pesannya menyebut "satu jaringan" (§2). Pesannya menyebut kapan bisa lagi. Untuk melonggarkan: DEPLOY_RUNBOOK.md §13. `demo:reset` mengosongkan hitungan semua pengunjung, karena yang dihitung baris `AgentRun`; hitungan per jaringan kosong saat API dimulai ulang |
| Run tertulis `RUNNING` padahal tidak bergerak | Panelnya tertutup, atau instance berganti (§10). Buka panel run itu dan tunggu sekitar satu menit |
| Outbox FAILED | Buka run → tombol Kirim ulang |
| Neon tersuspend karena kuota | Cek CU-jam di dashboard Neon; pindah ke cadangan (Cloud SQL) hanya jika darurat |

## 10. Satu instance, deploy, dan restart

**Kenapa paling banyak satu instance.** Event run, state pemasok tiruan, dan hitungan per alamat IP ada di memori proses. Instance kedua akan melihat dunia yang berbeda.

| Setelan `deploy.yml` | Alasan |
|---|---|
| `--min 0 --max 1` | Tidak ada instance saat tidak ada orang. Tingkat service, bukan revisi, supaya revisi lama tidak ikut menyala dan ditagih |
| `--cpu-throttling` | CPU hanya selama ada request (request-based billing), yang punya jatah gratis |
| `--timeout 3600` | Maksimum Cloud Run. Satu stream SSE adalah satu request |
| `--concurrency 250` | Setiap panel yang terbuka memegang satu request, dan tidak ada instance kedua untuk menampung yang ke-81 |

Variable `API_ALWAYS_ON=true` mengganti dua baris pertama dengan `--min 1 --no-cpu-throttling`, untuk hari penjurian atau final.

**Yang terjadi saat tidak ada request, atau instance mati.** Run bekerja di latar belakang sesudah request-nya dijawab, jadi ia hanya maju selama ada panel atau request lain yang terbuka.

| Bagian | CPU dibatasi | Instance mati, lalu hidup lagi |
|---|---|---|
| Run yang sedang jalan | Berhenti di tempat. Saat CPU kembali, proses melihat waktunya hilang dan melepas run | Dilanjutkan dari `AgentStep` terakhir saat stream-nya dibuka. Tool yang sudah tercatat tidak diulang |
| Run `WAITING_APPROVAL` | Tidak terpengaruh | Aman. Lanjut saat stream dibuka sesudah diputuskan |
| PO dan pembayaran di outbox | Berhenti, lanjut di request berikutnya | Dikirim proses berikutnya dengan kunci idempotensi yang sama. Statusnya berubah di transaksi yang sama, jadi tidak ada baris atau audit ganda |
| Timer 30 detik outbox | Tidak jalan. Tidak masalah: pengiriman juga dipicu saat pesan dibuat dan saat API mulai | Mulai lagi |
| Balasan RFQ | Dijawab seketika di panggilan yang sama, jadi tidak ada yang ditunggu | Tersimpan sebagai `Quote`. Lihat batasnya di bawah |
| Pembatas login dan run per IP | Tetap memakai jam sungguhan | Hitungannya kosong. Batas run untuk semua pengunjung ada di database dan tetap berlaku |
| Login | – | Aman selama `JWT_SECRET` tidak diganti |

- **Kapan run yatim diambil.** Langsung, kalau prosesnya sempat melepasnya (dibekukan lalu hidup lagi, atau SIGTERM). Kalau mati mendadak, sesudah 45 detik tanpa tanda hidup: proses yang mengerjakan run memperbarui `AgentRun.updatedAt` tiap 10 detik. Panel yang terbuka mengeceknya tiap 5 detik, jadi tunggunya paling lama sekitar 50 detik.
- **Dua proses tidak menulis ke run yang sama.** Pengambilan run memakai satu update bersyarat yang hanya bisa dimenangkan satu proses. Proses lama yang ternyata hanya beku tertahan oleh `AgentStep.sequence`, yang unik per run: begitu proses baru menulis langkah, yang lama tidak bisa mencatat, menutup, atau melepas run itu lagi.
- **Setiap lanjutan mendapat lima menit baru**, seperti sesudah persetujuan. Batas 40 tool call tetap untuk seluruh run, dan run yang terputus lebih dari 10 kali dihentikan, supaya membuka-tutup panel tidak membeli giliran Gemini tanpa batas.
- **Mati sesudah PO atau pembayaran masuk antrean.** Persetujuan ditandai `CONSUMED` di transaksi yang sama dengan antreannya. Jadi run yang persetujuannya sudah terpakai langsung ditutup `COMPLETED` dari isi yang ditandatangani, tanpa memanggil tool atau Gemini lagi. Hal yang sama berlaku kalau Gemini gagal atau waktu habis sesudah titik itu. `COMPLETED` berarti sudah diantrekan; hasil tiap pembayaran ada di ringkasan dan di baris `Payment`.
- **Antrean gagal disimpan.** Transaksinya batal seluruhnya: persetujuan tetap `APPROVED`, PO tetap draf, tidak ada pembayaran, dan run berakhir `FAILED`. Run itu tidak dilanjutkan. Sesudah gangguan hilang, pengguna memulai run baru dan meminta tanda tangan lagi; persetujuan lama hanya berlaku untuk run lamanya.
- **Batas yang tersisa.** Proses yang mati dalam hitungan milidetik antara menandai pemasok sudah ditanyai dan menyimpan jawabannya membuat pemasok itu dianggap diam di hari demo itu. Proses beku yang hidup lagi sesudah run-nya diambil alih masih bisa menyelesaikan satu tool yang sedang berjalan; PO dan pembayaran tetap satu kali, karena persetujuannya hanya bisa dipakai sekali.

Diuji 27 Des di mesin lokal dengan mode `manual`: panel ditutup di tengah run, proses dibekukan 12 detik atau dimatikan `kill -9`, lalu panel dibuka lagi. Keduanya sampai G1 dengan 15 PO, Rp25.776.112, dan tiap tool sekali. Umur baris run dimajukan 16 menit untuk meniru instance yang mati karena sepi. Dimatikan lagi sesudah G1 disetujui: tepat 15 pesan dan 15 `PO_SENT`. Uji kedua tidak memajukan umur baris: `kill -9` tepat sesudah pembayaran atau PO masuk antrean berakhir `COMPLETED` ±49 detik kemudian, dan `kill -9` di tengah belanja sampai G1 dalam ±50 detik. **Belum dicoba di Cloud Run:** seberapa jauh CPU dibatasi, dan apakah koneksi ke Neon dan Gemini selamat sesudah dibekukan.

**Deploy tetap memutus run yang sedang jalan,** dan bisa ada dua instance sebentar. Lakukan saat tidak ada run. Google juga boleh mengganti instance kapan saja, jadi siapkan satu run yang sudah sampai G1 untuk demo langsung.
