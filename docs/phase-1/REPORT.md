# Laporan phase 1 — Fondasi DapurJaga

> Versi 1.0 · 17 Des 2026 · Milestone `PRD.md` §11 baris "17 Des — Fondasi"
> Lingkup: KAN-7 (T-04), KAN-8 (T-19), KAN-9 (T-20), KAN-10 (T-21), KAN-11 (T-22)

## 1. Status per KAN

| KAN | Task | Status | Catatan |
|---|---|---|---|
| KAN-7 | T-04 Desain arsitektur + workflow agen | **Selesai** | `ARCHITECTURE_PHASE1.md`: diagram sistem, sequence diagram dengan G1–G5, 3 state machine, flowchart penegakan approval, tabel fase→tool. 6 blok Mermaid diverifikasi `mermaid.parse`. |
| KAN-8 | T-19 Monorepo, CI lint dan test, kunci versi | **Selesai** | pnpm workspace 3 paket, ESLint 10 flat config type-aware, Prettier, `tsc --noEmit`, Jest 30 + Vitest 5, workflow CI PR. Semua versi pasti tanpa `^`, lockfile di-commit. |
| KAN-9 | T-20 Skema Prisma dan migrasi | **Selesai** | 18 model, migrasi awal, `PrismaService` + `@prisma/adapter-pg`, seed kerangka, 21 test hash payload. `prisma validate` lolos. Satu catatan verifikasi di §5. |
| KAN-10 | T-21 Deploy kerangka kosong backend | **Selesai, 1 item belum terverifikasi** | `/api/v1/health` jalan dan diuji langsung, env Zod, helmet, CORS, logger JSON, Dockerfile, config Cloud Run, workflow deploy. `docker build` belum bisa diverifikasi (§5). |
| KAN-11 | T-22 Setup frontend | **Selesai** | Next.js 16 + Tailwind 4 + shadcn/ui, halaman `/` membaca `/api/v1/health` dan menampilkan statusnya, `vercel.json` siap. |

## 2. Definition of Done

| Item | Status | Bukti |
|---|---|---|
| `pnpm install --frozen-lockfile` hijau | ✅ | `Done in 2.3s` |
| `pnpm lint` hijau | ✅ | `eslint .` tanpa temuan, 3 paket |
| `pnpm typecheck` hijau | ✅ | `tsc --noEmit` × 3, 0 error |
| `pnpm test` hijau | ✅ | **130 test**: 89 di `shared`, 41 di `api` |
| `pnpm build` hijau | ✅ | shared → api → web |
| `prisma validate` lolos | ✅ | `The schema at prisma/schema.prisma is valid` |
| Migrasi awal ada di repo | ✅ | `20261217000000_init` + `migration_lock.toml`, 18 `CREATE TABLE`, 16 `CREATE TYPE` |
| 18 model sesuai `DATA.md` | ✅ | `grep -c "^model "` → 18 |
| `apps/api` jalan lokal, `/api/v1/health` balas 200 | ✅ | diuji langsung, lihat §3 |
| Gagal start kalau env wajib kosong | ✅ | exit 1 + pesan menyebut `DATABASE_URL` dan `CORS_ORIGINS` |
| `docker build` sukses, container non-root | ⚠️ **Belum terverifikasi** | Docker tidak ada di WSL ini. Perintah uji di `DEPLOY_CHECKLIST.md` §10 |
| `apps/web` jalan dan menampilkan status health | ✅ | build hijau, `/` jadi route dinamis |
| Workflow CI PR dan deploy ada | ✅ | `.github/workflows/ci.yml`, `deploy.yml` (deploy belum dijalankan) |
| Tidak ada secret di repo | ✅ | `git grep` pola connection string, API key, private key, JWT, nomor HP → hanya placeholder `localhost` milik CI |
| `REPORT.md` lengkap | ✅ | dokumen ini |

## 3. Yang diverifikasi dengan menjalankan, bukan membaca kode

