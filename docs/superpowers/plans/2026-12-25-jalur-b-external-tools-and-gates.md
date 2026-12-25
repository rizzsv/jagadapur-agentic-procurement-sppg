# Jalur B — Tool Eksternal dan Gerbang G2/G4

> **For agentic workers:** Tulis test dulu, jalankan sampai gagal, baru implementasi
> (lihat `~/.claude/skills/test-driven-development`). Setiap tugas berakhir dengan test
> hijau dan satu commit.

**Goal:** Agen bisa menyelesaikan alur uang — mengirim PO lewat G1, meminta pengecualian
aturan lewat G2, dan menjadwalkan pembayaran lewat G4 — dengan setiap aksi eksternal
dikunci pada hash persetujuan manusia.

**Architecture:** Tiga tool baru (`create_po_drafts` kelas `internal`, `send_purchase_orders`
dan `schedule_payment` kelas `external`) plus dua payload builder (`G2`, `G4`). Gerbang
yang sudah ada (`ApprovalGateService`) tidak diubah: ia sudah memverifikasi
`approvalId`, kecocokan gate, status, kedaluwarsa, dan hash. Tugas ini mengisi apa yang
hilang di kedua ujungnya — tool yang butuh gerbang, dan payload yang di-hash.

**Tech Stack:** TypeScript 6, NestJS 12 (ESM), Prisma 7, Zod 4, Jest 30.

**Spec:** `docs/AI_AGENT.md` §3, `docs/PRD.md` §6, `docs/BACKEND.md` §5–6,
`docs/FRONTEND.md` §5.

## Global Constraints

- Uang selalu `BigInt` rupiah; tidak ada float. Serialisasi lewat `serializeRupiah`.
- `packages/shared` adalah modul murni — Zod saja, tanpa Nest, tanpa Prisma.
- `domain/` tidak boleh mengimpor NestJS, Prisma, atau SDK (ARCHITECTURE.md §3).
- Payload builder **membaca database saja**: tanpa jam, tanpa argumen model, tanpa cache.
  Dipanggil dua kali dengan hasil yang harus sama persis (BACKEND.md §5.3).
- Rekening bank tidak pernah masuk payload dalam bentuk utuh — hanya `bankAccountHash`
  dan 4 digit terakhir (SECURITY.md §1).
- Semua pesan error untuk model berbahasa Indonesia dan memakai kode yang bisa dibaca
  (`ToolError`), bukan exception.
- Nama tool dan field mengikuti `AI_AGENT.md` §3 apa adanya. Jangan mengarang nama baru.
- **Tidak ada migrasi Prisma.** Semua kolom yang dibutuhkan sudah ada
  (`Payment.approvalId`, `Invoice.status`, `PurchaseOrderStatus`). Kalau ternyata perlu,
  itu tanda desainnya salah — berhenti dan diskusikan.

## Review Focus

Kondisi yang mudah terlewat dan akibatnya mahal:

1. `send_purchase_orders` dipanggil dua kali dengan `approvalId` yang sama — yang kedua
   harus ditolak `APPROVAL_CONSUMED` dan **tidak** mengirim PO kedua kali.
2. Rekening pemasok berubah setelah G4 disetujui — hash payload berubah, aksi ditolak
   `APPROVAL_HASH_MISMATCH`, bukan diam-diam dibayar ke rekening baru.
3. `schedule_payment` atas invoice yang sudah `PAID` — ditolak `TOOL_STATE_INVALID`,
   bukan membuat pembayaran kedua.
4. `request_approval(G2)` untuk aturan yang tidak bisa dikecualikan (R2/R4/R9/R10) —
   ditolak `RULE_NOT_EXCEPTABLE`, karena kalau lolos, kartu G2 akan menjanjikan sesuatu
   yang tidak bisa diberikan.
5. `send_purchase_orders` atas draf yang hilang isinya (0 baris) — ditolak, karena
   mengirim PO kosong ke pemasok adalah aksi yang tidak bisa ditarik.
