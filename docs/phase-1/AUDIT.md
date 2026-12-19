# Audit independen phase 1 — JagaDapur / DapurJaga

**Tanggal audit:** 18 Desember 2026
**Auditor:** sesi audit independen (read-only; tidak ada commit, push, merge, atau deploy)
**Status file ini:** sengaja TIDAK di-commit.

Metode: semua kesimpulan di bawah berasal dari perintah yang dijalankan sendiri pada
**clone bersih dari GitHub** (`/tmp/jd-audit` dan `/tmp/jd-audit-pristine`), bukan dari
folder kerja, dan bukan dari klaim di `REPORT.md` / `GITHUB_SETUP_REPORT.md`.
Alat yang tersedia: gh 2.46.0, pnpm 12.30.1, Node 26.8.2, Docker 28.5.2, gitleaks 8.28.0.
`psql` tidak ada di host, jadi Postgres dijalankan sebagai container sekali pakai.

---

## 1. Vonis per task

| Jira | Linear | Task | Vonis |
|---|---|---|---|
| KAN-7 | RIZ-207 T-04 | Arsitektur + user-agent workflow | **Clear** |
| KAN-8 | RIZ-215 T-19 | Monorepo, CI lint/test, kunci versi | **Belum clear** |
| KAN-9 | RIZ-216 T-20 | Skema Prisma dan migrasi | **Clear dengan catatan** |
| KAN-10 | RIZ-217 T-21 | Kerangka backend siap deploy | **Belum clear** |
| KAN-11 | RIZ-218 T-22 | Next.js, Tailwind, shadcn/ui | **Clear dengan catatan** |

### KAN-7 / T-04 — Clear

`docs/phase-1/ARCHITECTURE_PHASE1.md` ada, 285 baris, 6 blok Mermaid.

- Semua 6 blok diparsing dengan `mermaid@11` + jsdom (`mermaid.parse`):
  ```
  b1.mmd: OK   (flowchart LR)       b4.mmd: OK   (stateDiagram-v2)
  b2.mmd: OK   (sequenceDiagram)    b5.mmd: OK   (stateDiagram-v2)
  b3.mmd: OK   (stateDiagram-v2)    b6.mmd: OK   (flowchart TD)
  ALL 6 MERMAID BLOCKS PARSE
  ```
- Gerbang G1–G5 semuanya muncul di sequence diagram §5 (`grep -nE '\bG[1-5]\b'` →
  baris 123, 128, 131, 138, 148–150, 155–156) dan dirinci di tabel §6 baris 166–170.
- Tiga state machine ada sebagai heading terpisah: §7.1 `AgentRun`, §7.2 `Approval`,
  §7.3 `PurchaseOrder` — masing-masing `stateDiagram-v2`.
- Perbedaan dengan `docs/ARCHITECTURE.md` tercatat eksplisit di §10 "Perbedaan dengan
  dokumen acuan" (mis. baris 281: state `PurchaseOrder` "tidak dirinci" di dokumen acuan,
  diturunkan dari `PRD.md` §5 F4).

Klaim di `REPORT.md` baris 10 ("6 blok Mermaid diverifikasi `mermaid.parse`") **cocok**
dengan hasil verifikasi ulang.

### KAN-8 / T-19 — Belum clear

Yang terbukti benar:

- **Kunci versi: lulus.** Tidak ada satu pun `^` atau `~` di seluruh `package.json`
  (root, `apps/api`, `apps/web`, `packages/shared`). `pnpm-lock.yaml` ter-commit
  (`git ls-files pnpm-lock.yaml` → ada).
- **Versi terpasang sesuai keputusan** (`pnpm ls -r --depth 0` di clone bersih):
  TypeScript `6.0.3`, Prisma `7.10.1` (dan `@prisma/client` 7.10.1), ESLint `10.17.0`,
  `eslint-plugin-import-x` `4.20.3`, Next `16.5.2`, Tailwind `4.3.5`, NestJS core `12.7.2`.
- `engines.node` root = `>=24.15.0`, `.nvmrc` = `24.16.0`, CI `NODE_VERSION: '24.16.0'` — konsisten.
- `pnpm install --frozen-lockfile` di clone bersih: `Done in 21.7s`, lockfile up to date,
  plus `✓ Lockfile passes supply-chain policies` (A-12: `minimumReleaseAge: 1440` dan
  `allowBuilds` ada di `pnpm-workspace.yaml` baris 8 dan 17).