```
$ node dist/main.js            # tanpa DATABASE_URL dan CORS_ORIGINS
Konfigurasi environment tidak sah:
  - DATABASE_URL: Invalid input: expected string, received undefined
  - CORS_ORIGINS: Invalid input: expected string, received undefined
exit=1

$ curl -s http://127.0.0.1:18127/api/v1/health
{"status":"degraded","version":"local-abc1234","uptimeSeconds":51,
 "checkedAt":"2026-12-17T15:50:56.810Z",
 "dependencies":{"database":{"status":"down","latencyMs":null}}}
HTTP 200

$ curl -s http://127.0.0.1:18127/api/v1/nope
{"error":{"code":"NOT_FOUND","message":"Cannot GET /api/v1/nope",
 "traceId":"4d3adfe8-244b-4e2e-8bb9-f149551a75fd"}}
HTTP 404
```

`degraded` dengan `database: down` adalah jawaban yang benar: tidak ada Postgres yang jalan di mesin ini. Header helmet lengkap, `cache-control: no-store` ada, origin yang diizinkan dapat `Access-Control-Allow-Origin` dan origin asing tidak.

## 4. Empat cacat yang ketahuan karena dijalankan

Keempatnya tidak akan terlihat dari membaca kode, dan tiga di antaranya akan muncul sebagai deploy gagal.

1. **`ValidationPipe` global membuat proses menggantung tanpa pesan.** Pipe bawaan NestJS dibangun di atas `class-validator`, sedangkan `BACKEND.md` §2.3 menetapkan validasi pakai Zod. Memasangnya tetap bukan tindakan netral: Nest mencetak `"class-validator package is missing"` lalu proses tetap hidup **tanpa pernah listen**. Di Cloud Run itu berarti revisi yang tidak pernah ready dan tidak menjelaskan apa pun. Pipe dihapus; pipe berbasis Zod menyusul bersama DTO pertama.
2. **Validasi env di dalam konstruksi modul menghasilkan gejala yang sama.** Nest mem-buffer log selama bootstrap, jadi error validasi hilang. Parsing env dipindah ke `main.ts` sebelum Nest ada, lengkap dengan tulis ke stderr dan `process.exit(1)`.
3. **`await prisma.$connect()` di `onModuleInit` menahan proses saat database tak terjangkau.** Neon free autosuspend 5 menit (`INFRA.md` §1), jadi itu kondisi normal, dan aplikasi justru harus tetap naik supaya `/health` bisa melaporkannya. Warm-up sekarang tidak memblokir, dengan batas 5 detik.
4. **`z.url()` menerima `localhost:3000`**, membaca `localhost` sebagai skema. Untuk allowlist CORS itu nilai yang tidak pernah dikirim browser mana pun, jadi akan diam-diam gagal cocok dengan origin asli. Validasi origin sekarang menuntut skema http/https, ada host, dan tanpa path.

Satu temuan lagi muncul saat menulis test, bukan saat menjalankan aplikasi: **membandingkan pangsa pemasok dalam basis point itu membulatkan**, sehingga pelanggaran batas 20% (R2) sebesar satu rupiah terbaca patuh. Ditambahkan `exceedsShareCap` yang mengalikan silang tanpa pembulatan, dan kasus pembulatannya disimpan sebagai test supaya jelas kenapa helper tampilan tidak boleh dipakai untuk cek aturan. Ini relevan langsung ke R2 di phase berikutnya.

## 5. Yang belum terverifikasi

