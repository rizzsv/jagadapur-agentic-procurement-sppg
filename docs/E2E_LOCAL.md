# Panduan E2E lokal — DapurJaga

Diuji 25 Des 2026 pada Fedora 45 + podman. Setiap perintah di bawah sudah dijalankan dan hasilnya tercatat.

## 0. Prasyarat

Urutannya penting. Dua kali sudah kejadian di sesi ini bahwa artefak basi menghasilkan
error yang tidak ada hubungannya dengan kode.

```bash
cd /home/jonathan/Documents/Kuliah/LOMBA/GDGOC-IPB/jagadapur-agentic-procurement-sppg

pnpm install --frozen-lockfile
pnpm --filter @dapurjaga/shared run build      # dist/ shared, JANGAN dilewat
pnpm --filter @dapurjaga/api exec prisma generate   # client Prisma, JANGAN dilewat
```

**Kenapa dua baris terakhir wajib:** `pnpm build` sebelum `prisma generate` menghasilkan
`dist/` yang tidak mengenal kolom baru, dan gejalanya adalah run agen gagal dengan
`Unknown argument modelDurationMs` — bukan error yang menyebut penyebabnya.

## 1. Postgres lokal

Docker Compose di repo memakai nama image pendek (`postgres:17-alpine`) yang ditolak
podman tanpa TTY. Pakai nama lengkap:

```bash
podman run -d --name dapurjaga-pg-test \
  -e POSTGRES_USER=dapurjaga -e POSTGRES_PASSWORD=localdev -e POSTGRES_DB=dapurjaga \
  -p 5432:5432 docker.io/library/postgres:17-alpine

# cek
nc -z localhost 5432 && echo "hidup"
```

## 2. Environment

`.env` di repo memakai `CORS_ORIGINS`, padahal `env.schema.ts` membaca **`WEB_ORIGINS`**.
Tanpa perbaikan itu CORS diam-diam jatuh ke default. Untuk E2E lokal, variabelnya:

| Variabel | Nilai E2E | Catatan |
|---|---|---|
| `DATABASE_URL` | `postgresql://dapurjaga:localdev@localhost:5432/dapurjaga?sslmode=disable` | Postgres lokal, bukan Neon |
| `DIRECT_DATABASE_URL` | sama | dipakai migrasi |
| `AGENT_MODE` | `manual` | tanpa Gemini, tanpa kuota |
| `WEB_ORIGINS` | `http://localhost:3000` | nama yang dibaca kode |
| `DEMO_MODE` | `true` | `/mock/*` hidup |
| `JWT_SECRET` | apa saja ≥ 32 karakter | hanya untuk development |

```bash
# muat ke shell (repo ini belum punya pemuat .env)
set -a; source .env; set +a
export DATABASE_URL="postgresql://dapurjaga:localdev@localhost:5432/dapurjaga?sslmode=disable"
export DIRECT_DATABASE_URL="$DATABASE_URL"
export AGENT_MODE=manual
```

## 3. Migrasi, seed, build, jalankan

```bash
pnpm --filter @dapurjaga/api exec prisma migrate deploy
pnpm --filter @dapurjaga/api exec prisma db seed
pnpm --filter @dapurjaga/api run build
node apps/api/dist/main.js          # atau: pnpm dev:api
```

**Seed wajib.** Tanpa seed, login demo menjawab `DEMO_USER_NOT_FOUND`.

## 4. Alur E2E

Base URL: `http://localhost:8080/api/v1` (health, auth, agent-runs).