- Workflow CI menjalankan lint, typecheck, test, `prisma validate`, cek drift migrasi,
  build, **dan** secret scan pada `pull_request` (dua job: `verify` + `secret-scan`).
- `docs/CONTRIBUTING.md` sudah memakai format branch baru: `backend-feature/`,
  `frontend-feature/`, `agent-feature/`, `infra-feature/`, `docs-feature/` (baris 10–14).

Yang membuatnya belum clear — lihat masalah **B-1** dan **B-3** di §2:

- **`main` tidak bisa di-lint maupun di-typecheck dari clone bersih.** Ini bukan masalah
  CI saja, ini keadaan `main` hari ini.
- **`import-x/no-restricted-paths` tidak aktif secara efektif.** Diuji langsung: rule
  tidak pernah menyala, bahkan untuk pelanggaran paling telanjang.

### KAN-9 / T-20 — Clear dengan catatan

- `pnpm prisma:validate` → `The schema at prisma/schema.prisma is valid 🚀`.
- **18 model persis**, dan namanya identik dengan `docs/DATA.md` §2
  ("17 inti + OutboxMessage", baris 19 dan 28):
  `AgentRun, AgentStep, Approval, AuditEvent, GoodsReceipt, Ingredient, Invoice, MenuPlan,
  OutboxMessage, Payment, Period, PurchaseOrder, Quote, ReferencePrice, Sppg, StockItem,
  Supplier, User`. Plus 16 enum.
- **Asumsi A-11 benar diterapkan**: baris PO/nota/invoice disimpan sebagai `Json`
  (`schema.prisma` baris 393 `lines Json`, 423, 448; `items Json` baris 237), tidak ada
  model `PurchaseOrderLine`. A-11 terdokumentasi di `PLAN.md` baris 87.
- Folder migrasi ada: `prisma/migrations/20261217000000_init/migration.sql` + `migration_lock.toml`.
- **Drift migrasi diverifikasi sendiri, bukan cuma lewat CI.** Postgres 17 dijalankan
  sebagai container sekali pakai, lalu:
  ```
  prisma migrate diff --from-migrations prisma/migrations \
    --to-schema prisma/schema.prisma --exit-code
  → No difference detected.
  ```
  Jadi klaim commit `0283e96` ("migration drift check verified by CI") **terbukti benar**,
  dan sekarang terbukti juga di luar CI.
- **Migrasi benar-benar dijalankan ke database nyata**: `prisma migrate deploy` →
  `All migrations have been successfully applied.`, lalu
  `select count(*) from information_schema.tables where table_schema='public'` → **19**
  (18 model + `_prisma_migrations`).
- **Seed ada dan jalan**: `node --experimental-strip-types prisma/seed.ts` →
  `Seed skeleton ran. SPPG rows present: 0`. Ini memang baru kerangka; data set adalah T-23
  (tertulis di `prisma.config.ts`).
- **Test hash payload jalan**: `apps/api/src/common/hashing/payload-hash.spec.ts` berisi
  **21** test, semuanya lolos — cocok dengan klaim "21 test hash payload" di `REPORT.md` baris 12.
- **`exceedsShareCap` punya test kasus lewat 20% sebesar Rp1**, persis seperti yang diminta
  (`packages/shared/src/money.spec.ts` baris 202 dan 207):
  ```
  exceedsShareCap(5_522_400n, 27_612_000n, 2000n) → false   // tepat 20,00%
  exceedsShareCap(5_522_401n, 27_612_000n, 2000n) → true    // 20% + Rp1
  ```
  Plus kasus total nol dan 100%. Total 48 test di `money.spec.ts`.

**Catatan:** masalah **B-2** di §2 (`prisma migrate deploy` gagal tanpa `SHADOW_DATABASE_URL`)
menyentuh task ini juga, tapi akibatnya ada di jalur deploy, jadi dihitung di KAN-10.

### KAN-10 / T-21 — Belum clear

Yang terbukti benar, diuji dengan menjalankan prosesnya sendiri:

- **API naik tanpa database dan `/api/v1/health` membalas `degraded`, tidak menggantung.**
  `DATABASE_URL` diarahkan ke port mati (`127.0.0.1:59999`), proses siap dalam **3 detik**:
  ```
  HTTP_STATUS=200   TIME=0.005453s
  {"status":"degraded","version":"audit-test","uptimeSeconds":2,
   "dependencies":{"database":{"status":"down","latencyMs":null}}}
  ```
