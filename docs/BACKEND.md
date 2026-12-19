# Panduan backend (apps/api)

> NestJS 12.7.x (CommonJS) · TypeScript 6.0.3 · Prisma 7.10.1 + `@prisma/adapter-pg` · Zod 4.6.7 · Node 24.15+
> PIC: Valeant. Kontributor: Abiyi (tools, uji).

## 1. Struktur folder

```
apps/api/src/
  main.ts                  # bootstrap, helmet, CORS, versioning, logger JSON
  app.module.ts
  config/                  # env schema (Zod), config module
  common/                  # guards, filters, interceptors, pipes, decorators
  modules/
    auth/                  # demo login, JWT, RolesGuard
    sppg/  period/  menu/  ingredient/  inventory/
    supplier/  quote/  purchase-order/  receipt/  invoice/  payment/
    approval/              # hash, maker-checker, expiry, decision
    agent/                 # orchestrator, prompts, run/step repo, SSE
    tools/                 # 17 tool handler + registry + executor
                           #   (T-27: 7 tool baca, domain/ murni, repository baca saja)
    rules/                 # R1–R10 (domain murni) + RuleConfig berversi (ADR-008)
    allocation/            # solver pemasok (domain murni)
    report/                # draft_period_report, G5
    outbox/                # OutboxMessage, dispatcher, retry
    audit/                 # AuditEvent append-only
    mock/                  # /mock/* pemasok, lokapasar, pembayaran
    demo/                  # reset, uji juri
    health/
  prisma/                  # PrismaService (adapter-pg)
```

Per modul: `*.controller.ts` (tipis) → `*.service.ts` (use case) → `*.repository.ts` (Prisma) + `domain/*.ts` (fungsi murni).

## 2. Aturan wajib

1. **Controller tipis.** Validasi input, panggil service, kembalikan DTO. Tidak ada logika bisnis.
2. **Domain murni.** `rules/`, `allocation/`, `approval/hash.ts`, `money.ts` tanpa import Nest/Prisma. Wajib unit test.
3. **Validasi pakai Zod dari `packages/shared`** untuk body, query, argumen tool, dan respons mock. Satu skema = validasi API + JSON schema tool (`z.toJSONSchema`).
4. **Uang = `bigint` rupiah** (Prisma `BigInt`). Jumlah/berat = `Decimal`. Dilarang `number` untuk uang. Serialisasi JSON sebagai string.
5. **Waktu disimpan UTC**, ditampilkan WIB di frontend.
6. **Transaksi DB** untuk setiap use case yang menulis >1 tabel (`prisma.$transaction`).
7. **Setiap aksi yang mengubah data** menulis `AuditEvent` (actor, action, entity, before/after hash, waktu).
8. **Tidak ada `any`**, tidak ada `console.log` (pakai Logger). Error lempar `DomainError` dengan kode.
9. **Periode terkunci (G5)** → semua write ke periode itu 409 `PERIOD_LOCKED`.
10. **Mock dan uji juri** hanya aktif bila `DEMO_MODE=true`.

## 3. Konvensi API

- Base path `/api/v1`. JSON, `camelCase`. Resource jamak: `/purchase-orders`.
- Auth: `Authorization: Bearer <jwt>`. Peran: `PENGAWAS_KEUANGAN`, `KEPALA_SPPG`, `MITRA`.
- Pagination: `?cursor=&limit=` (max 100). Respons list: `{ data, nextCursor }`.
- Idempotensi: POST yang memicu aksi menerima header `Idempotency-Key`.
- Format error (seragam, dari global exception filter):

```json
{ "error": { "code": "APPROVAL_HASH_MISMATCH", "message": "Isi PO berubah setelah disetujui", "details": {}, "traceId": "…" } }
```

| HTTP | Kapan |
|---|---|
| 400 | Validasi Zod gagal (`VALIDATION_ERROR`) |
| 401/403 | Tanpa token / peran salah / maker = checker (`SELF_APPROVAL_FORBIDDEN`) |
| 404 | Tidak ada |
| 409 | Konflik state: `PERIOD_LOCKED`, `APPROVAL_ALREADY_DECIDED`, `APPROVAL_CONSUMED` |
| 410 | `APPROVAL_EXPIRED` |
| 422 | Aturan bisnis gagal: `RULE_VIOLATION`, `APPROVAL_HASH_MISMATCH`, `BANK_ACCOUNT_CHANGED` |
| 429 | Batas laju / batas agen |
| 5xx | Bug / layanan luar; selalu ada `traceId` |

## 4. Endpoint utama (draf)

