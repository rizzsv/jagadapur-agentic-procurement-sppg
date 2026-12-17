# Rencana Phase 1 — Fondasi DapurJaga

> Versi 1.0 · 17 Des 2026 · Pemilik: Valeant
> Lingkup: KAN-7 (T-04), KAN-8 (T-19), KAN-9 (T-20), KAN-10 (T-21), KAN-11 (T-22)
> Milestone `PRD.md` §11 baris "17 Des — Fondasi": repo publik, CI, skema Prisma, versi terkunci, deploy kerangka.

## 1. Pemahaman (15 poin)

1. **DapurJaga = agen pengadaan untuk satu dapur SPPG**, bukan chatbot. Pembeda di mata juri: rencana langkah terlihat, tool call sungguhan, dan gerbang persetujuan manusia (`AI_AGENT.md` §1).
2. **Prinsip tak bisa dilanggar** (`ARCHITECTURE.md` §1): LLM merencanakan, kode memutuskan, manusia menyetujui. Semua kode phase 1 harus menyisakan ruang untuk itu, tidak memotongnya.
3. **Phase 1 adalah fondasi, bukan fitur.** Tidak ada logika agen, 17 tool, R1–R10, approval flow, seed data, mock pemasok, atau UI dashboard di phase ini.
4. **Monorepo pnpm** (ADR-001): `apps/api` (NestJS 12, CommonJS), `apps/web` (Next.js 16, App Router), `packages/shared` (Zod + tipe + helper).
5. **Versi dikunci pasti tanpa `^`** (ADR-007), lockfile di-commit, `pnpm install --frozen-lockfile` di CI dan Docker.
6. **18 model Prisma** = 17 inti (`DATA.md` §2) + `OutboxMessage`. `OutboxMessage` dipakai di kedua jalur ADR-004, jadi aman dibuat sekarang.
7. **Konvensi data** (`DATA.md` §1): ID `cuid()`, uang `BigInt` rupiah, jumlah `Decimal(12,3)`, waktu UTC, model `PascalCase` tunggal, kolom `camelCase`, enum `UPPER_SNAKE`.
8. **Rekening pemasok tidak pernah disimpan utuh**: `bankAccountHash` + 4 digit terakhir saja (`DATA.md` §1, `SECURITY.md` §1).
9. **Hash persetujuan** (ADR-003): `payloadHash = sha256(canonicalJson(payload))`, kunci terurut rekursif, uang sebagai string, tanggal ISO UTC. Helper + unit test-nya masuk phase 1 karena dipakai semua gerbang nanti.
10. **Arah dependensi satu arah** (`ARCHITECTURE.md` §3): presentation → application → domain ← infrastructure. `domain` tanpa import Nest/Prisma/SDK. Ditegakkan lint, bukan niat baik.
11. **Env divalidasi Zod saat boot**; gagal validasi = app tidak start (`INFRA.md` §2). Ini salah satu DoD phase 1.
12. **Backend satu deployable** di Cloud Run `asia-southeast1`, request-based, timeout 900 detik; DB Neon (pooled untuk app, direct untuk migrasi).
13. **Repo akan publik**: tidak ada secret, nomor HP, atau data pribadi asli di file yang di-commit. `.env.example` tanpa nilai rahasia.
14. **ADR-004 masih terbuka.** Phase 1 tidak memasang BullMQ/Redis/Upstash. `REDIS_URL` hanya didaftarkan sebagai env opsional yang tidak dibaca kode.
15. **Deploy dilakukan manusia.** Saya menulis konfigurasi dan workflow, tidak membuat akun, tidak login, tidak menjalankan deploy. Langkah yang butuh akun masuk `DEPLOY_CHECKLIST.md`.

## 2. Urutan kerja dan branch

| Urutan | KAN | Branch | Hasil |
|---|---|---|---|
| 1 | — | `chore/KAN-7-repo-init` | `git init`, `.gitignore`, docs dirapikan, `PLAN.md` |
| 2 | KAN-7 | `docs/KAN-7-architecture-phase1` | `ARCHITECTURE_PHASE1.md` |
| 3 | KAN-8 | `feat/KAN-8-monorepo-ci` | workspace, lint, typecheck, test, CI PR |
| 4 | KAN-9 | `feat/KAN-9-prisma-schema` | 18 model, migrasi awal, `PrismaService`, test money + hash |
| 5 | KAN-11 | `feat/KAN-11-web-skeleton` | `apps/web` + halaman health |
| 6 | KAN-10 | `feat/KAN-10-api-skeleton` | `apps/api` health, env, Docker, config deploy |
| 7 | — | `docs/KAN-10-deploy-checklist` | `DEPLOY_CHECKLIST.md`, `REPORT.md` |