- **Env salah → gagal cepat dengan pesan jelas, exit 1:**
  ```
  $ DATABASE_URL= node dist/main.js
  Konfigurasi environment tidak sah:
    - DATABASE_URL: Too small: expected string to have >=1 characters
    - DATABASE_URL: Invalid string: must start with "postgres"
  EXIT=1
  ```
- **CORS allowlist menolak origin tanpa skema**, persis seperti yang diminta dicek:
  ```
  $ CORS_ORIGINS=localhost:3000 node dist/main.js
  Konfigurasi environment tidak sah:
    - CORS_ORIGINS.0: Origin harus berupa http(s)://host[:port] tanpa path
  EXIT=1
  ```
- **CORS allowlist ditegakkan saat runtime**, bukan cuma divalidasi:
  preflight dari `http://localhost:3000` → `Access-Control-Allow-Origin: http://localhost:3000`;
  preflight dari `https://evil.example` → **tidak ada header allow-origin sama sekali**.
- **helmet aktif** — header nyata pada respons `/api/v1/health`:
  `Content-Security-Policy`, `Strict-Transport-Security: max-age=31536000; includeSubDomains`,
  `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: no-referrer`,
  `X-DNS-Prefetch-Control: off`. Tidak ada `X-Powered-By`.
- **Logger JSON** — keluaran pino satu baris per event, mis.
  `{"context":"NestApplication","message":"Nest application successfully started"}`.
- **Dockerfile user non-root: terbukti.** `docker build` dari clone pristine berhasil, lalu:
  ```
  $ docker run --rm jd-audit-api:pristine whoami   → node
  $ docker run --rm jd-audit-api:pristine id       → uid=1000(node) gid=1000(node)
  $ docker top jd-audit-run                        → UID 1000, CMD "node dist/main.js"
  ```
  Container benar-benar melayani: `/api/v1/health` → 200. Ukuran image 507MB.
  Ini **menutup satu item yang `REPORT.md` baris 13 sendiri tandai belum terverifikasi**.
- **ADR-004 netral: terbukti.** Tidak ada `bullmq`, `ioredis`, atau `@upstash/*` di dependency
  mana pun. `REDIS_URL` hanya muncul di: komentar `.env.example` (baris 37–39, ter-comment),
  komentar `env.schema.ts` baris 8–9, dan satu test yang justru membuktikan variabel itu
  diabaikan (`env.schema.spec.ts` baris 140–142: `expect(env).not.toHaveProperty('REDIS_URL')`).
  Tidak ada kode yang membacanya.
- **Workflow deploy tidak menyentuh apa pun di Google Cloud** — lihat di bawah, tapi perlu
  dicatat bahwa ia **memang berjalan otomatis** di `main` hari ini.
- **`docs/phase-1/DEPLOY_CHECKLIST.md` ada dan lengkap**, 255 baris, 12 langkah. Semua topik
  yang diminta tercakup: Cloud Run (10 sebutan), Neon (8), Secret Manager (4),
  Workload Identity (2) **dengan `attribute-condition`** (2 sebutan, baris 128–129 menjelaskan
  kenapa tidak boleh dilewati), Vercel (9), budget alert (§7 baris 165). Ada juga §10 verifikasi
  Docker lokal dan §12 pasca-deploy.

Yang membuatnya belum clear:

- **B-2**: `prisma migrate deploy` **gagal** di jalur produksi (dibuktikan, lihat §2).
- **B-5**: `.env` tidak pernah dibaca.
- **B-6**: `.dockerignore` kurang `*.tsbuildinfo`, sehingga `docker build` gagal di mesin
  developer mana pun yang pernah menjalankan `pnpm build`.
- Deploy itu sendiri memang **sengaja ditunda** dan itu wajar; tapi item di atas adalah bug
  nyata di kerangka deploy, bukan sekadar "belum di-deploy".

#### Pemuat `.env` — temuan sebelumnya dikonfirmasi

Tidak ada `dotenv`, tidak ada `@nestjs/config`, tidak ada `envFilePath`, tidak ada
`--env-file` di mana pun (`ConfigModule` di `apps/api/src/config/config.module.ts` adalah
modul buatan sendiri yang menerima env yang sudah diparsing). Dibuktikan: `.env` berisi
`DATABASE_URL` dan `CORS_ORIGINS` ditaruh di root clone, lalu API dijalankan tanpa env inline:

