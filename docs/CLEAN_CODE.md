# Aturan clean code

> Berlaku untuk `apps/api`, `apps/web`, `packages/shared`. Ditegakkan lewat ESLint, Prettier, typecheck, dan review.

## 1. TypeScript

- `strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true` **[Usulan]**.
- Dilarang `any`, `@ts-ignore`, dan non-null `!` tanpa komentar alasan. Pakai `unknown` + narrowing.
- Tipe dari skema: `z.infer<typeof Schema>`; skema bersama di `packages/shared`.
- Uang `bigint` di backend, string di JSON; tidak pernah `number` untuk rupiah.

## 2. Penamaan

| Hal | Gaya | Contoh |
|---|---|---|
| File | `kebab-case` | `purchase-order.service.ts` |
| Class/Type | `PascalCase` | `PurchaseOrderService` |
| Fungsi/variabel | `camelCase`, kata kerja untuk fungsi | `computeAllocation()` |
| Konstanta | `UPPER_SNAKE` | `MAX_TOOL_CALLS` |
| Boolean | `is/has/can` | `isLocal` |
| Tool agen | `snake_case` kata kerja | `request_quotes` |

Kode, nama, dan komentar dalam **bahasa Inggris**; teks UI dalam **bahasa Indonesia**. Istilah domain resmi (SPPG, HET, HAP) tetap.

## 3. Fungsi dan modul

- Satu fungsi satu tanggung jawab; target ≤ 40 baris, ≤ 3 parameter (lebih → objek).
- Early return, hindari nesting > 3.
- Domain murni: `rules/`, `allocation/`, `hashing/` tanpa I/O, tanpa Prisma, tanpa `Date.now()` langsung (inject clock).
- Tidak ada magic number: batas aturan dari `RuleConfig`/konstanta bernama.
- Import lewat batas layer (lihat ARCHITECTURE.md §3); ESLint `import/no-restricted-paths` menegakkan.

## 4. Error

- Error domain bertipe (`RuleViolationError`, `ApprovalInvalidError`, …) dengan `code` stabil.
- Filter global memetakan error → envelope `{ error: { code, message, details, traceId } }`.
- Jangan telan error (`catch {}` kosong dilarang). Log sekali, di batas.
- Pesan untuk pengguna: bahasa Indonesia, jelas, tanpa istilah teknis.

## 5. Komentar dan dokumentasi

- Komentar menjelaskan **kenapa**, bukan apa.
- Setiap aturan R1–R10 punya JSDoc yang menyebut sumber (Dossier/juknis) dan status **[Asumsi]** jika ada.
- `TODO` wajib berisi ID issue: `// TODO(RIZ-231): ...`.

## 6. Frontend khusus

- Komponen ≤ ~150 baris; pecah jika lebih.
- Tidak ada logika bisnis di komponen (hitung total, cek aturan) → ambil dari API.
- Format uang/tanggal lewat helper `formatRupiah`, `formatWib` di `packages/shared`.
- Aksesibilitas: label form, kontras cukup, tombol berfokus terlihat.

## 7. Tooling

| Alat | Aturan |
|---|---|
| Prettier | default, `printWidth: 100`, single quote |
| ESLint | `typescript-eslint` strict, `import`, `no-console` (kecuali script) |
| Husky + lint-staged **[Usulan]** | lint + format file yang di-stage |
| Typecheck | `tsc --noEmit` di CI per paket |

## 8. Checklist review singkat

- [ ] Nama jelas, tidak ada singkatan aneh
- [ ] Tidak ada `any`, `console.log`, magic number
- [ ] Logika domain punya unit test
- [ ] Error ditangani dan punya `code`
- [ ] Tidak ada secret atau data pribadi
- [ ] Perubahan skema disertai migrasi