Commit Conventional Commits dengan scope `api`, `web`, `shared`, `db`, `infra`, `docs`. **Tidak push, tidak buka PR** tanpa permintaan pemilik repo.

## 3. Versi yang dikunci

Dicek ke npm registry pada 17 Des 2026, semua rilis stabil (bukan RC/beta/canary).

| Paket | Versi | Catatan |
|---|---|---|
| Node | `>=24.15` (`engines`) | runtime image `node:24-slim` |
| pnpm | `12.30.1` | dipin lewat `packageManager` + corepack |
| TypeScript | `6.0.3` | sesuai ADR-007; `latest` 7.0.2 **tidak** dipakai karena typescript-eslint 8.x membatasi `<6.1.0` |
| NestJS | `12.7.2` | docs menulis 12.7.x |
| Next.js | `16.5.3` | docs menulis 16.5.2, patch terbaru dipakai |
| React | `19.3.1` | |
| Tailwind CSS | `4.3.5` | docs menulis 4.3 |
| Prisma + `@prisma/adapter-pg` | `7.10.1` | tag `latest` Prisma saat ini `8.0.0-rc.43` (RC) → ADR-007 terbukti benar, dipakai tag `prev` |
| Zod | `4.6.7` | |
| ESLint | `10.17.0` | |
| typescript-eslint | `8.76.0` | peer: `eslint ^8.57 \|\| ^9 \|\| ^10`, `typescript >=4.8.4 <6.1.0` → kompatibel |
| eslint-plugin-import-x | `4.20.3` | **pengganti** `eslint-plugin-import` (lihat asumsi A-1) |
| Prettier | `3.10.3` | `printWidth: 100`, single quote |
| Jest | `30.5.2` | `apps/api` |
| Vitest | `5.1.2` | `apps/web`, `packages/shared` |

## 4. File yang dibuat

```
.gitignore  .editorconfig  .npmrc  package.json  pnpm-workspace.yaml
eslint.config.mjs  .prettierrc  tsconfig.base.json
.github/workflows/ci.yml  .github/workflows/deploy.yml
.env.example  .dockerignore
packages/shared/        # money.ts, format.ts (formatRupiah, formatWib), app-name.ts, env & health schema
apps/api/               # main.ts, app.module.ts, config/env.schema.ts, modules/health, prisma/
apps/api/prisma/schema.prisma + migrations/
apps/api/Dockerfile
apps/web/               # app/page.tsx (status health), layout, Tailwind, shadcn
docs/phase-1/           # PLAN.md, ARCHITECTURE_PHASE1.md, DEPLOY_CHECKLIST.md, REPORT.md
```

## 5. Asumsi