```
Konfigurasi environment tidak sah:
  - DATABASE_URL: Invalid input: expected string, received undefined
  - CORS_ORIGINS: Invalid input: expected string, received undefined
EXIT=1
```

Jadi **`pnpm dev:api` tidak membaca `.env`** — temuan sebelumnya benar. Ini bertabrakan dengan
baris pertama `.env.example`: "Copy to .env and fill in locally."

#### Workflow deploy memang jalan otomatis saat push ke main

Di `main` hari ini (`fb0e932`) `deploy.yml` baris 12–14 adalah `on: push: branches: [main]`
tanpa penjaga, dan run `50216315531` membuktikannya:

```
event: push, jobs: [{ name: "Build image, migrate, deploy", conclusion: failure,
  steps: [ "Set up job": success, "Checkout": success,
           "Authenticate to Google Cloud": failure,
           "Set up gcloud": skipped, "Build and push image": skipped,
           "Apply migrations": skipped, "Deploy to Cloud Run": skipped, ... ]}]
```

Dua hal penting dari situ: **(a)** jawaban atas pertanyaan "workflow deploy tidak jalan
otomatis saat push ke main?" adalah **tidak, ia jalan** — pada `main`; **(b)** tetapi ia
berhenti di langkah autentikasi, jadi **tidak ada apa pun yang tersentuh di Google Cloud** —
klaim itu di `GITHUB_SETUP_REPORT.md` baris 175 terbukti benar. Penjaga
`if: vars.GCP_WORKLOAD_IDENTITY_PROVIDER != ''` **ada di PR #2 dan belum di-merge**.

### KAN-11 / T-22 — Clear dengan catatan

- Versi sesuai yang tercatat: Next `16.5.2` (A-13 menjelaskan kenapa bukan 16.5.3),
  React `19.3.1`, Tailwind `4.3.5` + `@tailwindcss/postcss` `4.3.5`, shadcn/ui terpasang
  (`components.json` style `new-york`, baseColor `neutral`, iconLibrary `lucide`;
  komponen `badge.tsx` dan `card.tsx` ada di `src/components/ui`).
- `pnpm build` untuk web lulus di clone bersih: `✓ Compiled successfully in 7.5s`,
  2 route (`/` dinamis, `/_not-found` statis).
- **Web dan API dijalankan bersamaan dan halaman `/` benar-benar membaca health API.**
  API (dari image Docker) di port 8080 dengan Postgres nyata → `/api/v1/health` →
  `{"status":"ok","dependencies":{"database":{"status":"up","latencyMs":4}}}`.
  Halaman `/` kemudian merender:
  ```
  Status API
  Dibaca dari endpoint /api/v1/health
  Terhubung
  Basis data        terhubung · 4 ms
  Versi commit      pristine-audit
  Uptime            8 detik
  Diperiksa         18 Des 2026, 17.52 WIB
  ```
- Jalur gagal juga diuji: dengan API mati, halaman merender "Tidak terhubung" +
  "Tidak bisa menghubungi API di http://localhost:8080" + saran cold start. Tidak crash,
  tidak menggantung.

**Catatan:** `apps/web` **tidak punya satu pun test** (`vitest run --passWithNoTests` →
"No test files found"). Lihat **B-7**.

---

## 2. Masalah yang memblokir, paling parah dulu

Perbaikan di bawah **tidak dikerjakan** — ini usulan saja.

### B-1 — `main` merah dan tidak bisa dibangun dari clone bersih *(paling parah)*

Clone bersih dari GitHub pada `main`, setelah `pnpm install --frozen-lockfile` berhasil:

```
$ pnpm format:check   → All matched files use Prettier code style!   (lulus)
$ pnpm lint           → ✖ 43 problems (43 errors, 0 warnings)
$ pnpm typecheck      → 9 error TS2307 / TS2339
```

Penyebabnya terbukti: `packages/shared/dist` tidak ada di clone bersih
(`ls packages/shared/dist` → No such file or directory), dan client Prisma belum di-generate.
Folder kerja menyembunyikan ini karena `packages/shared/dist/` masih tertinggal dari build
sebelumnya — terverifikasi: folder kerja punya `app-name.d.ts`, `canonical-json.js`, dst.

