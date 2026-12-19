# DapurJaga

> Agen AI pengadaan bahan pangan untuk satu dapur SPPG program Makan Bergizi Gratis.
> **Agen merencanakan dan mengerjakan; manusia menyetujui setiap aksi uang.**

Tech League 2026 GDGoC IPB · jalur Software Development.

Status: **fondasi (phase 1) selesai.** Backend dan frontend sudah berjalan sebagai kerangka yang sehat; loop agen, 17 tool, dan aturan R1–R10 adalah pekerjaan phase berikutnya. Ringkasan lengkap ada di [`docs/phase-1/REPORT.md`](docs/phase-1/REPORT.md).

## Fitur utama

Belum semua terpasang. Yang sudah jalan ditandai.

| Fitur | Status |
|---|---|
| `GET /api/v1/health` dengan probe database dan status `degraded` yang jujur | ✅ jalan |
| Validasi environment saat boot, gagal keras kalau konfigurasi salah | ✅ jalan |
| Skema data 19 model, uang sebagai `BigInt` rupiah, waktu UTC | ✅ jalan |
| Halaman web yang membaca status API | ✅ jalan |
| Perencanaan pengadaan oleh agen (F1) | ⏳ phase berikutnya |
| Lima gerbang persetujuan manusia G1–G5 | ⏳ phase berikutnya |
| Sepuluh aturan belanja R1–R10 | ⏳ phase berikutnya |
| Laporan periode dan jejak audit | ⏳ phase berikutnya |

Lima gerbang yang direncanakan: **G1** kirim PO · **G2** pengecualian harga · **G3** selisih penerimaan · **G4** bayar (dua penyetuju) · **G5** tutup periode. Rancangannya ada di [`docs/phase-1/ARCHITECTURE_PHASE1.md`](docs/phase-1/ARCHITECTURE_PHASE1.md).

## Tech stack

| Lapis | Isi |
|---|---|
| Monorepo | pnpm 12 workspace · TypeScript 6 · ESLint 10 · Prettier 3 |
| Backend (`apps/api`) | NestJS 12 (ESM) · Prisma 7 + `@prisma/adapter-pg` · Postgres · Zod 4 · pino · helmet |
| Frontend (`apps/web`) | Next.js 16 App Router · React 19 · Tailwind CSS 4 · shadcn/ui |
| Bersama (`packages/shared`) | Zod schema, enum, helper uang dan format rupiah/WIB |
| Test | Jest 30 (api) · Vitest 5 (shared, web) |
| Rencana deploy | Cloud Run `asia-southeast1` · Neon Postgres · Vercel |

Versi dikunci persis tanpa `^` dan lockfile ikut di-commit, sesuai ADR-007. Daftar versi final ada di [`docs/phase-1/REPORT.md`](docs/phase-1/REPORT.md) §6.

## Prasyarat

- **Node.js ≥ 24.15** (repo ini dikembangkan di 24.16.0, lihat `.nvmrc`)
- **pnpm 12.30.1** — aktifkan lewat `corepack enable`, jangan `npm i -g pnpm`
- **Postgres 17** untuk pengembangan penuh — tersedia lewat `docker compose up -d postgres`

## Environment variable

Salin contohnya, lalu isi nilainya di mesin Anda sendiri:

```bash
cp .env.example .env
```

> **Repo ini belum memasang pemuat `.env`.** Tidak ada `dotenv`, dan `nest start` tidak membaca `.env` sendiri, jadi menyalin file saja tidak cukup — variabelnya harus ada di environment shell.
>
> bash / zsh (Linux, macOS, WSL):
>
> ```bash
> set -a; source .env; set +a
> ```
>
> PowerShell (Windows):
>
> ```powershell
> Get-Content .env | Where-Object { $_ -match '^\s*[^#\s]' } | ForEach-Object {
>   $name, $value = $_ -split '=', 2
>   [Environment]::SetEnvironmentVariable($name.Trim(), $value.Trim(), 'Process')
> }
> ```
>
> Baris komentar dan baris kosong dilewati, dan `-split '=', 2` menjaga connection string yang mengandung `=` tetap utuh. Variabelnya hanya hidup di proses PowerShell itu: buka terminal baru, muat lagi.
>
> Jalankan itu sekali per terminal sebelum perintah di bawah. Menyambungkan pemuat `.env` ke script `dev` adalah pekerjaan tersendiri, dicatat di `docs/GITHUB_SETUP_REPORT.md`.

