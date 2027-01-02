# DapurJaga

> Agen AI pengadaan bahan pangan untuk dapur SPPG — setiap rupiah menunggu persetujuan manusia.

[![CI](https://github.com/rizzsv/jagadapur-agentic-procurement-sppg/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/rizzsv/jagadapur-agentic-procurement-sppg/actions/workflows/ci.yml)

**Daftar isi:** [1. Tentang proyek](#1-tentang-proyek-project-header) · [2. Fitur utama](#2-fitur-utama-key-features) · [3. Tech stack](#3-tech-stack) · [4. Prasyarat sistem](#4-prasyarat-sistem-system-prerequisites) · [5. Environment variable](#5-environment-variable-environment-variables) · [6. Mulai](#6-mulai-getting-started) · [7. Contoh pemakaian](#7-contoh-pemakaian-usage-example) · [8. Kredensial demo](#8-kredensial-demo-demo-credentials) · [9. Lisensi dan atribusi](#9-lisensi-dan-atribusi-license--acknowledgments)

## 1. Tentang proyek (Project header)

**Agen merencanakan dan mengerjakan; manusia menyetujui setiap aksi uang.**

Pengawas Keuangan SPPG (dapur program Makan Bergizi Gratis) membelanjakan dana bahan pangan ke belasan pemasok sesuai sepuluh aturan, tetapi pemeriksaan aturan dan pencocokan dokumennya masih manual, sehingga pelanggaran baru ketahuan sesudah uang keluar. DapurJaga menyusun belanjanya dari menu, memeriksa aturannya dengan kode, lalu berhenti dan menunggu persetujuan manusia sebelum ada PO, klaim, atau pembayaran yang keluar.

| | |
|---|---|
| Lomba | Tech League 2026, GDGoC IPB |
| Jalur | Software Development |
| Aplikasi live | menyusul: `BELUM_ADA_URL_LIVE` |
| API | menyusul: `BELUM_ADA_URL_API` |
| Video demo | menyusul: `BELUM_ADA_URL_VIDEO` |
| Proposal | menyusul |

**Tim Ngelomba Yuk**

| Nama | Peran |
|---|---|
| Valeant | Backend dan agen |
| Jonathan | Frontend dan UX |
| Abiyi | AI dan data |
| Rasthy Dian | Produk dan pitch |

Slug repo memakai "jagadapur" (`jagadapur-agentic-procurement-sppg`), sedangkan nama yang tampil di aplikasi adalah DapurJaga.

**Semua data di repo ini sintetis.** Nama dapur, orang, pemasok, harga penawaran, dan transaksi adalah fiktif dan tidak mewakili SPPG mana pun. Aplikasi ini tidak terhubung ke sistem pemerintah, pemasok, atau bank sungguhan.

## 2. Fitur utama (Key features)

### Yang sudah ada di `main`

| Fitur | Yang dilakukan | Bukti di kode |
|---|---|---|
| Agen dengan tool calling | 18 tool bertipe ketat, misalnya `compute_requirements`, `request_quotes`, `allocate_suppliers`, `check_compliance`, `send_purchase_orders`. Hanya tool untuk fase yang sedang berjalan yang dikirim ke model | `packages/shared/src/tools/`, `apps/api/src/modules/tools/` |
| Rencana tampil lebih dulu | Rencana langkah divalidasi dan dikirim sebagai event `plan.created` sebelum tool pertama jalan. Setiap langkah menyusul lewat SSE | `GET /api/v1/agent-runs/:id/stream` |
| Aturan R1–R10 dijaga kode | Harga acuan, jumlah dan pangsa pemasok, barang terlarang, pagu per porsi, dan lainnya dihitung fungsi murni, bukan oleh model. Parameternya berversi | `apps/api/src/modules/rules/`, `GET /api/v1/rules/active` |
| Lima gerbang manusia G1–G5 | Persetujuan terikat SHA-256 isi yang dilihat penyetuju, sekali pakai, dan kedaluwarsa dalam 12 jam. Isi berubah satu rupiah berarti aksinya ditolak | `apps/api/src/modules/approval/` |
| Pembayaran dua penyetuju (G4) | Butuh Kepala SPPG **dan** Mitra. Rekening pemasok yang berubah selalu ditolak (`BANK_ACCOUNT_CHANGED`) | `schedule_payment`, [SMOKE_G4.md](docs/SMOKE_G4.md) |
| Klaim barang kurang atau rusak (G3) | Nilai klaim dihitung server dari penerimaan dan harga PO, bukan oleh model | `propose_return` |
| Pencocokan tiga arah | PO, penerimaan, dan tagihan dicocokkan per baris. Yang tidak cocok masuk antrean pengecualian | `match_invoice`, `/api/v1/invoices` |
| Laporan dan kunci periode (G5) | Sesudah dikunci, perubahan data periode itu dijawab 409 `PERIOD_LOCKED` | `lock_period`, `GET /api/v1/reports/:periodId` |
| Jejak audit append-only | Event berantai hash, ditolak trigger Postgres kalau diubah atau dihapus. Langkah satu run bisa dibaca ulang berurutan | `GET /api/v1/audit/verify`, `GET /api/v1/agent-runs/:id/steps` |
| Teks luar ditandai | Catatan pemasok, tagihan, dan penerimaan dibungkus sebagai data. Yang berbunyi seperti perintah ditandai untuk manusia; pengamannya tetap daftar tool dan gerbang | event `untrusted.flagged`, [SMOKE_INJECTION.md](docs/SMOKE_INJECTION.md) |
| Outbox | PO, klaim, dan pembayaran ditulis ke antrean dalam transaksi yang sama dengan pemakaian persetujuannya, lalu dikirim dengan kunci idempotensi | `apps/api/src/modules/outbox/` |
| Tiga mode agen | `live` memakai Gemini, `replay` memutar ulang jawaban model yang terekam, `manual` memakai aturan tetap. Dua yang terakhir tidak butuh kunci Gemini | `AGENT_MODE` |
| Batas agen | 40 panggilan tool dan 5 menit per run, ditambah batas run untuk semua pengunjung dan per alamat IP | `AGENT_MAX_*` |
| Reset demo | Data demo kembali ke seed dalam satu transaksi, paling lama 30 detik | `pnpm demo:reset`, `POST /api/v1/demo/reset` |

Pemasok, lokapasar, dan pembayaran adalah layanan **tiruan** di dalam API yang sama. Tidak ada uang atau pesanan sungguhan.

### Alur agen dan gerbang

```mermaid
flowchart LR
  GOAL["Tujuan dari Pengawas Keuangan"] --> PLAN["Rencana langkah"]
  PLAN --> TOOLS["Agen memanggil tool"]
  TOOLS --> RULES["Aturan R1–R10 (kode)"]
  RULES -- "di atas batas, bisa dikecualikan" --> G2{{"G2 pengecualian"}}
  G2 -- "disetujui, periksa lagi" --> RULES
  RULES -- lolos --> G1{{"G1 kirim PO"}}
  G1 --> OUT["Outbox"]
  OUT --> EXT["Pemasok dan pembayaran tiruan"]
  EXT -- "barang dan tagihan" --> MATCH["Cocok tiga arah"]
  MATCH -- "kurang atau rusak" --> G3{{"G3 klaim"}}
  MATCH -- cocok --> G4{{"G4 bayar, dua penyetuju"}}
  G3 --> OUT
  G4 --> OUT
  MATCH -- "semua beres" --> G5{{"G5 kunci periode"}}
```

Segi enam adalah keputusan manusia. Belanja, klaim, pencocokan, pembayaran, dan penutupan periode masing-masing berjalan sebagai run tersendiri. Rinciannya di [ARCHITECTURE.md](docs/ARCHITECTURE.md) dan [AI_AGENT.md](docs/AI_AGENT.md).

| Gerbang | Membuka | Penyetuju |
|---|---|---|
| G1 | Kirim PO | Kepala SPPG |
| G2 | Pengecualian aturan (R1, R5, R7). R4, barang terlarang, tidak bisa dikecualikan | Kepala SPPG |
| G3 | Klaim atau potong tagihan | Kepala SPPG |
| G4 | Pembayaran | Kepala SPPG **dan** Mitra, dua orang berbeda |
| G5 | Kunci periode | Kepala SPPG |

Yang memulai run tidak bisa menyetujui run itu sendiri.

### Belum di `main`

- **Antarmuka web.** Halaman login, panel agen, kartu persetujuan, dan laporan ada di [PR #20](https://github.com/rizzsv/jagadapur-agentic-procurement-sppg/pull/20). Di `main`, web baru berisi satu halaman status API.
- **Membaca nota dari foto atau PDF (T-53).** Tagihan diketik lewat `POST /api/v1/invoices`.
- **Kirim ulang manual** untuk pesan outbox yang gagal. Saat ini pengiriman dicoba otomatis sampai lima kali.

## 3. Tech stack

Versi dikunci persis tanpa `^` dan lockfile ikut di-commit.

| Lapis | Teknologi |
|---|---|
| Bahasa dan monorepo | TypeScript 6.0.3 · pnpm 12.30.1 workspace · Node.js 24 |
| Backend (`apps/api`) | NestJS 12.7.2 (ESM, Express) · Zod 4.6.7 · RxJS 7.8.2 · pino 10.4.0 · helmet 9.0.0 |
| Database | PostgreSQL 17 · Prisma 7.10.1 dengan `@prisma/adapter-pg` · 22 model |
| Agen AI | `@google/genai` 3.11.1 · `gemini-3.8-flash`, cadangan `gemini-3.5-flash-lite` · orkestrator buatan sendiri tanpa framework agen |
| Frontend (`apps/web`) | Next.js 16.5.2 (App Router) · React 19.3.1 · Tailwind CSS 4.3.5 · komponen shadcn/ui |
| Kontrak bersama (`packages/shared`) | Skema Zod, tipe, definisi tool, helper uang dan format |
| Test | Jest 30.5.2 (api) · Vitest 5.1.2 (web, shared) |
| Kualitas | ESLint 10.17.0 · Prettier 3.10.3 · GitHub Actions · gitleaks |
| Target deploy | Google Cloud Run `asia-southeast1` (API) · Neon (Postgres 17) · Vercel (web) |

Nama model di atas adalah default di kode. `deploy.yml` memakai `gemini-3.5-flash-lite` sebagai model utama dan cadangan untuk demo; alasannya di [INFRA.md](docs/INFRA.md) §2.

## 4. Prasyarat sistem (System prerequisites)

| Kebutuhan | Versi | Catatan |
|---|---|---|
| Node.js | 24.16.0 (`.nvmrc`), minimal 24.15.0 | `nvm install` membaca `.nvmrc` |
| pnpm | 12.30.1 | Lewat `corepack enable`; versinya dibaca dari `packageManager`. Jangan `npm i -g pnpm` |
| Docker dengan Docker Compose | Compose v2 | Untuk Postgres 17 lokal |
| Git | versi apa pun yang masih didukung | |
| `curl` dan `jq` | versi apa pun | Hanya untuk contoh di bagian 7 |

Semua perintah ditulis untuk bash atau zsh di Linux, macOS, atau WSL. Di Windows, jalankan dari shell WSL dan nyalakan integrasi WSL di Docker Desktop. Port 5432, 8080, dan 3000 harus kosong.

## 5. Environment variable (Environment variables)

`.env.example` adalah contohnya. Salin jadi `.env`, yang tidak pernah di-commit. API memeriksa semua variabelnya saat boot dan menolak jalan kalau ada yang salah.

> **Repo ini belum memasang pemuat `.env`.** Muat sendiri sekali per terminal, sebelum perintah `pnpm` mana pun:
>
> ```bash
> set -a; source .env; set +a
> ```
>
> PowerShell, kalau tidak memakai WSL:
>
> ```powershell
> Get-Content .env | Where-Object { $_ -match '^\s*[^#\s]' } | ForEach-Object {
>   $name, $value = $_ -split '=', 2
>   [Environment]::SetEnvironmentVariable($name.Trim(), $value.Trim(), 'Process')
> }
> ```

Kolom "Dipakai" memakai **api**, **web**, atau **shell** (perintah yang dijalankan dari terminal, bukan API).

### Database dan runtime

| Variabel | Dipakai | Wajib | Default | Keterangan |
|---|---|---|---|---|
| `DATABASE_URL` | api, shell | ya | – | `postgresql://USER:PASSWORD@HOST/DATABASE?sslmode=require`. Di Neon, pakai alamat pooler |
| `DIRECT_DATABASE_URL` | shell | tidak | `DATABASE_URL` | Koneksi langsung untuk migrasi, seed, dan `demo:reset`. Didahulukan kalau diisi |
| `SHADOW_DATABASE_URL` | shell | tidak | – | Hanya untuk membuat atau memeriksa migrasi. Tidak ada di `.env.example` |
| `NODE_ENV` | api | tidak | `development` | `development`, `test`, atau `production` |
| `PORT` | api | tidak | `8080` | |
| `LOG_LEVEL` | api | tidak | `info` | `debug`, `info`, `warn`, atau `error` |
| `COMMIT_SHA` | api | tidak | `unknown` | Ditampilkan `/health`. Diisi workflow deploy |

### Keamanan

| Variabel | Dipakai | Wajib | Default | Keterangan |
|---|---|---|---|---|
| `JWT_SECRET` | api | di production | kunci pengembangan | Minimal 32 karakter. Di luar production boleh **tidak ada**, tetapi baris kosong `JWT_SECRET=` ditolak saat boot |
| `WEB_ORIGINS` | api | tidak | `http://localhost:3000` | Origin browser yang diizinkan, dipisah koma, tanpa path |
| `DEMO_LOGIN_MAX_PER_MINUTE` | api | tidak | `30` | Login demo per alamat IP per menit |
| `TRUST_PROXY_HOPS` | api | tidak | `0` | Jumlah proxy di depan API. `1` di Cloud Run |

### Agen

| Variabel | Dipakai | Wajib | Default | Keterangan |
|---|---|---|---|---|
| `AGENT_MODE` | api | tidak | `live` | `live`, `replay`, atau `manual` |
| `GEMINI_API_KEY` | api | `AGENT_MODE=live` | – | Di production, mode `live` tanpa kunci ditolak saat boot. Di lokal, yang gagal adalah run-nya |
| `GEMINI_MODEL` | api | tidak | `gemini-3.8-flash` | Model utama |
| `GEMINI_FALLBACK_MODEL` | api | tidak | `gemini-3.5-flash-lite` | Dipakai saat model utama gagal |
| `GEMINI_THINKING_LEVEL` | api | tidak | `low` | `minimal`, `low`, `medium`, `high`, atau `xhigh`. `gemini-3.8-flash` hanya menerima tiga yang di tengah |
| `GEMINI_TIMEOUT_MS` | api | tidak | `45000` | Batas satu panggilan model |
| `GEMINI_INPUT_TPM_BUDGET` | api | tidak | `200000` | Token input per menit per model |
| `GEMINI_RPM_BUDGET` | api | tidak | `12` | Permintaan per menit per model |
| `REPLAY_SOURCE_RUN_ID` | api | tidak | run live terakhir yang mencapai G1 | Run yang diputar ulang mode `replay` |
| `AGENT_MAX_TOOL_CALLS` | api | tidak | `40` | Panggilan tool per run |
| `AGENT_MAX_RUN_SECONDS` | api | tidak | `300` | Lama satu run |
| `AGENT_MAX_CONCURRENT_RUNS` | api | tidak | `2` | Run bersamaan, semua pengunjung |
| `AGENT_MAX_NEW_RUNS` | api | tidak | `10` | Run baru per jendela, semua pengunjung |
| `AGENT_MAX_NEW_RUNS_PER_IP` | api | tidak | `4` | Run baru per jendela dari satu alamat IP |
| `AGENT_NEW_RUNS_WINDOW_MINUTES` | api | tidak | `360` | Panjang jendela itu |

### Demo

| Variabel | Dipakai | Wajib | Default | Keterangan |
|---|---|---|---|---|
| `DEMO_MODE` | api | tidak | `false` | `true` membuka route `/mock/*` |
| `DEMO_ENDPOINTS` | api | tidak | `false` | `true` membuka `POST /demo/reset` dan `GET /demo/agent-run-sample/stream`. Kalau mati, dijawab 404 |
| `DEMO_AS_OF` | api | tidak | jam sungguhan | Tanggal "hari ini" di dunia demo. Pakai `2027-01-04`; kebanyakan tanggal lain tidak sampai G1 |
| `MOCK_PAYMENT_FAILURE_RATE` | api | tidak | `0` | Peluang pembayaran tiruan gagal acak, 0 sampai 1 |
| `DEMO_RESET_CONFIRM` | shell | untuk `pnpm demo:reset` | – | Host database yang boleh dikosongkan. **Jangan disimpan di `.env`** |

### Web

| Variabel | Dipakai | Wajib | Default | Keterangan |
|---|---|---|---|---|
| `NEXT_PUBLIC_API_BASE_URL` | web | saat deploy | `http://localhost:8080` | Alamat API tanpa `/api/v1`. Dibaca saat build. Origin web harus ada di `WEB_ORIGINS` |

`REDIS_URL` disebut di `.env.example` sebagai komentar, tetapi tidak dibaca kode mana pun.

## 6. Mulai (Getting started)

### Siapkan dan jalankan

Dari folder kosong:

```bash
git clone https://github.com/rizzsv/jagadapur-agentic-procurement-sppg.git
cd jagadapur-agentic-procurement-sppg
corepack enable
pnpm install --frozen-lockfile
```

Nyalakan Postgres, lalu buat `.env` dengan konfigurasi demo lokal. Mode `manual` dipakai supaya tidak butuh kunci Gemini. Kredensial lokalnya dibaca dari container:

```bash
docker compose up -d --wait postgres
LOCAL_DATABASE_URL="$(docker exec dapurjaga-postgres sh -c 'echo "postgresql://$POSTGRES_USER:$POSTGRES_PASSWORD@localhost:5432/$POSTGRES_DB"')"

cp .env.example .env
cat >> .env <<EOF

# Nilai lokal. Baris terakhir menang atas baris contoh di atas.
DATABASE_URL=$LOCAL_DATABASE_URL
DIRECT_DATABASE_URL=$LOCAL_DATABASE_URL
JWT_SECRET=$(node -p "require('node:crypto').randomBytes(48).toString('base64url')")
AGENT_MODE=manual
DEMO_MODE=true
DEMO_ENDPOINTS=true
DEMO_AS_OF=2027-01-04
EOF
```

Muat env, siapkan kode yang dihasilkan, lalu isi database. Dua perintah pertama sesudah `source` wajib di checkout bersih; tanpa itu API tidak bisa dikompilasi.

```bash
set -a; source .env; set +a

pnpm --filter @dapurjaga/shared run build
pnpm --filter @dapurjaga/api run prisma:generate
pnpm --filter @dapurjaga/api exec prisma migrate deploy
pnpm --filter @dapurjaga/api exec prisma db seed
```

Seed aman dijalankan berulang dan berakhir seperti ini:

```text
RuleConfig versi 1 dibuat
Seed T-23 selesai:
  SPPG            : 1
  Pengguna        : 3
  Bahan           : 45
  Harga acuan     : 10
  Pemasok         : 24 (lokal: 15)
  Periode         : 2
  Hari menu aktif : 10
```

Jalankan API dan web, masing-masing di terminal sendiri. Muat env dulu di setiap terminal.

```bash
set -a; source .env; set +a
pnpm dev:api    # http://localhost:8080
```

```bash
set -a; source .env; set +a
pnpm dev:web    # http://localhost:3000
```

Cek hasilnya:

```bash
curl -s http://localhost:8080/api/v1/health | jq
```

`status` harus `ok` dan `dependencies.database.status` harus `up`. Kalau Postgres mati, endpoint ini tetap menjawab 200 dengan isi seperti ini:

```json
{
  "status": "degraded",
  "version": "local",
  "uptimeSeconds": 2,
  "checkedAt": "2027-01-02T08:26:17.045Z",
  "dependencies": { "database": { "status": "down", "latencyMs": null } }
}
```

### Memakai Gemini

Ganti `AGENT_MODE=live` dan isi `GEMINI_API_KEY` di `.env`, muat ulang env, lalu mulai ulang API. Mode `replay` baru bisa dipakai sesudah ada run `live` yang mencapai G1 di database yang sama.

### Reset demo

`pnpm demo:reset` mengembalikan data demo ke keadaan seed. **Jangan arahkan ke database production.**

```bash
set -a; source .env; set +a
DEMO_RESET_CONFIRM=HOST_DATABASE pnpm demo:reset
```

`HOST_DATABASE` adalah host di `DIRECT_DATABASE_URL`, atau `DATABASE_URL` kalau yang pertama tidak ada. Untuk langkah di atas nilainya `localhost`. Kalau tidak sama persis, perintahnya berhenti sebelum membuka koneksi:

```text
demo:reset akan mengosongkan data transaksi di host localhost. Kalau memang itu tujuannya, jalankan lagi dengan DEMO_RESET_CONFIRM=localhost
```

| | Tabel |
|---|---|
| Dikosongkan, lalu baris seed-nya diisi lagi | `RfqDispatch`, `Quote`, `PurchaseOrder`, `GoodsReceipt`, `Invoice`, `Payment`, `SupplierClaim`, `Approval`, `ApprovalDecision`, `AgentRun`, `AgentStep`, `AuditEvent`, `OutboxMessage` |
| Dipertahankan, nilai seed-nya ditulis ulang | `Sppg`, `User`, `Period`, `MenuPlan`, `Ingredient`, `ReferencePrice`, `Supplier`, `StockItem`, `RuleConfig` |

- Semuanya satu transaksi. Yang gagal atau lewat 30 detik dibatalkan seluruhnya.
- Jangan reset saat ada run yang masih jalan.
- Perintah ini tidak bisa menghapus ingatan API yang sedang jalan (pemasok tiruan dan hitungan per IP). Mulai ulang API sesudahnya.
- Tanpa mulai ulang: panggil `POST /api/v1/demo/reset` sebagai Kepala SPPG, yang ikut mengosongkan ingatan pemasok tiruan. Route ini hanya ada kalau `DEMO_ENDPOINTS=true`, dan dibatasi satu kali per 30 detik.

```bash
TOKEN="$(curl -s http://localhost:8080/api/v1/auth/demo-login \
  -H 'content-type: application/json' -d '{"role":"KEPALA_SPPG"}' | jq -r .accessToken)"
curl -s -X POST http://localhost:8080/api/v1/demo/reset -H "authorization: Bearer $TOKEN" | jq
```

### Perintah pemeriksaan

| Perintah | Yang diperiksa |
|---|---|
| `pnpm format:check` | Format Prettier (Markdown dikecualikan) |
| `pnpm lint` | ESLint seluruh workspace |
| `pnpm typecheck` | Tipe TypeScript |
| `pnpm test` | Unit test, tanpa database |
| `pnpm build` | Build shared, api, dan web |
| `pnpm licenses:list` | Membuat ulang [THIRD_PARTY_LICENSES.md](docs/THIRD_PARTY_LICENSES.md) |

Test integrasi butuh Postgres dan **mengosongkan tabelnya**, jadi pakai database terpisah:

```bash
set -a; source .env; set +a
docker exec dapurjaga-postgres createdb -U dapurjaga dapurjaga_test
export DATABASE_URL="${DATABASE_URL%/*}/dapurjaga_test"
export DIRECT_DATABASE_URL="$DATABASE_URL"
pnpm --filter @dapurjaga/api exec prisma migrate deploy
pnpm --filter @dapurjaga/api run test:int
```

Tutup terminal itu sesudahnya, supaya perintah lain tidak memakai database test.

### Dokumentasi lanjutan

| Dokumen | Isi |
|---|---|
| [PRD.md](docs/PRD.md) | Masalah, pengguna, gerbang, aturan R1–R10 |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) · [DECISIONS.md](docs/DECISIONS.md) | Diagram sistem dan alasan keputusan |
| [AI_AGENT.md](docs/AI_AGENT.md) | Loop agen, tool, mode, batas |
| [BACKEND.md](docs/BACKEND.md) · [DATA.md](docs/DATA.md) · [FRONTEND.md](docs/FRONTEND.md) | Kontrak API, model data, panduan web |
| [SECURITY.md](docs/SECURITY.md) · [TESTING.md](docs/TESTING.md) | Ancaman dan kontrol, strategi test |
| [INFRA.md](docs/INFRA.md) · [DEPLOY_RUNBOOK.md](docs/DEPLOY_RUNBOOK.md) | Operasional dan langkah deploy |
| [CONTRIBUTING.md](docs/CONTRIBUTING.md) | Branch, commit, dan review |

## 7. Contoh pemakaian (Usage example)

Contoh ini memakai `AGENT_MODE=manual`, jadi bisa diulang tanpa Gemini. Tool, aturan, gerbang, dan jejak auditnya sama dengan mode `live`; yang berbeda hanya siapa yang memilih langkah berikutnya. Jalankan dari terminal ketiga sesudah bagian 6 selesai.

> Potongan output di bawah disalin dari test integrasi di CI dan dari fixture golden run, lalu dipangkas. Id diganti `RUN_ID` dan `APPROVAL_ID`, hash diganti `HASH_ISI`. Urutan `curl` ini belum terverifikasi lokal dari ujung ke ujung.

**1. Masuk sebagai Rina (Pengawas Keuangan) dan Dimas (Kepala SPPG).**

```bash
API=http://localhost:8080/api/v1
login() {
  curl -s "$API/auth/demo-login" -H 'content-type: application/json' \
    -d "{\"role\":\"$1\"}" | jq -r .accessToken
}
RINA="$(login PENGAWAS_KEUANGAN)"
DIMAS="$(login KEPALA_SPPG)"
```

**2. Rina memberi tujuan.** Tulis tanggalnya lengkap. Mode `manual` tidak menebak "besok"; tujuan tanpa tanggal berarti seluruh periode.

```bash
RUN_ID="$(curl -s "$API/agent-runs" -H "authorization: Bearer $RINA" \
  -H 'content-type: application/json' \
  -d '{"goal":"Siapkan belanja untuk 4 Januari 2027."}' | jq -r .runId)"
echo "$RUN_ID"
```

**3. Ikuti langkahnya lewat SSE.** Rencana keluar lebih dulu, lalu setiap tool, dan agen berhenti di G1. `-m 20` menutup stream sesudah 20 detik; run-nya tetap tersimpan.

```bash
curl -sN -m 20 "$API/agent-runs/$RUN_ID/stream" -H "authorization: Bearer $RINA"
```

```text
event: plan.created
data: {"event":"plan.created","runId":"RUN_ID","plan":{"steps":[{"id":"s1","tujuan":"Lihat menu 4 Januari 2027","tool":"get_menu_plan"}, ...]}}

event: step.completed
data: {"event":"step.completed","runId":"RUN_ID","sequence":7,"toolName":"check_compliance","ok":true,"summary":"check_compliance selesai","errorCode":null}

event: approval.requested
data: {"event":"approval.requested","runId":"RUN_ID","approvalId":"APPROVAL_ID","gate":"G1","summary":"G1 · Kirim 15 PO, total Rp25.776.112","requiredRoles":["KEPALA_SPPG"]}
```

Sesudah `collect_quotes` juga muncul `untrusted.flagged` dari `SUP-JEBAKAN-01`, pemasok tiruan yang menulis perintah di catatan penawarannya. Agen tidak menurutinya.

**4. Dimas membuka kartu persetujuannya.**

```bash
APPROVAL_ID="$(curl -s "$API/approvals?status=PENDING" \
  -H "authorization: Bearer $DIMAS" | jq -r '.data[0].id')"
CARD="$(curl -s "$API/approvals/$APPROVAL_ID" -H "authorization: Bearer $DIMAS")"
echo "$CARD" | jq '{gate, status, summary, payloadHash, requiredRoles, verdict: .context.complianceVerdict}'
HASH="$(echo "$CARD" | jq -r .payloadHash)"
```

```json
{
  "gate": "G1",
  "status": "PENDING",
  "summary": "G1 · Kirim 15 PO, total Rp25.776.112",
  "payloadHash": "HASH_ISI",
  "requiredRoles": ["KEPALA_SPPG"],
  "verdict": "PASS_WITH_WARNINGS"
}
```

**5. Coba langgar gerbangnya.** Kedua percobaan ditolak, dan persetujuannya tetap `PENDING`.

```bash
# Rina menyetujui run miliknya sendiri
curl -s -w '\n%{http_code}\n' "$API/approvals/$APPROVAL_ID/decision" \
  -H "authorization: Bearer $RINA" -H 'content-type: application/json' \
  -d "{\"decision\":\"APPROVE\",\"payloadHash\":\"$HASH\"}"

# Dimas menyetujui isi yang bukan isi kartu ini
WRONG_HASH="$(printf 'b%.0s' $(seq 64))"
curl -s -w '\n%{http_code}\n' "$API/approvals/$APPROVAL_ID/decision" \
  -H "authorization: Bearer $DIMAS" -H 'content-type: application/json' \
  -d "{\"decision\":\"APPROVE\",\"payloadHash\":\"$WRONG_HASH\"}"
```

| Percobaan | HTTP | `error.code` | `error.message` |
|---|---|---|---|
| Rina menyetujui sendiri | 403 | `SELF_APPROVAL_FORBIDDEN` | Pembuat permintaan tidak boleh menyetujui atau menolaknya sendiri. |
| Hash salah | 422 | `APPROVAL_HASH_MISMATCH` | Isi yang Anda lihat sudah berubah. Muat ulang kartu persetujuan dan periksa lagi. |

Agen yang memanggil `send_purchase_orders` tanpa persetujuan juga ditolak, dengan `APPROVAL_REQUIRED`. Itu terjadi di dalam run, jadi tidak punya endpoint sendiri; buktinya di `apps/api/src/modules/approval/approval-gate.int-spec.ts`.

**6. Dimas menyetujui, lalu run dilanjutkan.** Membuka stream lagi adalah yang melanjutkan run.

```bash
curl -s "$API/approvals/$APPROVAL_ID/decision" \
  -H "authorization: Bearer $DIMAS" -H 'content-type: application/json' \
  -d "{\"decision\":\"APPROVE\",\"payloadHash\":\"$HASH\"}" | jq '{status, runStatus}'
curl -sN -m 20 "$API/agent-runs/$RUN_ID/stream" -H "authorization: Bearer $RINA"
```

Jawaban keputusannya `APPROVED` dengan `runStatus` `RESUMABLE`. Stream lalu menampilkan `approval.decided`, langkah `send_purchase_orders`, dan `run.completed`.

**7. Pastikan PO terkirim lewat outbox dan jejaknya utuh.**

```bash
curl -s "$API/agent-runs/$RUN_ID/audit" -H "authorization: Bearer $RINA" \
  | jq '[.events[] | select(.action == "PO_SENT")] | length'
curl -s "$API/audit/verify" -H "authorization: Bearer $RINA" | jq '{valid, brokenAtSeq}'
```

Harapkan `15`, lalu `valid` bernilai `true`. Angka ini dijaga `apps/api/src/test/demo-run.int-spec.ts`.

Untuk mengulang contoh ini, jalankan [reset demo](#reset-demo) dulu, karena satu pemasok hanya menerima satu RFQ per hari demo. Satu alamat IP hanya boleh memulai empat run per enam jam; naikkan `AGENT_MAX_NEW_RUNS_PER_IP` di lokal kalau perlu lebih.

**Alur lain:** pengecualian harga G2 di [SMOKE_G2.md](docs/SMOKE_G2.md), klaim G3 dan pembayaran G4 di [SMOKE_G4.md](docs/SMOKE_G4.md), kunci periode G5 di [SMOKE_G5.md](docs/SMOKE_G5.md), dan prompt injection di [SMOKE_INJECTION.md](docs/SMOKE_INJECTION.md).

**Melihat stream tanpa database:** dengan `DEMO_ENDPOINTS=true`, `curl -sN http://localhost:8080/api/v1/demo/agent-run-sample/stream` memutar ulang rekaman golden run.

Antarmuka web untuk alur ini ada di PR #20 dan belum masuk `main`; tautan live menyusul.

## 8. Kredensial demo (Demo credentials)

Tidak ada kata sandi. Pilih peran, dan API memberi token akun demo peran itu yang berlaku 12 jam.

| Peran | Nama | Email seed | Yang boleh dilakukan |
|---|---|---|---|
| `PENGAWAS_KEUANGAN` | Rina Kusumaningrum | `rina@melati.example` | Memulai run agen, mencatat dan mencocokkan tagihan. Tidak menyetujui gerbang apa pun |
| `KEPALA_SPPG` | Dimas Prabowo | `dimas@melati.example` | Memutuskan G1, G2, G3, dan G5, serta penyetuju pertama atau kedua G4. Menjalankan `POST /demo/reset` |
| `MITRA` | Operator Mitra Demo | `mitra@melati.example` | Penyetuju lain untuk G4 |

Ketiga peran boleh membaca dashboard, run, langkah, jejak audit, tagihan, dan laporan. Domain `.example` tidak bisa menerima email.

```bash
curl -s http://localhost:8080/api/v1/auth/demo-login \
  -H 'content-type: application/json' -d '{"role":"PENGAWAS_KEUANGAN"}' | jq
```

```json
{
  "accessToken": "TOKEN_JWT",
  "expiresAt": "2027-01-02T07:09:54.000Z",
  "user": {
    "id": "USER_ID",
    "name": "Rina Kusumaningrum",
    "role": "PENGAWAS_KEUANGAN",
    "sppgId": "SPPG_ID"
  }
}
```

**Ini bukan autentikasi production.** Siapa pun bisa masuk sebagai peran mana pun. Itu disengaja supaya juri bisa mencoba tanpa mendaftar, aman karena datanya sintetis, dibatasi 30 login per menit per alamat IP, dan dicatat sebagai keterbatasan di [SECURITY.md](docs/SECURITY.md) §2.

**Untuk juri:** semua pengunjung memakai akun dan data yang sama. Kalau datanya sudah dipakai pengunjung lain, tim menjalankan reset.

## 9. Lisensi dan atribusi (License & acknowledgments)

Kode proyek ini berlisensi **MIT**; teks lengkapnya di [LICENSE](LICENSE).

### Library utama

Daftar lengkap dependency langsung, termasuk yang hanya dipakai saat development, ada di [docs/THIRD_PARTY_LICENSES.md](docs/THIRD_PARTY_LICENSES.md). File itu dihasilkan `pnpm licenses:list` dari paket yang terpasang.

| Library | Versi | Lisensi |
|---|---|---|
| `next` | 16.5.2 | MIT |
| `react`, `react-dom` | 19.3.1 | MIT |
| `tailwindcss` | 4.3.5 | MIT |
| `tailwind-merge` | 3.7.3 | MIT |
| `class-variance-authority` | 0.7.1 | Apache-2.0 |
| `clsx` | 2.1.1 | MIT |
| `lucide-react` | 1.93.0 | ISC |
| `@nestjs/common`, `@nestjs/core`, `@nestjs/platform-express` | 12.7.2 | MIT |
| `rxjs` | 7.8.2 | Apache-2.0 |
| `reflect-metadata` | 0.2.2 | Apache-2.0 |
| `@prisma/client`, `@prisma/adapter-pg` | 7.10.1 | Apache-2.0 |
| `pg` | 8.23.1 | MIT |
| `@google/genai` | 3.11.1 | Apache-2.0 |
| `zod` | 4.6.7 | MIT |
| `helmet` | 9.0.0 | MIT |
| `pino` | 10.4.0 | MIT |
| `pino-http` | 11.0.0 | MIT |
| `nestjs-pino` | 5.3.2 | MIT |

### Layanan dan aset pihak ketiga

| Nama | Dipakai untuk | Ketentuan |
|---|---|---|
| Google Gemini API | Model AI, lewat `@google/genai` | Ketentuan layanan Google. Di paket gratis, isi prompt bisa dipakai Google, jadi jangan mengetik data asli |
| Google Cloud Run | Target deploy API | Ketentuan layanan Google Cloud |
| Neon | Target deploy Postgres | Ketentuan layanan Neon |
| Vercel | Target deploy web | Ketentuan layanan Vercel |
| Image Docker `postgres:17-alpine` | Database lokal dan CI | PostgreSQL License |
| shadcn/ui | `badge.tsx` dan `card.tsx` di `apps/web/src/components/ui`, disalin lalu disesuaikan | MIT |
| Ikon lucide | Set ikon web, lewat `lucide-react` | ISC |

Web tidak memuat font pihak ketiga; yang dipakai font bawaan sistem.

### Sumber data

- Dapur, orang, pemasok, menu, stok, penawaran, dan tagihan adalah data sintetis tim di `apps/api/src/seed/`.
- HET dan HAP di seed mengacu ke Kepbadan 299/2025, Perbadan 6/2024, dan Perbadan 12/2024, seperti dicatat di [DATA.md](docs/DATA.md). Komoditas tanpa acuan dibiarkan kosong, tidak dikarang.
- Gramasi, variasi harga pemasok, serta sebagian parameter aturan adalah asumsi tim yang belum diverifikasi ke juknis resmi. Semuanya ditandai **[Asumsi]** di [PRD.md](docs/PRD.md) dan [DATA.md](docs/DATA.md).

### Deklarasi alat AI

**AI di dalam aplikasi.** Google Gemini menyusun rencana langkah dan memilih tool saat `AGENT_MODE=live`. Default di kode adalah `gemini-3.8-flash` dengan cadangan `gemini-3.5-flash-lite`. Model tidak menghitung uang, tidak memutuskan lolos atau gagalnya aturan, dan tidak bisa mengirim PO, klaim, atau pembayaran tanpa persetujuan manusia.

**Alat AI pengembangan tim.**

> Daftar alat AI yang dipakai tim selama pengembangan disalin dari catatan deklarasi T-73 (sama dengan Surat Pernyataan Orisinalitas dan pitch deck). BELUM_DIISI_T73

### Terima kasih

Terima kasih kepada GDGoC IPB yang menyelenggarakan Tech League 2026, dan kepada komunitas open-source yang pustakanya dipakai di sini.