Akibatnya bukan teoretis. Proteksi `main` mewajibkan status check
`Lint, typecheck, test, build` + `Secret scan` **dan** "branch harus up to date dengan main".
Selama `main` merah, **tidak ada PR tim yang bisa di-merge.**

PR #2 (`infra-feature/ci-clean-checkout-fixes`) memperbaikinya di sisi CI dan **CI-nya hijau**:

```
$ gh pr checks 2
Lint, typecheck, test, build   pass   1m3s
Secret scan                    pass   8s
```

Setelah menjalankan urutan CI dari PR #2 di clone bersih, semuanya hijau:
`prisma:generate` → `shared build` → `format:check` → `lint` (bersih) → `typecheck` (bersih)
→ `test` (**130 lolos**: 89 shared + 41 api, **0 di-skip**) → `prisma:validate` → drift
(`No difference detected`) → `build` (3 paket).

PR #1 masih merah (`Lint, typecheck, test, build: fail`, `Secret scan: fail`) karena belum
memuat perbaikan PR #2.

**Usulan perbaikan:** merge **PR #2 lebih dulu** (urutan ini memang sudah disarankan di
commit `1090711`), lalu rebase PR #1 di atas `main` dan merge. Jangan merge PR #1 duluan.

### B-2 — `prisma migrate deploy` akan gagal di produksi

Dibuktikan langsung terhadap Postgres nyata, tanpa `SHADOW_DATABASE_URL`:

```
$ prisma migrate deploy
Error: P1013
The provided database string is invalid. `datasource.shadowDatabaseUrl`
in `prisma.config.ts` must not be an empty string.
→ 0 tabel dibuat
```

Dengan `SHADOW_DATABASE_URL` diisi, perintah yang sama langsung lolos
(`All migrations have been successfully applied.`, 19 tabel).

`prisma.config.ts` menulis `shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL ?? ''` dengan
komentar "it is never set in production" — dan memang `deploy.yml` langkah "Apply migrations"
(baris 88–92) hanya menyetel `DATABASE_URL` dan `DIRECT_DATABASE_URL`. Jadi string kosong itu
persis kondisi yang ditolak Prisma 7.

Ini belum pernah terlihat karena langkah tersebut selalu `skipped` (job berhenti di auth).
Begitu Workload Identity dipasang, **deploy pertama akan gagal di langkah migrasi.**

**Usulan perbaikan:** jadikan `shadowDatabaseUrl` `undefined` (bukan `''`) ketika variabelnya
tidak ada, mis. `shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL || undefined`, lalu uji
ulang `migrate deploy` tanpa variabel itu.

### B-3 — Tiga rule `import-x` terpasang tapi tidak pernah menyala

`import-x/no-restricted-paths` terdaftar sebagai `error` — `eslint --print-config`
mengonfirmasi konfigurasinya sampai ke file target. Tapi diuji dengan pelanggaran sungguhan:

1. Dibuat `apps/api/src/modules/health/domain/audit-probe.ts` yang mengimpor
   `../health.service.js` (persis zona terlarang). ESLint hanya mengeluh soal
   `consistent-type-imports` — **`no-restricted-paths` tidak menyala**.
2. Diubah jadi import nilai agar keluhan itu hilang → **ESLint bersih total**.
3. Zona disederhanakan jadi jalur eksak (`target: './apps/api/src/modules/health/domain'`,
   `from: './apps/api/src/modules'`) → **tetap tidak menyala**.
4. Uji pamungkas: file yang **mengimpor dirinya sendiri** → `import-x/no-self-import`
   **juga tidak menyala**.

Karena rule sesederhana `no-self-import` pun diam, penyebabnya hampir pasti tidak ada
resolver: `eslint --print-config` menunjukkan `settings: {}`, jadi `eslint-plugin-import-x`
tidak bisa memetakan specifier ke jalur file, dan semua rule berbasis jalur
(`no-restricted-paths`, `no-cycle`, `no-self-import`) menjadi mati.

Ini lebih berbahaya daripada tidak memasang rule sama sekali: `eslint.config.mjs` baris 14
menjanjikan "keeps dependencies pointing inward only", dan janji itu tidak ditegakkan.
Catatan: belum ada folder `domain/` sama sekali di `apps/api/src`, jadi belum ada yang
dilanggar hari ini — ini bom waktu untuk phase berikutnya.