| Variabel | Wajib | Keterangan |
|---|---|---|
| `DATABASE_URL` | ya | Connection string Postgres (lewat pooler saat di Neon) |
| `DIRECT_DATABASE_URL` | untuk migrasi | Koneksi langsung, dipakai `prisma migrate` |
| `CORS_ORIGINS` | ya | Daftar origin dipisah koma, harus `http://` atau `https://` dan tanpa path |
| `PORT` | tidak | Default 8080 |
| `NODE_ENV` | tidak | `development` \| `production` \| `test` |
| `JWT_SECRET` | di production | Minimal 32 karakter |
| `GEMINI_API_KEY` | kalau `AGENT_MODE=live` | Kunci Google AI Studio |
| `NEXT_PUBLIC_API_BASE_URL` | ya (web) | Base URL API yang dibaca browser |

`.env` dan turunannya tidak pernah di-commit; hanya `.env.example` yang masuk repo.

## Mulai

```bash
corepack enable
pnpm install --frozen-lockfile

# muat environment (bash; di PowerShell pakai potongan di atas)
set -a; source .env; set +a

# siapkan database lokal dan skemanya
docker compose up -d postgres postgres-shadow
pnpm --filter @dapurjaga/api run prisma:migrate

# isi parameter aturan (RuleConfig versi 1). Aman dijalankan berulang kali
pnpm --filter @dapurjaga/api exec prisma db seed

# jalankan, masing-masing di terminal sendiri
pnpm dev:api    # http://localhost:8080
pnpm dev:web    # http://localhost:3000
```

Postgres lokal dari `docker-compose.yml` jalan di port 5432 dengan user, password, dan database `dapurjaga` / `localdev` / `dapurjaga`; shadow database untuk migrasi ada di 5433. Nilai itu khusus mesin lokal dan tidak dipakai di mana pun selain `docker compose`.

Cek semuanya sebelum membuka PR:

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

## Contoh pemakaian

```bash
$ curl -s http://localhost:8080/api/v1/health | jq
{
  "status": "ok",
  "version": "local-abc1234",
  "uptimeSeconds": 51,
  "checkedAt": "2026-12-17T15:50:56.810Z",
  "dependencies": { "database": { "status": "up", "latencyMs": 3 } }
}
```

Tanpa Postgres yang hidup, endpoint ini tetap balas **200** dengan `"status": "degraded"` dan `"database": { "status": "down" }`. Itu disengaja: database yang tidur bukan alasan proses ikut mati, dan Neon free tier memang autosuspend setelah lima menit.

Contoh alur agen dan approval menyusul bersama fiturnya.

## Kredensial demo

Belum ada. Autentikasi dan data sintetis masuk di phase berikutnya; akun demo untuk juri disiapkan di T-23 dan T-66.

## Dokumentasi

Dokumen internal tim ada di [`docs/`](docs/README.md) — PRD, arsitektur, ADR, panduan backend/frontend/data/infra/keamanan, dan checklist lomba.

Khusus phase 1:

- [`docs/phase-1/PLAN.md`](docs/phase-1/PLAN.md) — rencana dan asumsi
- [`docs/phase-1/ARCHITECTURE_PHASE1.md`](docs/phase-1/ARCHITECTURE_PHASE1.md) — diagram sistem, sequence, state machine
- [`docs/phase-1/REPORT.md`](docs/phase-1/REPORT.md) — hasil, versi final, yang belum terverifikasi
- [`docs/phase-1/DEPLOY_CHECKLIST.md`](docs/phase-1/DEPLOY_CHECKLIST.md) — langkah deploy yang butuh akun pemilik

## Cara kerja tim

Aturan lengkap di [`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md). Ringkasnya: `main` hanya diisi lewat PR, satu fitur satu branch, squash merge, minimal satu approval dari anggota lain.

| Prefix branch | Untuk |
|---|---|
| `backend-feature/` | API, service, Prisma, logika domain |
| `frontend-feature/` | Next.js, komponen, halaman |
| `agent-feature/` | agen AI, prompt, tool registry |
| `infra-feature/` | CI, Docker, deploy |
| `docs-feature/` | dokumentasi, materi |
| `fix/` | perbaikan bug |

Format `<prefix>/<KAN-key>-<slug>`, contoh `backend-feature/KAN-23-tool-registry`. Commit mengikuti Conventional Commits dengan footer `Refs: KAN-xx`.

## Lisensi dan atribusi

Lisensi dan daftar pustaka pihak ketiga menyusul di T-72. Deklarasi alat bantu yang dipakai tim disiapkan di T-73.

---

Semua data dalam proyek ini **sintetis**. Nama dapur, pemasok, penyetuju, harga, dan transaksi adalah fiktif dan tidak mewakili SPPG mana pun.