6. Dua run di dapur yang sama: approval milik run A dipakai run B — ditolak
   `APPROVAL_REQUIRED` (sudah ada di gerbang; test ini menjaga agar tidak regresi).

---

### Task 0: Seed invoice periode aktif untuk demo G4

**Kenapa ini ada:** satu-satunya invoice `RECEIVED` di seed
(`SHORTFALL_INVOICE_NUMBER`, `scenarios.ts:208`) menempel pada PO berstatus `INVOICED`
milik `previousPeriodId` (`scenarios.ts:162`). Tanpa invoice di periode aktif, G4
berakhir `APPROVAL_TARGET_EMPTY` dan demo pembayaran tidak bisa diperagakan — persis
kegagalan yang ditemukan audit pada G2.

**Files:**
- Modify: `apps/api/src/seed/scenarios.ts` (skenario baru, pola sama seperti `seedChangedAccountScenario`)
- Modify: `apps/api/src/seed/index.ts` (panggil skenario baru)
- Test: `apps/api/src/test/demo-reset.int-spec.ts`

**Interfaces:**
- Produces: `PENDING_INVOICE_NUMBER = 'INV-SUP-SAYUR-03-0012'`, satu PO `SENT` di
  `activePeriodId` dengan satu `Invoice` berstatus `RECEIVED`.

- [ ] **Step 1: Test gagal** — setelah reset demo, query invoice berstatus `RECEIVED`
  yang PO-nya di periode aktif → harus 1, bukan 0.
- [ ] **Step 2: Jalankan** → FAIL (0 invoice)
- [ ] **Step 3: Implementasi.** PO `SENT` (bukan `DRAFT`, supaya tidak ikut G1), satu baris
  `lineTotalRupiah` bulat, invoice `RECEIVED` dengan `amountRupiah` sama, dan supplier
  yang `bankAccountHash`-nya sudah terisi.
- [ ] **Step 4: Jalankan** → PASS
- [ ] **Step 5: Commit** — `feat(seed): invoice periode aktif supaya demo G4 punya isi`

---

### Task 1: Skema tiga tool di `packages/shared`

**Files:**
- Create: `packages/shared/src/tools/create-po-drafts.ts`
- Create: `packages/shared/src/tools/send-purchase-orders.ts`
- Create: `packages/shared/src/tools/schedule-payment.ts`
- Modify: `packages/shared/src/tools/tool-declaration.ts` (`ToolNameSchema`, baris 22–34)
- Modify: `packages/shared/src/tools/index.ts`
- Test: `packages/shared/src/tools/tool-declaration.spec.ts`

**Interfaces:**
- Produces: `createPoDraftsTool`, `sendPurchaseOrdersTool`, `schedulePaymentTool`
  (masing-masing `ToolSchemaDefinition`), `CreatePoDraftsArgs`, `SendPurchaseOrdersArgs`,
  `SchedulePaymentArgs`, `SendPurchaseOrdersResult`, `SchedulePaymentResult`.
- Produces: `ToolName` bertambah tiga anggota, sehingga
  `ToolNameSchema.safeParse('send_purchase_orders')` berhasil.

- [ ] **Step 1: Tulis test yang gagal**

Di `tool-declaration.spec.ts` tambahkan:

```typescript
it.each(['create_po_drafts', 'send_purchase_orders', 'schedule_payment'])(
  'should accept %s as a tool name',
  (name) => {
    expect(ToolNameSchema.safeParse(name).success).toBe(true);
  },
);

it('should require an approvalId for every external tool', () => {
  for (const tool of [sendPurchaseOrdersTool, schedulePaymentTool]) {
    const parsed = tool.argsSchema.safeParse({});
    expect(parsed.success).toBe(false);
  }
});
```

- [ ] **Step 2: Jalankan, pastikan gagal**

`pnpm --filter @dapurjaga/shared test -- tool-declaration` → FAIL: modul tidak ditemukan.

- [ ] **Step 3: Implementasi**

`CreatePoDraftsArgsSchema`: `{ drafts: array of { supplierId, lines: PurchaseOrderLines } }`,
maks 50. Deskripsi: dipakai saat agen perlu menulis draf PO dari daftar yang ia susun
sendiri, alih-alih lewat solver.