**Usulan perbaikan:** tambahkan `settings: { 'import-x/resolver': { typescript: true } }`
(paket `eslint-import-resolver-typescript`), lalu **ulangi keempat uji di atas** dan pastikan
masing-masing gagal sebagaimana mestinya sebelum rule dianggap aktif.

*Semua file probe sudah dihapus dan `eslint.config.mjs` dikembalikan; clone audit bersih
(`git status --porcelain` kosong) dan folder kerja tidak pernah disentuh.*

### B-4 — Clone bersih tidak bisa dipakai developer tanpa langkah manual

Konsekuensi lain dari B-1, tapi perbaikannya berbeda. Setelah PR #2 di-merge, **CI** hijau —
tetapi developer yang baru `git clone` lalu `pnpm install && pnpm lint` tetap melihat 43 error,
karena tidak ada `postinstall`/`prepare` yang menjalankan `prisma generate` dan build
`@dapurjaga/shared`. Script root hanya: `lint`, `format`, `typecheck`, `test`, `build`,
`prisma:validate`, `dev:api`, `dev:web`.

**Usulan perbaikan:** tambahkan script `prepare` (atau `postinstall`) di root yang menjalankan
`prisma generate` + build shared, atau dokumentasikan dua langkah itu di README sebagai syarat
pertama setelah clone.

### B-5 — `.env` tidak pernah dibaca, padahal `.env.example` menyuruh menyalinnya

Bukti ada di §1 KAN-10. Developer yang mengikuti instruksi `.env.example` akan mendapat
kegagalan env yang membingungkan saat `pnpm dev:api`.

**Usulan perbaikan:** pilih satu — muat `.env` di `apps/api` (mis. `node --env-file`, atau
dotenv di titik masuk sebelum `parseEnv`), **atau** ubah baris pertama `.env.example` supaya
tidak menjanjikan sesuatu yang tidak terjadi dan jelaskan cara mengekspor variabel.

### B-6 — `.dockerignore` kurang `*.tsbuildinfo`, build image gagal di mesin developer

Dibuktikan dua arah:

- Dari clone yang **pernah** menjalankan `pnpm build`: `docker build` **gagal** dengan
  `Found 4 compilation error(s)` — keempatnya `TS2307: Cannot find module '@dapurjaga/shared'`.
  Sebab pastinya diperiksa di dalam image: `packages/shared/dist` **tidak terbentuk**, hanya
  ada `tsconfig.build.tsbuildinfo`. File `tsbuildinfo` ikut terbawa dari konteks build
  (`.dockerignore` memblokir `**/dist` tapi **tidak** `*.tsbuildinfo`), sehingga `tsc`
  menganggap output sudah mutakhir dan tidak meng-emit apa pun.
- Dari clone **pristine** (tanpa artefak build): `docker build` **berhasil**, image jalan,
  `whoami` → `node`.

Jadi CI dan deploy aman (selalu checkout bersih), tapi §10 `DEPLOY_CHECKLIST.md` menyuruh
pemilik memverifikasi Docker lokal — dan di mesin yang sudah pernah build, langkah itu akan
gagal dengan error yang menunjuk ke file yang tidak salah apa-apa.

**Usulan perbaikan:** tambahkan `**/*.tsbuildinfo` ke `.dockerignore`.

### B-7 — `apps/web` tidak punya test sama sekali

`pnpm test` untuk web: `No test files found, exiting with code 0` (lolos karena
`--passWithNoTests`). Total repo 130 test, semuanya di `packages/shared` (89, di 3 file) dan
`apps/api` (41, di 2 file). **Tidak ada satu pun yang di-skip** (`grep` untuk
`.skip(`/`.todo(`/`xit(`/`xdescribe(` → kosong).

Yang paling terasa: komponen yang justru diuji manual dalam audit ini —
`health-status-card.tsx` dan `lib/api.ts`, termasuk jalur "API tidak bisa dihubungi" —
tidak punya test otomatis.

**Usulan perbaikan:** tambahkan minimal test untuk parsing respons health dan render kartu
status pada ketiga keadaan (`ok`, `degraded`, tidak terhubung).

### B-8 — `docs/BACKEND.md` masih menulis CommonJS padahal paket ESM

`docs/BACKEND.md` baris 3: "NestJS 12.7.x (**CommonJS**) · TypeScript 6.0.3 · ...".
Kenyataan: `apps/api/package.json` baris 5 `"type": "module"`, `tsconfig.json`
`module: nodenext` + `moduleResolution: nodenext`.