| Method | Path | Peran | Fungsi |
|---|---|---|---|
| POST | `/auth/demo-login` | publik | `{ role }` → JWT 12 jam |
| GET | `/me` | semua | profil + peran |
| GET | `/periods/:id/dashboard` | semua | porsi, pagu, sisa dana, status run |
| POST | `/agent-runs` | PENGAWAS_KEUANGAN | `{ periodId, goal }` → `runId` |
| GET | `/agent-runs/:id` | semua | run + steps |
| GET | `/agent-runs/:id/stream` | semua | SSE: plan, step, approval, selesai; melanjutkan run `RESUMABLE` |
| GET | `/rules/active` | semua | parameter aturan versi aktif (baca saja, T-26) |
| GET | `/approvals?status=PENDING` | penyetuju | antrean |
| GET | `/approvals/:id` | penyetuju | payload + hash + konteks |
| POST | `/approvals/:id/decision` | penyetuju | `{ decision, payloadHash, reason? }` |
| GET | `/purchase-orders` · `/suppliers` · `/invoices` | semua | baca |
| POST | `/goods-receipts` | PENGAWAS_KEUANGAN | catat penerimaan |
| POST | `/invoices/:id/match` | PENGAWAS_KEUANGAN | cocok 3 arah |
| GET | `/reports/:periodId` | semua | laporan periode |
| POST | `/outbox/:id/retry` | PENGAWAS_KEUANGAN | kirim ulang yang gagal |
| POST | `/demo/reset` | demo | reset data (< 30 detik) |
| POST | `/demo/judge-test/unauthorized-po` | demo | uji juri: kirim PO tanpa/dengan hash salah → harus ditolak |
| GET | `/health` | publik | status + ping DB |
| * | `/mock/supplier-portal/*`, `/mock/marketplace/*`, `/mock/payments/*` | internal | layanan tiruan |

Kontrak final diturunkan ke OpenAPI (`@nestjs/swagger` atau `zod-openapi`) di `/api/docs` **[Usulan]**.

## 5. Tool executor (inti keamanan)

Urutan wajib setiap tool call:

1. Tool ada di registry **dan** diizinkan di fase run saat ini → kalau tidak: `TOOL_NOT_ALLOWED`. Registry ada di `modules/tools/read-tool-registry.ts`; tool yang tidak ada di registry sama sekali → `TOOL_NOT_FOUND` (T-27).
2. Argumen lolos Zod → kalau tidak: kembalikan error terstruktur ke LLM (bukan crash). Untuk tool baca ini sudah berjalan: `defineReadTool()` memvalidasi sebelum handler dipanggil, jadi tidak ada pemanggil yang bisa melewatinya.
3. Tool kelas **eksternal** (`send_purchase_orders`, `propose_return`, `schedule_payment`):
   - `approvalId` ada, status `APPROVED`, belum `CONSUMED`, belum kedaluwarsa.
   - `sha256(canonicalJson(payload saat ini)) === approval.payloadHash`.
   - Gerbang cocok dengan tool (G1→send PO, G3→return, G4→payment).
4. Jalankan handler dalam transaksi; aksi luar lewat outbox + `idempotencyKey = ${approvalId}:${tool}`.
5. Tandai approval `CONSUMED`, tulis `AgentStep` + `AuditEvent`.
6. Kembalikan hasil ringkas (bukan dump DB) ke orkestrator.

`request_quotes` (eksternal tidak mengikat) tanpa gerbang, tapi dibatasi 1 RFQ per pemasok per hari.

## 6. Approval

- `canonicalJson`: urutkan kunci rekursif, buang `undefined`, uang sebagai string, tanggal ISO UTC.
- `expiresAt = createdAt + 12 jam`.
- Maker-checker: `createdBy` (run milik Rina) ≠ penyetuju. G4: 2 penyetuju berbeda (KEPALA_SPPG + MITRA).
- G4: bandingkan `supplier.bankAccountHash` dengan hash saat tagihan pertama/terakhir dibayar; beda → tolak `BANK_ACCOUNT_CHANGED`, buat AuditEvent, butuh verifikasi di luar sistem.
- Keputusan dari client wajib menyertakan `payloadHash` yang dilihat user; beda → 422.

## 7. Outbox

Model `OutboxMessage { id, type, payload Json, idempotencyKey @unique, status PENDING|SENT|FAILED, attempts, lastError, createdAt, sentAt }`.
Jalur dispatcher masih **terbuka** (ADR-004). Kode handler dan tabel sama untuk kedua jalur; hanya pemicu dispatch yang beda.

## 8. Logging dan observability

- Logger JSON (pino atau Logger Nest + format JSON) ke stdout → Cloud Logging.
- Field wajib: `traceId`, `runId`, `userId`, `route`, `latencyMs`, `level`.
- **Jangan log:** JWT, API key, isi rekening, payload penuh Gemini (simpan di AgentStep saja).

## 9. Definition of Done backend

- [ ] Unit test domain lolos (rules, allocator, hash, money).
- [ ] Endpoint tervalidasi Zod, error sesuai format.
- [ ] Ada AuditEvent untuk setiap write.
- [ ] Tidak menembus gerbang (uji T-45 hijau).
- [ ] Migrasi Prisma ada di PR, `prisma validate` lolos.