| Hal | Kenapa | Cara memverifikasi |
|---|---|---|
| **`docker build` dan container non-root** | Docker tidak tersedia di WSL distro ini (`docker` not found, WSL integration mati) | `DEPLOY_CHECKLIST.md` §10. Termasuk `docker run --rm dapurjaga-api:local whoami` yang harus mencetak `node`, bukan `root` |
| ~~**Migrasi ↔ skema tidak drift**~~ | ~~butuh shadow database~~ | **Sudah terverifikasi 18 Des**, bukan lagi item terbuka: langkah `Check migrations match the schema` lolos di CI run pertama dengan service Postgres sekali pakai. Lihat `docs/GITHUB_SETUP_REPORT.md` §9 |
| **Workflow CI berjalan di GitHub** | ~~Belum ada remote, belum ada push~~ | **Sudah berjalan 18 Des.** Run pertama merah dan menemukan tiga masalah nyata; sesudah diperbaiki, seluruh langkah hijau. Rinciannya di `docs/GITHUB_SETUP_REPORT.md` §9 |
| **Workflow deploy berjalan** | Belum dikonfigurasi, dan sekarang sengaja dijaga supaya dilewati sampai Workload Identity diisi | Terbukti saat PR perbaikan CI di-merge ke `main`: job deploy harus **skipped**, bukan merah |
| **`/health` dengan database benar-benar hidup** | Tidak ada Postgres lokal | Setelah `docker compose up -d postgres`, `status` harus jadi `ok` dan `database.status` jadi `up` |

## 6. Versi final yang dikunci

Semua rilis stabil, dicek ke npm registry 17 Des 2026, tanpa `^`, lockfile di-commit (ADR-007).

**Runtime dan tooling:** Node `>=24.15` (`.nvmrc` 24.16.0, image `node:24-slim`) · pnpm 12.30.1 · TypeScript 6.0.3 · ESLint 10.17.0 · typescript-eslint 8.76.0 · eslint-plugin-import-x 4.20.3 · Prettier 3.10.3

**Backend:** NestJS 12.7.2 · Prisma + `@prisma/adapter-pg` + `@prisma/client-runtime-utils` 7.10.1 · pg 8.23.1 · Zod 4.6.7 · helmet 9.0.0 · nestjs-pino 5.3.2 · pino 10.4.0 · Jest 30.5.2 + ts-jest 29.4.15

**Frontend:** Next.js 16.5.2 · React 19.3.1 · Tailwind CSS 4.3.5 · class-variance-authority 0.7.1 · clsx 2.1.1 · tailwind-merge 3.7.3 · lucide-react 1.93.0 · Vitest 5.1.2

Tiga catatan versi:

- **Prisma 7.10.1, bukan `latest`.** CLI Prisma sendiri menawarkan upgrade ke `8.0.0-rc.43` — persis RC yang dihindari ADR-007. Keputusan itu terbukti benar hari ini.
- **TypeScript 6.0.3, bukan 7.0.2.** Selain karena docs menyebut 6.0.3, `typescript-eslint@8.76.0` membatasi peer-nya ke `>=4.8.4 <6.1.0`. TS 7 akan memecah lint.
- **Next.js 16.5.2, bukan 16.5.3.** 16.5.3 terbit pagi 17 Des, beberapa jam sebelum pekerjaan ini, dan ditolak kebijakan umur rilis pnpm. 16.5.2 adalah versi yang ditulis `FRONTEND.md`. Hal yang sama terjadi pada `lucide-react` 1.94.0 → dipakai 1.93.0.

## 7. Asumsi dan perbedaan dengan dokumen acuan

Lengkap di `PLAN.md` §5. Yang perlu diputuskan atau dikoreksi tim:

| # | Hal | Perlu tindakan |
|---|---|---|
| A-1 | `eslint-plugin-import` → `eslint-plugin-import-x`, rule jadi `import-x/no-restricted-paths` | Koreksi `ARCHITECTURE.md` §3 dan `CLEAN_CODE.md` §3 |
| A-10 | **`apps/api` adalah paket ESM, bukan CommonJS.** NestJS 12 dirilis ESM-only; `tsc` menolak `require` ke `@nestjs/common` | **Koreksi `BACKEND.md` baris pertama** yang menulis "(CommonJS)" |
| A-11 | Baris PO, nota, dan invoice disimpan sebagai kolom `Json`, bukan model terpisah, supaya jumlah model persis 18 seperti `DATA.md` §2 | Keputusan tim kalau mau model baris terpisah di phase berikutnya |
| A-12 | Kebijakan supply chain pnpm: `minimumReleaseAge: 1440` + peta `allowBuilds` | Tidak diminta docs, sejalan dengan `SECURITY.md` §3.8. Cukup diketahui |
| A-14 | `JWT_SECRET` dan `GEMINI_API_KEY` wajib hanya di `NODE_ENV=production` | Cukup diketahui |
| — | `CONTRIBUTING.md` §1 sudah diubah ke format branch `<tipe>/KAN-<nomor>-<slug>` | Lengkapi pemetaan `T-xx` → `KAN-xx` → `RIZ-xxx` kalau Linear tetap dipakai |
| — | 13 file `docs/` dipindah dari subfolder ke `docs/`, `DECISIONS (1).md` → `DECISIONS.md` | Tautan di `docs/README.md` sekarang valid. Isi dokumen tidak diubah |