Ini **sudah diketahui dan dicatat** sebagai asumsi A-10 di `PLAN.md` baris 86, yang bahkan
menutup dengan "`BACKEND.md` perlu dikoreksi di PR terpisah" — tapi koreksinya belum ada.
Jadi: temuan sah, bukan kelalaian tersembunyi.

### B-9 — Proteksi `main` tidak berlaku untuk admin

`gh api .../branches/main/protection` → `enforce admins: False`.

Semua yang lain **cocok persis** dengan klaim `GITHUB_SETUP_REPORT.md` §5:
required checks `['Lint, typecheck, test, build', 'Secret scan']`, strict (up to date) `True`,
1 approval, dismiss stale reviews `True`, linear history `True`, force push `False`,
deletions `False`, conversation resolution `True`. Merge method juga cocok:
squash `True`, merge commit `False`, rebase `False`, auto-delete branch `True`.

`enforce_admins: False` tidak diklaim di laporan mana pun, jadi ini bukan klaim yang meleset —
hanya celah: pemilik repo bisa melewati seluruh gerbang di atas tanpa sengaja.

**Usulan perbaikan:** nyalakan "Do not allow bypassing the above settings", atau catat
eksplisit di `GITHUB_SETUP_REPORT.md` §5 bahwa admin sengaja dikecualikan.

### B-10 — Nama branch tidak mengikuti aturan yang baru ditulis sendiri *(ringan)*

`CONTRIBUTING.md` baris 17 menetapkan `<prefix>/<KAN-key>-<slug>`, contoh
`backend-feature/KAN-23-tool-registry`. Dua branch yang ada sekarang —
`docs-feature/github-setup` dan `infra-feature/ci-clean-checkout-fixes` — memakai prefix yang
benar tapi **tanpa kunci KAN**. Keduanya dibuat setelah aturan itu ditulis, jadi tidak
tercakup pengecualian di baris 21 (yang hanya membebaskan commit phase 1 KAN-7..KAN-11).

---

## 3. Yang tidak terverifikasi, dan kenapa

| Hal | Kenapa tidak terverifikasi |
|---|---|
| Deploy Cloud Run, Neon, Vercel yang sungguhan | **Sengaja ditunda** (scope KAN-10/KAN-11). Tidak ada kredensial GCP/Neon/Vercel, dan audit dilarang menyentuh pengaturan cloud. Terkonfirmasi tidak ada yang tersentuh di GCP: run deploy berhenti di langkah auth dengan semua langkah sesudahnya `skipped`. |
| Apakah `gitleaks-action` benar-benar menangkap secret sungguhan di PR | Yang terverifikasi hanya bahwa job-nya kini **berjalan dan hijau** di PR #2 (sebelumnya gagal sebelum memindai satu commit pun). Menanam secret palsu untuk mengujinya berarti push ke GitHub — dilarang oleh aturan audit. |
| Perilaku penjaga `if: vars.GCP_WORKLOAD_IDENTITY_PROVIDER != ''` saat variabel itu akhirnya diisi | Butuh menyetel repository variable, yaitu mengubah pengaturan GitHub. Yang bisa dibaca: penjaga itu ada di PR #2 dan belum di-merge. |
| `vercel.json` dan konfigurasi Cloud Run di kondisi nyata | Hanya keberadaan dan isinya yang dibaca; tidak ada platform untuk menerapkannya. |
| Pemetaan `T-xx` → `KAN-xx` → `RIZ-xxx` | Tidak lengkap di repo; `CONTRIBUTING.md` baris 84 dan asumsi A-9 mengakuinya sendiri. Pemetaan di prompt audit dipakai apa adanya. |
| Status Jira/Linear yang sebenarnya | Tidak dibuka; audit ini hanya **mengusulkan** status di §4. |

### Pemeriksaan keamanan: bersih

- **gitleaks seluruh history**: `14 commits scanned`, `no leaks found`.
- **gitleaks working tree**: 8 temuan, **semuanya** di `apps/web/.next/` (preview-props,
  prerender-manifest, rscinfo — artefak build Next.js yang saya sendiri hasilkan, ter-gitignore,
  tidak pernah di-commit). Bukan temuan nyata.