`SendPurchaseOrdersArgsSchema`: `{ approvalId: string (min 1), targetIds?: string[] (maks 50) }`.
Deskripsi menyebut G1 dan bahwa gerbangnya memeriksa hash.

`SchedulePaymentArgsSchema`: `{ approvalId: string (min 1), invoiceIds: string[] (1..50),
scheduledFor: ISO date }`.

Keduanya `strictObject`. Hasil (`...ResultSchema`) memuat `idempotencyKey`, dan untuk PO
`orderCount`, `sentCount`, `acknowledgements` (array `poId`/`confirmationNumber`).

- [ ] **Step 4: Jalankan test** → PASS
- [ ] **Step 5: Commit** — `feat(shared): skema tool create_po_drafts, send_purchase_orders, schedule_payment`

---

### Task 2: Payload G2

**Files:**
- Modify: `packages/shared/src/approval/payload.ts` (tambah `G2ApprovalPayloadSchema`, anggota union)
- Create: `apps/api/src/modules/approval/domain/g2-payload.ts`
- Modify: `apps/api/src/modules/approval/application/payload-builder.ts` (`G2PayloadBuilder`)
- Modify: `apps/api/src/modules/approval/approval.module.ts` (daftarkan `G2`)
- Test: `apps/api/src/modules/approval/domain/g2-payload.spec.ts`

**Interfaces:**
- Consumes: `ApprovalError` dari `../domain/errors.js`; `ComplianceSnapshot`.
- Produces: `buildG2Payload(input: G2PayloadInput): BuiltApprovalPayload`;
  `G2ApprovalPayloadSchema` dengan field
  `{ gate: 'G2', periodId, runId, ruleConfigVersion, verdict, exceptions: Array<{ ruleCode, subject, facts, requestedReason }> }`.
- Produces: `findExceptableFailures(runId, tx?)` di `ApprovalSourceRepository`.

**Keputusan yang dikunci di sini:** payload G2 memuat **setiap** temuan yang ingin
dikecualikan beserta `reason` yang diberikan agen. Alasannya: persetujuan G2 adalah
persetujuan atas alasan itu. Kalau alasan di luar payload, alasan bisa diganti setelah
disetujui.

- [ ] **Step 1: Test gagal** — dua kasus:
  - temuan R1 dengan `exceptionAllowed: true` menghasilkan payload dengan satu entri;
  - temuan R4 (tidak bisa dikecualikan) melempar `ApprovalError('RULE_NOT_EXCEPTABLE')`.
- [ ] **Step 2: Jalankan** → FAIL
- [ ] **Step 3: Implementasi** `buildG2Payload` membaca `failedRuleCodes` dari snapshot dan
  `RULE_EXCEPTION_ALLOWED` dari `rules/domain/compliance/result-builder.ts`. Temuan yang
  `exceptionAllowed === false` menggagalkan seluruh payload — bukan dilewati diam-diam.
- [ ] **Step 4: Jalankan** → PASS
- [ ] **Step 5: Commit**

---

### Task 3: Payload G4 dan penolakan rekening berubah

**Files:**
- Modify: `packages/shared/src/approval/payload.ts` (tambah `G4ApprovalPayloadSchema`)
- Create: `apps/api/src/modules/approval/domain/g4-payload.ts`
- Modify: `apps/api/src/modules/approval/infrastructure/approval-source.repository.ts`
  (tambah `findInvoicesForG4`)
- Modify: `apps/api/src/modules/approval/application/payload-builder.ts` (`G4PayloadBuilder`)
- Modify: `apps/api/src/modules/approval/approval.module.ts`
- Test: `apps/api/src/modules/approval/domain/g4-payload.spec.ts`

**Interfaces:**
- Produces: `buildG4Payload(input): BuiltApprovalPayload`; field payload
  `{ gate: 'G4', periodId, runId, ruleConfigVersion, invoiceCount, totalRupiah,
     invoices: Array<{ invoiceId, number, poNumber, supplierCode, supplierName,
                       amountRupiah, bankAccountHash, bankAccountLast4 }> }`.