## 8. Yang menunggu keputusan tim

| ID | Hal | Dampak ke phase 1 | Tenggat |
|---|---|---|---|
| **OD-1 / ADR-004** | Dispatcher: outbox Postgres in-request vs Redis + BullMQ | **Nol.** Model `OutboxMessage` dibuat karena dipakai kedua jalur; tidak ada BullMQ, Redis, atau Upstash yang dipasang; `REDIS_URL` hanya tercatat di `.env.example` dan tidak dibaca kode mana pun | Sebelum CP1, 22 Des (T-39 mulai 26 Des) |
| **OD-2** | Billing Gemini | Secret dibuat dengan placeholder supaya struktur deploy tidak menunggu | Sebelum agen diuji live |
| **OD-3** | Nama DapurJaga vs JagaDapur | Nama tampilan ada di satu konstanta `APP_DISPLAY_NAME` di `packages/shared`; paket tetap `@dapurjaga/*` | Sebelum poster dan README publik |
| **OD-4** | Tempat parameter aturan (`RuleConfig`) | Model tidak dibuat. `AgentRun.ruleConfigVersion` sudah ada sebagai kolom nullable supaya skema tidak perlu berubah lagi nanti | Sebelum T-26 |

## 9. Langkah manual untuk Anda

Berurutan, semuanya butuh akun Anda. Perintah lengkapnya ada di `docs/phase-1/DEPLOY_CHECKLIST.md`.

1. **Buat repo publik di GitHub dan push.** Belum ada remote, belum ada push, belum ada PR — sesuai batas yang disepakati. Lima commit siap di `main`.
2. **Aktifkan WSL integration di Docker Desktop**, lalu jalankan `DEPLOY_CHECKLIST.md` §10 untuk menutup satu-satunya item DoD yang belum terverifikasi.
3. **Project GCP, Artifact Registry, Neon, Secret Manager, Workload Identity Federation** — §1 sampai §5. Perhatikan `attribute-condition` di provider OIDC: tanpa itu, repo mana pun di GitHub bisa menukar token dan deploy ke project Anda.
4. **Variable dan secret GitHub** — §6, plus branch protection untuk `main`.
5. **Budget alert $30** — §7.
6. **Jalankan `deploy.yml`**, lalu **import repo ke Vercel** dengan Root Directory `apps/web` — §8 dan §9. Setelah URL Vercel ada, isi `CORS_ORIGINS` dan deploy ulang backend sekali lagi; tanpa itu browser akan memblokir request frontend.
7. **Putuskan ADR-004 bersama tim** sebelum 22 Des, karena T-39 mulai 26 Des.
8. **Koreksi `BACKEND.md`** soal CommonJS (A-10) — satu baris, tapi menyesatkan kalau dibiarkan.

## 10. Yang sengaja tidak dikerjakan

Di luar lingkup phase 1 dan tidak disentuh: loop agen, 17 tool, aturan R1–R10, approval flow, seed data sintetis, mock pemasok, UI dashboard, auth JWT dan guard peran, SSE.

Tidak dilakukan: push, buka PR, login atau deploy ke GCP/Neon/Vercel/GitHub, `prisma migrate deploy` ke database remote. Tidak ada secret, API key, atau connection string asli di file yang di-commit.