- **grep pola kredensial pada file ter-track**: yang muncul hanya placeholder yang jelas
  (`USER:PASSWORD`, `user:hunter2@localhost` di fixture test, `dapurjaga:localdev@localhost`
  di `DEPLOY_CHECKLIST.md`). Tidak ada `AIza…`, `sk-…`, `ghp_…`, atau private key.
- **`.env*` ter-ignore**: `.gitignore` baris 13–15 (`.env`, `.env.*`, `!.env.example`);
  satu-satunya file env ter-track adalah `.env.example`.
- **Atribusi**: `git log --all --format='%an %ae %cn %ce%n%B' | grep -niE 'claude|anthropic'`
  → **kosong**. Bersih di seluruh history.

### Konsistensi docs: nama produk

Hitungan pada file ter-track: **DapurJaga 103**, **JagaDapur 4**. Keempat kemunculan
"JagaDapur" justru membicarakan keputusan terbuka OD-3 itu sendiri (`PRD.md` baris 190,
`docs/README.md` baris 40, `REPORT.md` baris 115, `packages/shared/src/app-name.ts` baris 2).
Jadi repo konsisten memakai **DapurJaga**, dengan satu konstanta `APP_DISPLAY_NAME` sebagai
titik ubah. Dilaporkan saja, sesuai permintaan — tapi perlu dicatat bahwa papan Jira/Linear,
prompt ini, dan **nama repo GitHub** (`jagadapur-agentic-procurement-sppg`) memakai
"JagaDapur", sementara kode memakai `@dapurjaga/*`. OD-3 masih terbuka.

### README: deklarasi alat bantu (T-72/T-73)

`README.md` baris 150: "Lisensi dan daftar pustaka pihak ketiga menyusul di T-72. Deklarasi
alat bantu yang dipakai tim disiapkan di T-73." Jadi **bagiannya ada, statusnya belum
dikerjakan** dan ditandai sebagai pekerjaan T-72/T-73 — bukan klaim selesai yang meleset.

---

## 4. Rekomendasi status Linear dan Jira

| Jira | Linear | Usulan status | Alasan |
|---|---|---|---|
| KAN-7 | RIZ-207 T-04 | **Done** | Semua DoD terverifikasi sendiri; tidak ada temuan. |
| KAN-9 | RIZ-216 T-20 | **Done** | 18 model, drift nol, migrasi benar-benar diterapkan, seed jalan, test batas Rp1 ada. B-2 lahir dari `prisma.config.ts` di jalur deploy — pindahkan sebagai isu KAN-10, jangan tahan KAN-9. |
| KAN-11 | RIZ-218 T-22 | **Done dengan follow-up** | Scope eksplisit tidak termasuk deploy Vercel. Setup, build, dan pembacaan health terverifikasi end-to-end. Buat isu baru untuk B-7 (web tanpa test). |
| KAN-8 | RIZ-215 T-19 | **Tetap In Progress** | `main` belum bisa di-lint/typecheck dari clone bersih (B-1), dan `import-x` path rules mati (B-3). Bisa dipindah ke Done begitu PR #2 ter-merge **dan** B-3 diperbaiki + diuji ulang. |
| KAN-10 | RIZ-217 T-21 | **Tetap In Progress** | Dua alasan terpisah: deploy memang sengaja ditunda, **dan** ada bug nyata di kerangkanya (B-2 migrate deploy, B-5 `.env`, B-6 `.dockerignore`). Sisi runtime API sendiri sudah terbukti sehat. |

Urutan kerja yang disarankan: **merge PR #2 → perbaiki B-2 → rebase & merge PR #1 → B-3 → B-4/B-5/B-6 → B-7**.

Dua task yang bisa langsung ditandai Done hari ini: **KAN-7 dan KAN-9**. KAN-11 boleh Done
kalau tim setuju B-7 jadi isu terpisah.

---

## 5. Kebersihan audit

- Tidak ada commit, push, merge, atau deploy. Tidak ada pengaturan GitHub yang diubah.
- Folder kerja `/mnt/d/izinkompe/hackaton-ipb/jaga-dapur` **tidak disentuh** selain penulisan
  file ini; semua eksekusi terjadi di clone sementara.
- `/tmp/jd-audit`, `/tmp/jd-audit-pristine`, container Postgres/API sekali pakai, dan image
  `jd-audit-*` dihapus setelah audit.
- File ini **tidak di-commit**, sesuai aturan audit.