- Produces: `findInvoicesForG4({ tx, periodId, targetIds })` mengembalikan invoice
  berstatus `RECEIVED | MATCHED` beserta PO, supplier, dan `Supplier.bankAccountHash`.

**Keputusan:** `bankAccountHash` **ada** di payload dan `bankAccountLast4` juga. Hash-nya
yang membuat perubahan rekening memutus approval; 4 digit terakhir yang dibaca manusia di
kartu. Rekening utuh tidak pernah dibaca dari `Supplier` di sini.

- [ ] **Step 1: Test gagal** — tiga kasus:
  - dua invoice menghasilkan payload dengan `totalRupiah` = jumlah keduanya;
  - invoice berstatus `PAID` tidak ikut;
  - mengubah `bankAccountHash` supplier lalu membangun ulang payload menghasilkan hash
    berbeda (assert `hashPayload(before) !== hashPayload(after)`).
- [ ] **Step 2: Jalankan** → FAIL
- [ ] **Step 3: Implementasi.** Urutkan invoice by `number`. Tolak himpunan kosong dengan
  `APPROVAL_TARGET_EMPTY`.
- [ ] **Step 4: Jalankan** → PASS
- [ ] **Step 5: Commit**

---

### Task 4: `send_purchase_orders` (G1)

**Files:**
- Create: `apps/api/src/modules/tools/po-dispatch.repository.ts`
- Create: `apps/api/src/modules/tools/external-tools.service.ts`
- Modify: `apps/api/src/modules/tools/tools.module.ts`
- Modify: `apps/api/src/modules/tools/tool-registry.ts` (gabungkan sumber registry baru)
- Test: `apps/api/src/modules/tools/external-tools.service.spec.ts`

**Interfaces:**
- Consumes: `requireToolTransaction(ctx)`; `SupplierPortalPort.receivePurchaseOrder`;
  `ApprovalGatePort` (disuntik sebagai `APPROVAL_GATE`).
- Produces: `ExternalToolsService.getRegistry(): readonly ToolRegistryEntry[]` dengan tiga
  entri, kelas `external`, fase `SOURCE` untuk PO dan `SETTLE` untuk pembayaran.
- Produces: `PoDispatchRepository.markSent(tx, { poIds, sentAt, acknowledgements })` dan
  `findSendableDrafts(tx, { periodId, targetIds })`.

- [ ] **Step 1: Test gagal** — lewat `runFromRegistry` dengan gate palsu:
  - tanpa `approvalId` → `ok: false`, `code: 'APPROVAL_REQUIRED'`;
  - dengan `approvalId` sah → `SupplierPortalPort.receivePurchaseOrder` dipanggil sekali
    per PO, dan setiap PO berubah `DRAFT → SENT` di dalam `tx` yang sama.
- [ ] **Step 2: Jalankan** → FAIL
- [ ] **Step 3: Implementasi.**
  - `idempotencyKey` dibentuk `po:<poId>:send_purchase_orders` — deterministik, sehingga
    pengiriman ulang setelah crash mengembalikan ack yang sama.
  - Status diubah **sebelum** memanggil portal, di dalam `tx`; kalau portal menolak,
    seluruh transaksi rollback termasuk konsumsi approval (sudah dijamin gerbang).
  - PO tanpa baris ditolak `TOOL_STATE_INVALID` sebelum menyentuh portal.
- [ ] **Step 4: Jalankan** → PASS
- [ ] **Step 5: Commit**

---

### Task 5: `schedule_payment` (G4)

**Files:**
- Modify: `apps/api/src/modules/tools/po-dispatch.repository.ts` (tambah penulisan Payment)
- Modify: `apps/api/src/modules/tools/external-tools.service.ts`
- Test: `apps/api/src/modules/tools/external-tools.service.spec.ts`

**Interfaces:**
- Consumes: `PaymentPort.createPayment`; `Payment` model.
- Produces: `markPaymentsScheduled(tx, { invoiceIds, scheduledFor, approvalId, results })`.