- **A-1 `eslint-plugin-import` diganti `eslint-plugin-import-x`.** `ARCHITECTURE.md` §3 dan `CLEAN_CODE.md` §3 menyebut rule `import/no-restricted-paths`, tapi `eslint-plugin-import@2.32.0` hanya mendukung ESLint ≤9. `eslint-plugin-import-x` adalah fork drop-in yang mendukung ESLint 10 dan menyediakan rule yang sama dengan prefix `import-x/`. Penegakan arah layer tetap utuh; hanya nama rule yang berubah.
- **A-2 Nama produk (OD-3).** Nama paket netral `@dapurjaga/*` sesuai docs. Nama tampilan di satu konstanta `APP_DISPLAY_NAME` di `packages/shared` supaya OD-3 bisa diputuskan tanpa menyentuh banyak file.
- **A-3 ADR-004 belum diputuskan.** `OutboxMessage` dibuat; BullMQ/Redis/Upstash tidak dipasang. `REDIS_URL` ada di `.env.example` sebagai opsional dan **tidak** dibaca schema env. Bagian Upstash di T-21 menunggu keputusan tim (target sebelum CP1, 22 Des).
- **A-4 `RuleConfig` (OD-4) tidak dibuat** di phase 1. Model akan menyusul saat T-26 setelah tim memilih tempat parameter aturan.
- **A-5 Data state frontend (`FRONTEND.md` §3 no. 10) ditunda.** Phase 1 memakai `fetch` biasa di Server Component; TanStack Query tidak dipasang.
- **A-6 Folder modul kosong dibatasi.** Hanya `config/`, `common/`, `modules/health/`, dan `prisma/` yang dibuat. Sisa struktur `BACKEND.md` §1 menyusul per phase supaya tidak ada folder kosong tanpa isi di repo publik.
- **A-7 Seed kerangka kosong saja.** Isi seed sintetis adalah T-23, bukan phase ini.
- **A-8 Docs dirapikan** atas permintaan pemilik repo: `DECISIONS (1).md` → `DECISIONS.md`, dan 13 file dipindah dari subfolder ke `docs/` supaya tautan di `docs/README.md` valid. Isi dokumen tidak diubah.
- **A-10 `apps/api` adalah paket ESM, bukan CommonJS.** `BACKEND.md` menulis "NestJS 12.7.x (CommonJS)", tapi NestJS 12 dirilis ESM-only: `tsc` menolak `require` ke `@nestjs/common`. Jadi `apps/api` memakai `"type": "module"` + `module: nodenext`. Versi NestJS tetap 12.7.2 sesuai docs; yang berubah hanya format modul. Jest 30 tetap dipakai lewat preset ESM `ts-jest` (ts-jest meng-compile dengan `tsc`, jadi `emitDecoratorMetadata` tetap jalan dan DI NestJS bisa diuji nanti). `BACKEND.md` perlu dikoreksi di PR terpisah.
- **A-11 Baris PO/nota/invoice disimpan sebagai `Json`, bukan model terpisah.** `DATA.md` §2 menetapkan tepat 18 model dan tidak memuat `PurchaseOrderLine`. Supaya jumlah model persis seperti dokumen, baris disimpan di kolom `lines Json` dan bentuknya dijaga skema Zod di `packages/shared`. Konsekuensi: agregasi (mis. pangsa pemasok R2) dihitung di aplikasi, bukan SQL — aman untuk 20 pemasok dan ±40 bahan. Kalau tim mau model baris terpisah, itu perubahan skema di phase berikutnya.
- **A-12 Kebijakan supply chain pnpm.** pnpm 12 menolak paket yang rilisnya lebih muda dari `minimumReleaseAge`. Dipasang eksplisit `minimumReleaseAge: 1440` (1 hari) dan peta `allowBuilds` yang menyatakan paket mana boleh menjalankan install script. Ini menambah kontrol yang tidak diminta docs tapi sejalan dengan `SECURITY.md` §3.8.
- **A-13 Next.js dikunci 16.5.2, bukan 16.5.3.** 16.5.3 terbit 17 Des 2026 pagi, beberapa jam sebelum pekerjaan ini, dan ditolak kebijakan umur rilis di atas. 16.5.2 adalah versi yang ditulis `FRONTEND.md`.
- **A-14 `GEMINI_API_KEY` dan `JWT_SECRET` wajib hanya di production.** Keduanya belum dipakai phase 1 (agen dan auth belum ada), jadi app bisa start lokal tanpa keduanya; di `NODE_ENV=production` validasi env menolak start kalau kosong. `DATABASE_URL` dan `CORS_ORIGINS` wajib di semua environment.
- **A-9 Nomor issue.** Docs menyebut Linear `RIZ-207..RIZ-253` tapi tidak memetakan T-04/T-19–T-22 ke nomor RIZ, jadi branch dan footer commit memakai kunci Jira `KAN-7..KAN-11`. `CONTRIBUTING.md` §1 perlu diperbarui atau pemetaan RIZ dilengkapi.

## 6. Hal yang menunggu keputusan atau tindakan manusia

| Hal | Status |
|---|---|
| ADR-004 dispatcher (OD-1) | **Terbuka**, target sebelum CP1 22 Des. Phase 1 netral terhadap hasilnya. |
| OD-3 nama produk | Terbuka, dimitigasi `APP_DISPLAY_NAME`. |
| OD-4 tempat `RuleConfig` | Terbuka, tidak diblokir phase 1. |
| Docker tidak tersedia di WSL ini | Dockerfile ditulis dan di-review manual; `docker build` **belum terverifikasi**, dicatat di `REPORT.md`. |
| Drift versi Node | Lokal v26.8.2, target docs 24.15+ dan image `node:24-slim`. Docs diikuti; uji lokal berjalan di 26 sehingga ada risiko kecil perbedaan perilaku runtime. |
| Akun GCP, Neon, Vercel, Workload Identity, GitHub secret | Semua di `DEPLOY_CHECKLIST.md` sebagai perintah siap jalan untuk pemilik akun. |

## 7. Definition of Done phase 1

Hasil akhir dan buktinya ada di `REPORT.md` §2.

- [x] `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` hijau dari root (130 test).
- [x] `prisma validate` lolos, migrasi awal ada di repo, 18 model sesuai `DATA.md`.
- [x] `apps/api` jalan lokal, `/api/v1/health` balas 200, gagal start kalau env wajib kosong.
- [ ] `docker build` sukses dan container jalan non-root — **belum terverifikasi**, Docker tidak tersedia di WSL ini. Perintah uji di `DEPLOY_CHECKLIST.md` §10.
- [x] `apps/web` jalan lokal dan menampilkan status health dari API.
- [x] Workflow GitHub Actions PR dan deploy ada (deploy belum dijalankan).
- [x] Tidak ada secret di repo (`git grep` pola key/URL sudah dicek).
- [x] `REPORT.md` lengkap per KAN.