```bash
B=http://localhost:8080/api/v1

# 4.1 health — harus "status":"ok" dan database "up"
curl -s $B/health

# 4.2 login demo (dua peran seed)
curl -s -X POST $B/auth/demo-login -H 'content-type: application/json' \
  -d '{"role":"PENGAWAS_KEUANGAN"}'      # Rina Kusumaningrum
curl -s -X POST $B/auth/demo-login -H 'content-type: application/json' \
  -d '{"role":"KEPALA_SPPG"}'            # Dimas Prabowo

# 4.3 otorisasi: Kepala SPPG TIDAK boleh memulai run → 403
curl -s -X POST $B/agent-runs -H "authorization: Bearer $TOKEN_KEPALA" \
  -H 'content-type: application/json' -d '{"goal":"uji"}'
# harapan: {"code":"FORBIDDEN","message":"...hanya untuk peran: PENGAWAS_KEUANGAN"}

# 4.4 mulai run sebagai Pengawas Keuangan → 201
curl -s -X POST $B/agent-runs -H "authorization: Bearer $TOKEN_PENGAWAS" \
  -H 'content-type: application/json' \
  -d '{"goal":"Siapkan belanja untuk tanggal layanan berikutnya.","serviceDates":["2027-01-04"]}'
# harapan: {"runId":"...","status":"PLANNING"}

# 4.5 tunggu ~20 detik, lalu baca hasil
curl -s $B/agent-runs/$RID  -H "authorization: Bearer $TOKEN_PENGAWAS"
curl -s $B/agent-runs/$RID/steps -H "authorization: Bearer $TOKEN_PENGAWAS"
curl -s $B/agent-runs/$RID/audit -H "authorization: Bearer $TOKEN_PENGAWAS"
```

Bentuk body `POST /agent-runs` adalah `{goal, serviceDates?}`. Field `mode` **ditolak**
(schema `strictObject`) — mode datang dari env `AGENT_MODE`, bukan dari request.

## 5. Hasil yang sudah terverifikasi

| Langkah | Hasil |
|---|---|
| `GET /health` | 200, database `up` |
| `POST /auth/demo-login` ×2 | 200, JWT 12 jam, Rina & Dimas |
| `POST /agent-runs` sebagai Kepala SPPG | 403 FORBIDDEN — benar |
| `POST /agent-runs` sebagai Pengawas | 201 PLANNING |
| Run `manual` | 8 langkah, 7 tool berjalan |
| Status akhir | `STOPPED` / `RULE_FAILED` |

Tujuh tool yang berjalan: `get_menu_plan` → `compute_requirements` → `get_inventory` →
`request_quotes` → `collect_quotes` → `allocate_suppliers` → `check_compliance`.

## 6. Kenapa run berhenti di `RULE_FAILED`

Verdict `check_compliance` adalah `NEEDS_EXCEPTION` dengan 8 temuan R1
`NO_REFERENCE_PRICE`, dan satu R5. Dua sebab yang keduanya nyata:

1. **Seed hanya punya harga acuan untuk 10 dari 45 bahan.** Bahan tanpa HET/HAP
   menghasilkan temuan R1.
2. **`AGENT_MODE=manual` tidak mencoba memperbaiki** (`maxRepairRounds = 0` di
   `agent-runtime.ts`). Mode `live` mendapat 2 putaran perbaikan.

Untuk melihat gerbang G1 terbuka, `AGENT_MODE=live` + `GEMINI_API_KEY` diperlukan,
karena hanya mode itu yang bisa bereaksi atas temuan R1.

## 7. Perintah verifikasi kode

```bash
pnpm lint && pnpm typecheck && pnpm test        # tanpa DB: 1.238 unit test
pnpm --filter @dapurjaga/api test:int           # butuh DB: 156 integrasi
```

Test integrasi memakai database yang sama dan **menghapus isinya** (`TRUNCATE`). Jalankan
sebelum `prisma db seed` bila kamu masih butuh data demo.

## 8. Troubleshooting

| Gejala | Sebab | Perbaikan |
|---|---|---|
| `Unknown argument modelDurationMs` | `dist/` dibangun sebelum `prisma generate` | generate lalu build ulang |
| `DEMO_USER_NOT_FOUND` | database belum di-seed | `prisma db seed` |
| `Konfigurasi environment tidak sah` | nilai `.env` memuat komentar inline | muat per variabel, jangan `source` mentah |
| 404 pada route yang ada di log | prefix-nya `/api/v1`, bukan `/api` | cek `Mapped {…}` di log startup |
| `tidak ada HET/HAP terdaftar` | seed kekurangan harga acuan | itu perilaku data, bukan bug kode |