- [ ] **Step 1: Test gagal** — tiga kasus:
  - invoice `PAID` → `TOOL_STATE_INVALID`;
  - sukses → satu baris `Payment` per invoice, `status: 'SENT'` bila `PaymentPort`
    mengembalikan sukses, `approvalId` terisi;
  - `PaymentPort` gagal → `Payment.status = 'FAILED'` + `failureReason`, dan tool
    mengembalikan `ok: true` dengan hasil yang menyebut kegagalan (kegagalan pembayaran
    adalah jawaban, bukan exception).
- [ ] **Step 2: Jalankan** → FAIL
- [ ] **Step 3: Implementasi.** Snapshot `supplierBankAccountHash` + `last4` dari
  `Supplier` saat itu, sesuai `Payment` model.
- [ ] **Step 4: Jalankan** → PASS
- [ ] **Step 5: Commit**

---

### Task 6: Tolak `request_approval` saat verdict `BLOCKED`

**Files:**
- Modify: `apps/api/src/modules/approval/application/approval.service.ts` (`request`, sekitar baris 87)
- Test: `apps/api/src/modules/approval/approval-domain.spec.ts`

- [ ] **Step 1: Test gagal** — `request({ gate: 'G1' }, ctx)` dengan snapshot
  `verdict: 'BLOCKED'` → `ApprovalError('APPROVAL_BLOCKED')`.
- [ ] **Step 2: Jalankan** → FAIL
- [ ] **Step 3: Implementasi.** Satu cabang setelah pemeriksaan `COMPLIANCE_REQUIRED`:
  `BLOCKED` ditolak, `NEEDS_EXCEPTION` tetap boleh bila gate-nya `G2`.
- [ ] **Step 4: Jalankan** → PASS
- [ ] **Step 5: Commit**

---

### Task 7: Perbaiki klaim dokumen

**Files:**
- Modify: `docs/AI_AGENT.md` §3 (tabel tool)
- Modify: `README.md` (jumlah tool)
- Modify: `/home/jonathan/Documents/Kuliah/LOMBA/GDGOC-IPB/docs-local/AI_DECLARATION.md`

- [ ] **Step 1:** Daftar tool di tiga dokumen disamakan dengan `ToolNameSchema` setelah
  Task 1 — 14 tool, bukan 17.
- [ ] **Step 2:** `AI_DECLARATION.md` menyebut gate mana yang benar-benar berfungsi:
  G1, G2, G4. G3 dan G5 dicatat sebagai roadmap.
- [ ] **Step 3: Commit** — `docs: samakan jumlah tool dan gerbang dengan kode`

---

### Task 8: G3 dan G5 (setelah CP2)

Tidak masuk CP2 27 Des. PRD menyebut G3 dan G5 sebagai kandidat potong pertama
(`PRD.md` §11). Kerjakan hanya kalau G1/G2/G4 sudah hijau dan waktu tersisa.

- G3 `propose_return`: payload membaca `GoodsReceipt` berstatus `SHORT` dan selisih per
  baris. Seed sudah punya skenario 8 kg kurang (`scenarios.ts:190`).
- G5 `draft_period_report`: payload membaca ringkasan periode; aksinya menulis
  `Period.lockedAt`.

---

## Urutan eksekusi

Task 0 → 1 → 2 → 6 → 4 → 3 → 5 → 7. Task 0 lebih dulu supaya G4 punya data sejak test
Task 5 ditulis. Task 2 sebelum 6 karena keduanya menyentuh jalur approval; Task 6 sesudah
2 karena test-nya memakai G2 sebagai gerbang yang diizinkan.

Task 4 dan 5 saling lepas setelah Task 1 dan bisa dikerjakan berurutan tanpa saling
menunggu; keduanya berbagi `external-tools.service.ts`, jadi jangan paralel.

## Setelah selesai

`pnpm lint && pnpm typecheck && pnpm test && pnpm build` hijau. Lalu perbarui
`docs/FRONTEND.md` §5.2 dengan bentuk payload G2/G4 supaya pekerjaan kartu approval
bisa menyusul di sisi web.
