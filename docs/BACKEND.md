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
                           #   (T-38: domain/ murni, builder payload per gerbang,
                           #    ApprovalGateService = gerbang executor)
    agent/                 # orchestrator, prompts, run/step repo, SSE
                           #   (T-32/T-33: domain/ murni, LlmPort + adapter Gemini,
                           #    ScriptedLlm untuk test, bus event per run)
    tools/                 # 18 tool handler + registry + executor
                           #   (T-27: 7 tool baca, domain/ murni, repository baca saja)
                           #   (T-28: request_quotes + ToolRegistryService)
                           #   (T-29: check_compliance + loader-nya)
                           #   (T-31: allocate_suppliers + penulis draf PO-nya)
    quote/                 # RFQ, Quote, recordQuoteResponse (T-28)
    rules/                 # R1–R10 (domain murni) + RuleConfig berversi (ADR-008)
    allocation/            # solver pemasok (domain murni, T-31)
    report/                # draft_period_report, lock_period (G5), GET /reports/:periodId
    outbox/                # OutboxMessage, dispatcher, retry
    audit/                 # AuditEvent append-only berantai hash (T-34)
                           #   (domain/ murni: rumus hash, verifikasi rantai,
                           #    kunci advisory lock; repo tanpa update/delete)
    mock/                  # /mock/* pemasok, lokapasar, pembayaran (T-28)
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
7. **Setiap aksi yang mengubah data** menulis `AuditEvent` (actor, action, entity, before/after hash, waktu) **di dalam transaksi yang sama dengan write-nya** (T-34). Event yang commit sementara write-nya batal lebih buruk daripada tidak ada event: ia mengatakan sesuatu yang tidak terjadi. `AuditService.record(tx, …)` karena itu menerima transaksi pemanggil dan tidak pernah membuka transaksinya sendiri.
8. **Tidak ada `any`**, tidak ada `console.log` (pakai Logger). Error lempar `DomainError` dengan kode.
9. **Periode terkunci (G5)** → semua write ke periode itu 409 `PERIOD_LOCKED`. Terkunci = `Period.lockedAt` terisi. Write baru wajib memanggil `assertPeriodWritable` atau `assertOrdersWritable` (`common/period/period-lock.ts`) di dalam transaksinya, sebelum mengunci baris lain (§7b).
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
| 422 | Aturan bisnis gagal: `RULE_VIOLATION`, `APPROVAL_HASH_MISMATCH`, `BANK_ACCOUNT_CHANGED`, `PERIOD_NOT_CLOSABLE` |
| 429 | Batas laju / batas agen |
| 5xx | Bug / layanan luar; selalu ada `traceId` |

## 4. Endpoint utama (draf)

| Method | Path | Peran | Fungsi |
|---|---|---|---|
| POST | `/auth/demo-login` | publik | `{ role }` → JWT 12 jam (ADR-006); 30 per menit per IP, selebihnya `429` `RATE_LIMITED` |
| GET | `/me` | semua | profil + peran + nama dapur |
| GET | `/periods/active/dashboard` | semua | dashboard periode `ACTIVE` milik dapur di token |
| GET | `/periods/:id/dashboard` | semua | porsi, pagu, sisa dana, status run |
| GET | `/demo/agent-run-sample/stream` | publik | SSE: putar ulang fixture golden run; **hanya ada bila `DEMO_ENDPOINTS=true`** |
| POST | `/agent-runs` | PENGAWAS_KEUANGAN | `{ goal, serviceDates? }` → `{ runId, status }`; run jalan di latar belakang (T-32); `400` kalau meminta pembayaran tanpa nomor tagihan; run penutupan bisa dijawab 404, 409 `PERIOD_LOCKED`, atau 422 `PERIOD_NOT_CLOSABLE` (AI_AGENT.md §3); `429` `RATE_LIMITED` kalau batas run semua pengunjung atau satu alamat IP penuh (SECURITY.md §2) |
| GET | `/agent-runs/:id` | semua | run + langkah ringkas, tanpa `content` Gemini mentah (T-32) |
| GET | `/agent-runs/:id/stream` | semua | SSE: plan, step, approval, selesai; melanjutkan run `RESUMABLE` dan run yang prosesnya mati. Run yang sudah berakhir dijawab dengan event penutupnya, dan stream menutup diri sesudah 5 menit menunggu persetujuan. 404 kalau run tidak ada |
| GET | `/agent-runs/:id/steps` | semua | semua `AgentStep` satu run berurutan untuk replay, dengan argumen dan hasil, tanpa `content` Gemini (T-34) |
| GET | `/agent-runs/:id/audit` | semua | `AuditEvent` milik run itu berurutan `seq`, termasuk write domain yang dipicunya (T-34) |
| GET | `/audit/verify` | semua | hitung ulang rantai dapur aktif dari `seq = 1` → `{ valid, eventCount, lastSeq, lastHash, brokenAtSeq, reason }` (T-34) |
| GET | `/rules/active` | semua | parameter aturan versi aktif (baca saja, T-26) |
| GET | `/approvals?status=PENDING` | penyetuju | antrean |
| GET | `/approvals/:id` | penyetuju | payload + hash + konteks |
| POST | `/approvals/:id/decision` | penyetuju | `{ decision, payloadHash, reason? }` |
| GET | `/purchase-orders` · `/suppliers` | semua | baca |
| GET | `/invoices?status=` | semua | antrean tagihan dengan `matchResult`, terbaru dulu, maks. 100 (T-50) |
| GET | `/invoices/:id` | semua | satu tagihan dengan baris dan `matchResult`; tagihan dapur lain 404 (T-50) |
| POST | `/invoices` | PENGAWAS_KEUANGAN | catat tagihan yang diketik: `{ poNumber, number, issuedAt, lines: [{ ingredientCode, quantity, unit, unitPriceRupiah }], amountRupiah }` → 201 (T-50) |
| POST | `/goods-receipts` | PENGAWAS_KEUANGAN | catat penerimaan |
| POST | `/invoices/:id/match` | PENGAWAS_KEUANGAN | cocok 3 arah, logika yang sama dengan tool `match_invoice` → tagihan dengan hasilnya (T-50) |
| GET | `/reports/:periodId` | semua | `PeriodReportView`. Belum terkunci: draf yang dihitung saat itu. Terkunci: snapshot yang disetujui di G5, plus `lockedAt` dan `lockedBy`. Periode dapur lain 404 (T-51) |
| POST | `/outbox/:id/retry` | PENGAWAS_KEUANGAN | kirim ulang yang gagal |
| POST | `/demo/reset` | KEPALA_SPPG | data demo kembali ke seed (< 30 detik), satu kali per 30 detik (`429` `RATE_LIMITED`); **hanya ada bila `DEMO_ENDPOINTS=true`** → `{ host, durationMs, tables: [{ table, before, after }], mockEntriesCleared }` (KAN-45) |
| POST | `/demo/judge-test/unauthorized-po` | demo | uji juri: kirim PO tanpa/dengan hash salah → harus ditolak |
| GET | `/health` | publik | status + ping DB |
| * | `/mock/supplier-portal/*`, `/mock/marketplace/*`, `/mock/payments/*` | internal | layanan tiruan |

### Tagihan (T-50)

| Kode | Status | Kapan |
|---|---|---|
| `INVOICE_TOTAL_MISMATCH` | 422 | Jumlah baris tidak sama dengan `amountRupiah` |
| `INVOICE_DUPLICATE` | 409 | Nomor itu sudah dicatat untuk PO yang sama |
| `INVOICE_PO_NOT_RECEIVED` | 422 | PO belum dikirim atau belum punya penerimaan |
| `INVOICE_INGREDIENT_UNKNOWN` | 422 | Kode bahan tidak ada di katalog |
| `PERIOD_LOCKED` | 409 | Periode PO sudah dikunci, juga untuk tagihan yang sudah `MATCHED` atau `PAID` |
| `PURCHASE_ORDER_NOT_FOUND`, `INVOICE_NOT_FOUND` | 404 | Tidak ada, atau milik dapur lain |

Nomor tagihan disimpan huruf besar: huruf dan angka, dipisah satu `-`, `/`, atau `_`, maksimal 64 karakter. Tujuan run membaca nomor dengan pola yang sama (`packages/shared/src/invoice/number.ts`), jadi `INV-7/A` tidak pernah terbaca sebagai `INV-7`. Tidak ada endpoint yang mengubah atau menghapus tagihan. Skemanya di `packages/shared/src/invoice/`.

### Autentikasi dan peran (KAN-31, ADR-006)

**Guard JWT global, bukan per controller.** Mode gagal dari per-controller adalah satu route yang lupa dipasangi guard. Dengan guard global, route baru terlindungi sejak ia ada, dan membuka satu route adalah `@Public()` yang kelihatan di diff. Yang publik hanya: `/health`, `/auth/demo-login`, `/demo/*` (bila menyala), dan `/mock/*` (pihak luar tiruan, dan hanya ada bila `DEMO_MODE=true`).

**Dua guard, bukan satu.** `JwtAuthGuard` menjawab "siapa ini" dengan 401; `RolesGuard` menjawab "boleh tidak" dengan 403. Menggabungkannya adalah cara sebuah API menyuruh Mitra login ulang selamanya. Urutannya dikunci lewat urutan `APP_GUARD` di `app.module.ts`: dibalik, setiap route ber-`@Roles()` akan menjawab 403 kepada orang yang sekadar belum login.

**`sppgId` selalu dari token, tidak pernah dari body atau query.** Itu satu-satunya kontrol akses antar dapur yang ada: `GET /periods/:id/dashboard` menaruhnya di dalam `where` kueri, sehingga "bukan milikmu" dan "tidak ada" sama-sama 404 dan tidak ada yang mengkonfirmasi yang lain.

**Token tidak memuat nama atau email.** JWT bisa dibaca siapa pun yang memegangnya dan berakhir di penyimpanan browser; nama satu kueri saja dari satu-satunya route yang menampilkannya.

Contoh `POST /auth/demo-login` dengan `{ "role": "PENGAWAS_KEUANGAN" }`:

```json
{
  "accessToken": "<JWT HS256, tiga bagian dipisah titik>",
  "expiresAt": "2027-01-03T17:00:00.000Z",
  "user": {
    "id": "cmxvjtgo70001952v2f7m2bl6",
    "name": "Rina Kusumaningrum",
    "role": "PENGAWAS_KEUANGAN",
    "sppgId": "cmxvjtgo40000952v27yx2h12"
  }
}
```

Token aslinya sengaja tidak ditulis di sini, bahkan yang palsu: string berbentuk JWT di dalam repo memicu pemindai secret (gitleaks menandainya di PR ini) dan mengundang orang menyalinnya. Klaimnya adalah `sub`, `sppgId`, `role`, `iat`, `exp` — dan hanya itu.

`GET /me` dengan `Authorization: Bearer <accessToken>`:

```json
{
  "user": {
    "id": "cmxvjtgo70001952v2f7m2bl6",
    "name": "Rina Kusumaningrum",
    "role": "PENGAWAS_KEUANGAN",
    "sppgId": "cmxvjtgo40000952v27yx2h12"
  },
  "sppgName": "SPPG Melati"
}
```

### Dashboard periode (T-36, KAN-25)

Satu permintaan menjawab seluruh layar pertama. Tiga permintaan terpisah akan membuat paint pertama bergantung pada tiga round trip dan tiga state loading, **dan** ketiga angkanya dibaca pada tiga saat berbeda — itulah cara sebuah dashboard berakhir menampilkan sisa dana yang tidak cocok dengan total komitmennya sendiri.

| Angka | Dari mana |
|---|---|
| `budgetTotalRupiah` | Σ atas tanggal layanan ( porsi kelompok × pagu per porsi ). Dihitung dari `MenuPlan.portionGroups` + `RuleConfig`, **bukan** dibaca dari `Period.ingredientBudgetRupiah` — aritmetika yang sama dengan R5, jadi dashboard dan aturan tidak bisa berselisih |
| `committedRupiah` | PO berstatus `APPROVED`, `SENT`, `PARTIALLY_RECEIVED`, `RECEIVED`, `CLOSED_SHORT`, `INVOICED`, `MATCHED`, `PAID` |
| `draftedRupiah` | PO `DRAFT` saja, **ditampilkan terpisah dan tidak pernah dikurangkan** |
| `remainingRupiah` | `budgetTotal − committed`. **Boleh negatif dan dilaporkan apa adanya** |
| `nextServiceDate` | Tanggal layanan pertama setelah `asOf`, dibandingkan sebagai hari **WIB** |
| `lastRun.complianceVerdict` | Dibaca dari `AuditEvent` `COMPLIANCE_CHECKED` run itu, bukan dihitung ulang: yang harus tampil adalah vonis yang benar-benar mengatur run itu, bukan vonis aturan versi sekarang (ADR-008) |

Draf tidak dikurangkan karena draf adalah usulan agen yang belum dilewati manusia mana pun. Menguranginya akan melaporkan dapur lebih miskin daripada kenyataannya atas dasar sebuah saran, dan satu angka yang dipakai Pengawas Keuangan untuk bertindak jadi angka yang bergerak tanpa ada yang menyetujuinya. `PENDING_APPROVAL` dan `CANCELLED` tidak masuk keduanya — yang pertama menunggu manusia, yang kedua tidak pernah dibelanjakan.

`asOf` dikembalikan supaya panel bisa menulis "per 3 Jan 2027" alih-alih menyiratkan angkanya langsung. Itu juga cara `DEMO_AS_OF` jadi kelihatan: juri yang melihat menu Januari 2027 bisa melihat "hari ini" mana yang menghasilkannya.

**Satu jam demo, `DemoClock` (KAN-45).** Dengan `DEMO_AS_OF`, `now()` adalah pukul 10.00 WIB di tanggal itu ditambah waktu sejak proses mulai. Tanpa itu, jam asli.

| Ikut jam demo | Tetap jam asli |
|---|---|
| Dashboard (`asOf`) | Batas lima menit run, `startedAt`, durasi langkah |
| Layanan tiruan: harga, balasan RFQ, ACK PO, pembayaran | `createdAt` di database |
| `ToolContext.asOf`: hari RFQ dikirim, masa berlaku penawaran, harga acuan | Kedaluwarsa approval, token |
| | `AuditEvent.occurredAt` (`AuditService.now()` saat kerjanya terjadi, bukan saat run mulai) |

Yang di kiri adalah dunia pura-pura, dan harus sama setiap kali demo diputar. Yang di kanan mengukur atau membuktikan sesuatu yang sungguh terjadi: jejak audit bertanggal pura-pura tidak membuktikan apa pun. `ToolContext.asOf` wajib di kiri, karena harga dan jawaban pemasok ditentukan oleh **tanggal RFQ dikirim**; mengunci `MOCK_CLOCK_PORT` saja tidak mengubah angkanya.

Contoh `GET /periods/active/dashboard` dengan `DEMO_AS_OF=2027-01-03` pada data seed:

```json
{
  "periodId": "cmxvjtgo90002952vabcd1234",
  "sequence": 4,
  "status": "ACTIVE",
  "startDate": "2027-01-04",
  "endDate": "2027-01-15",
  "asOf": "2027-01-03T03:00:00.000Z",
  "nextServiceDate": {
    "serviceDate": "2027-01-04",
    "portionsTotal": 3000,
    "groups": [
      { "groupCode": "kelompokA", "portions": 1200, "budgetPerPortionRupiah": "8000" },
      { "groupCode": "kelompokB", "portions": 1800, "budgetPerPortionRupiah": "10000" }
    ],
    "budgetRupiah": "27600000"
  },
  "budget": {
    "budgetTotalRupiah": "276000000",
    "committedRupiah": "0",
    "draftedRupiah": "0",
    "remainingRupiah": "276000000"
  },
  "lastRun": null
}
```

### Fixture stream golden run (KAN-23)

`packages/shared/fixtures/agent-run-golden.events.json` memuat urutan event SSE persis seperti yang dikirim `GET /agent-runs/:id/stream` untuk run 4 Januari 2027. Ia ada supaya panel bisa dibangun tanpa kunci Gemini, tanpa Postgres, dan tanpa menunggu run sungguhan berjalan menitan.

Id run dan timestamp **dinormalisasi** (`normaliseGoldenEvents` di `packages/shared`): run id tetap `run-golden-2027-01-04`, timestamp mulai `2027-01-03T17:00:00.000Z` dan naik satu detik per event, `durationMs` jadi nol. Tanpa itu dua run identik menghasilkan dua berkas berbeda dan diff-nya jadi derau; dengan itu berkasnya berubah hanya ketika perilakunya berubah. Yang tidak disentuh adalah semua yang benar-benar dibaca panel: urutan event, tool mana yang jalan, berhasil atau tidak, dan kalimat ringkasannya.

Dua test menjaganya: satu di `packages/shared` yang gagal kalau berkasnya tidak lagi cocok dengan skema event, dan satu di golden run integrasi yang gagal kalau run sungguhan menghasilkan urutan yang berbeda — dengan berkas barunya dicetak ke log CI, jadi memperbaruinya adalah menyalin dan diff-nya yang harus dijelaskan.

`GET /demo/agent-run-sample/stream` memutar ulang berkas itu sebagai SSE dengan jeda 400 ms antar event, dan **hanya ada bila `DEMO_ENDPOINTS=true`**. Modulnya tidak di-import saat mati, jadi route-nya 404 polos, bukan guard yang menjawab 403 dan karena itu mengkonfirmasi route-nya ada.

### Modul agent (T-32, T-33)

`POST /agent-runs` menjawab begitu barisnya ada dan membiarkan loop jalan di latar belakang. Itu bukan optimasi: satu run makan menit, dan permintaan HTTP yang menunggunya akan putus di load balancer jauh sebelum agennya selesai — tanpa cara memberi tahu apa yang sudah terjadi. Yang mengikutinya adalah `GET /agent-runs/:id/stream`, dan `GET /agent-runs/:id` yang membacanya setelahnya.

Stream memutar ulang event yang sudah lewat sebelum mengikuti yang baru, karena urutan nyatanya memang begitu: panel membuka stream sesaat *setelah* `POST` dijawab, jadi tanpa pemutaran ulang `plan.created` akan selalu terlewat justru pada satu-satunya situasi yang terjadi di praktik. Skema event ada di `packages/shared/src/agent/events.ts`; daftarnya di AI_AGENT.md §2.

Dua hal yang tidak pernah keluar lewat API ini: `AgentStep.modelContent` (giliran Gemini mentah — ia ada untuk replay audit dan untuk melanjutkan percakapan, bukan untuk klien) dan kunci API, yang tidak pernah masuk log.

**Pemicu run adalah pengguna yang login** (KAN-31). `POST /agent-runs` hanya untuk `PENGAWAS_KEUANGAN`; dapur dan peminta diambil dari token, dan `AgentRunRepository.findActiveTarget()` menerima keduanya sebagai argumen alih-alih menebaknya. Dulu ia menebak — satu-satunya periode `ACTIVE` di data set, diminta oleh Pengawas Keuangan dapur itu — dan tebakan itu sengaja diisolasi di satu kueri supaya mendaratkan JWT mengubah satu metode saja. Itulah yang terjadi.

`AGENT_RUN_STARTED` karena itu memakai `actorType: 'USER'` dengan `actorId` dan `actorRole` pengguna tersebut. Event lain dalam run tetap `AGENT`: seorang manusia menekan tombol, sisanya adalah yang dikerjakan agen atas namanya, dan jejak yang mencatat keduanya sebagai agen tidak bisa menjawab pertanyaan pertama yang ditanyakan siapa pun kepadanya — siapa yang memulai ini.

Membaca run, langkah, jejak, dan stream terbuka untuk ketiga peran. Mitra tidak bisa memulai run, tetapi jejak audit yang tidak bisa dibaca oleh orang-orang yang ia catat bukan kontrol atas apa pun.

Kontrak final diturunkan ke OpenAPI (`@nestjs/swagger` atau `zod-openapi`) di `/api/docs` **[Usulan]**.

### Modul audit (T-34)

Jejak audit adalah rantai hash **per SPPG**. Tiap `AuditEvent` punya `seq` (naik satu-satu, tanpa celah, unik per dapur), `prevHash` (hash event sebelumnya; event pertama memakai 64 nol), dan

```
hash = sha256(prevHash + "\n" + canonicalJson({ seq, sppgId, occurredAt, actorType, actorId, actorRole, action, entityType, entityId, runId, stepId, beforeHash, afterHash, traceId, data }))
```

`canonicalJson` adalah satu-satunya bentuk kanonik di repo ini (`packages/shared/src/canonical-json.ts`, ADR-003) — yang sama dipakai hash persetujuan, jadi bidang yang ditulis di sini dan bidang yang disetujui di T-38 diserialisasi oleh satu implementasi, bukan dua yang kebetulan sepakat hari ini.

**Append-only ditegakkan dua kali.** `AuditRepository` tidak punya method update atau delete sama sekali — itu melindungi aplikasi. Trigger Postgres menolak `UPDATE` dan `DELETE` di `AuditEvent` dan `AgentStep` — itu melindungi basis data dari siapa pun yang punya prompt `psql`, yang justru ancaman yang ditulis SECURITY.md. `TRUNCATE` sengaja tidak diblokir: ia tidak memicu trigger baris, butuh kepemilikan tabel (peran aplikasi bukan pemilik tabel di produksi), dan dipakai test integrasi untuk mereset basis data sekali pakai.

**Aman dari balapan.** `AuditService.record` mengambil `pg_advisory_xact_lock` berdasarkan `sppgId` *sebelum* membaca ujung rantai. Tanpa itu dua penulis paralel sama-sama membaca `seq = N` dan sama-sama menulis `N + 1`; yang kalah kena pelanggaran unik — dan **write datanya ikut batal**, jadi alokasi yang sah gagal hanya karena run lain kebetulan sedang mengaudit. Kuncinya transaksional: dilepas oleh commit atau rollback, tidak pernah perlu dibuka manual.

**Action yang ditulis** (daftar tertutup di `packages/shared/src/audit/action.ts`):

| Action | Ditulis di | Isi `data` |
|---|---|---|
| `AGENT_RUN_STARTED` | `createRun`, satu transaksi dengan baris `AgentRun` | panjang goal, promptVersion, model, ruleConfigVersion, mode, periodId |
| `AGENT_PLAN_CREATED` | `savePlan` | jumlah langkah, promptVersion; `afterHash` = hash rencana |
| `AGENT_TOOL_CALLED` | `recordStep`, satu transaksi dengan baris `AgentStep` | nama tool, planStepId, status (`OK` atau kode error), durasi, nomor panggilan |
| `UNTRUSTED_TEXT_FLAGGED` | `recordStep`, satu transaksi dengan langkah yang membaca teksnya (T-55). `actorType` `SYSTEM` | `runId`, `source`, `kind`, `patterns`, `snippet` paling panjang 80 karakter yang sudah dibersihkan, angka panjang disamarkan |
| `AGENT_RUN_COMPLETED` / `_FAILED` / `_STOPPED` | `finishRun` | status, phase, toolCallCount, alasan berhenti, kode dan pesan error |
| `RFQ_DISPATCHED` | `claimRfq`, satu transaksi dengan klaim hari | pemasok, kode pemasok, tanggal kirim, jumlah Quote, jumlah komoditas |
| `PO_DRAFTS_CREATED` | `replaceDraftPurchaseOrders`, satu transaksi dengan draf | status alokasi, jumlah draf, total sebagai string, satu `afterHash` per draf |
| `PO_QUEUED` | `queueOrders`, satu transaksi dengan `CONSUMED` (T-39) | jumlah PO, total sebagai string, id dan nomor tiap PO; satu event per G1 |
| `PO_SENT` | `recordSent`, satu transaksi dengan status PO dan outbox | nomor PO, nomor konfirmasi pemasok, jumlah percobaan. Catatan pemasok tidak ikut |
| `PO_SEND_FAILED` | `recordFailure`, hanya saat batas percobaan habis | jumlah percobaan. Teks error-nya ada di `OutboxMessage.lastError` |
| `PAYMENT_QUEUED` | `schedule_payment`, satu transaksi dengan `CONSUMED` (T-43) | jumlah tagihan, total sebagai string, id dan nomor tagihan |
| `PAYMENT_SENT` | Dispatcher, setelah simulator menerima | nomor tagihan, jumlah uang, referensi simulator, jumlah percobaan, id approval dan outbox |
| `PAYMENT_FAILED` | Dispatcher, setelah simulator menolak atau hasilnya tidak bisa dipastikan | nomor tagihan, `reasonCode`, jumlah percobaan, id approval dan outbox |
| `PAYMENT_BLOCKED` | Saat rekening berubah atau tidak bisa diverifikasi (di permintaan, keputusan, atau dispatcher), atau tagihannya berubah sesudah masuk antrean | `stage`, `reasonCode`, nomor tagihan. Data rekening tidak ikut |
| `SUPPLIER_CLAIM_QUEUED` | `propose_return`, satu transaksi dengan `CONSUMED` (T-49) | nomor PO, id penerimaan, `kind`, total sebagai string, id approval |
| `SUPPLIER_CLAIM_SENT` | Dispatcher, setelah portal pemasok menerima | nomor PO, nomor klaim dari portal, `kind`, total, jumlah percobaan, id approval dan outbox |
| `SUPPLIER_CLAIM_FAILED` | Dispatcher, saat batas percobaan habis | nomor PO, `reasonCode`, `kind`, total, jumlah percobaan, id approval dan outbox |
| `INVOICE_RECORDED` | `POST /invoices`, satu transaksi dengan barisnya (T-50) | id dan nomor tagihan, nomor PO, total sebagai string |
| `INVOICE_MATCHED` / `INVOICE_DISPUTED` | `match_invoice` (`AGENT`) atau `POST /invoices/:id/match` (`USER`), satu transaksi dengan statusnya. `WAITING` tidak dicatat karena tidak memutuskan apa pun | id dan nomor tagihan, `verdict`, `payableRupiah` |
| `PERIOD_REPORT_DRAFTED` | `draft_period_report` (T-51); `afterHash` = `reportHash` | periodId, `reportHash`, angka utama sebagai string, jumlah pengecualian dan pekerjaan terbuka |
| `PERIOD_LOCKED` | `lock_period`, satu transaksi dengan `Period` dan `CONSUMED` (T-51) | periodId, approvalId, lockedById, `carryOutRupiah`, `reportHash` |
| `COMPLIANCE_CHECKED` | setelah aturan dijalankan (tidak ada write untuk digabung, jadi transaksinya sendiri) | phase, verdict, jumlah hasil, kode aturan yang gagal, versi RuleConfig, temuan, dan `priceComparisons` untuk R1 yang bisa minta G2 |

`actorType`: `AGENT` untuk orkestrator dan tool, `USER` untuk aksi manusia (dipakai T-38), `SYSTEM` untuk sisanya.

**Satu event per pemasok, bukan per `request_quotes`.** Klaim hari *adalah* write-nya, dan klaim itu per pemasok. Ronde yang menjangkau empat belas pemasok lalu kena batas laju pada yang kelima belas harus mengatakan persis itu, dan event agregat harus ditulis di luar transaksi yang memutuskannya.

**Urutan event tool.** Write yang dibuat sebuah tool tercatat *sebelum* `AGENT_TOOL_CALLED` langkah yang membuatnya, karena baris `AgentStep` baru ditulis setelah tool menjawab. Itu urutan kejadian yang sebenarnya, dan jejak audit mencatat apa yang terjadi, bukan apa yang rapi dibaca.

**Seed tidak menulis `AuditEvent`.** Seed bukan aksi pengguna; ia membangun keadaan awal, bukan mengubahnya (DATA.md §1).

`stepId` hanya terisi pada `AGENT_TOOL_CALLED` dan `UNTRUSTED_TEXT_FLAGGED`. Event domain yang dibuat sebuah tool tidak bisa menyebut baris langkahnya, karena baris itu belum ada saat tool berjalan; keterkaitannya lewat `runId` dan lewat urutan `seq`.

## 5. Tool executor (inti keamanan)

Urutan wajib setiap tool call:

1. Tool ada di registry **dan** diizinkan di fase run saat ini → kalau tidak: `TOOL_NOT_ALLOWED`. Registry ada di `modules/tools/read-tool-registry.ts`; tool yang tidak ada di registry sama sekali → `TOOL_NOT_FOUND` (T-27).
2. Argumen lolos Zod → kalau tidak: kembalikan error terstruktur ke LLM (bukan crash). Untuk tool baca ini sudah berjalan: `defineReadTool()` memvalidasi sebelum handler dipanggil, jadi tidak ada pemanggil yang bisa melewatinya.
3. Tool kelas **eksternal** (`send_purchase_orders`, `propose_return`, `schedule_payment`) lewat `ApprovalGateService` (T-38). Urutan pemeriksaannya, dan urutannya penting:
   - `approvalId` ada dan menyebut approval milik dapur ini → kalau tidak: **403 `APPROVAL_REQUIRED`**. Approval yang tidak ada dan approval dapur lain memberi jawaban yang sama, supaya pemanggil tidak bisa menyimpulkan id mana yang ada.
   - Gerbang cocok dengan tool (G1→send PO, G3→return, G4→payment) → kalau tidak: **403 `APPROVAL_REQUIRED`**. Diperiksa sebelum status, supaya G1 yang sudah disetujui dan dipakai untuk membayar tidak sempat terlihat sah.
   - Belum lewat 12 jam → **410 `APPROVAL_EXPIRED`**; belum dipakai → **409 `APPROVAL_CONSUMED`**; sudah `APPROVED` → kalau belum: **403 `APPROVAL_REQUIRED`**.
   - `sha256(canonicalJson(payload yang dibangun ulang dari basis data sekarang)) === approval.payloadHash` → kalau tidak: **422 `APPROVAL_HASH_MISMATCH`**. Ini yang menangkap satu harga yang diubah sesudah disetujui. Tidak ada perbandingan per field: hash itulah perbandingannya, dan itulah yang membuat tidak ada field yang bisa lupa diperiksa.
   - Setiap penolakan kembali ke LLM sebagai observation terstruktur (bukan crash) **dan** menulis `AuditEvent` `APPROVAL_GATE_REJECTED` dengan kodenya. Agen yang mencoba bertindak tanpa izin harus meninggalkan jejak.
4. Jalankan handler dalam transaksi; aksi luar hanya ditulis ke outbox, tidak dipanggil dari sini (§7). Setelah transaksinya commit, `runFromRegistry()` memanggil `afterCommit` milik tool untuk memicu pengiriman.
5. Tandai approval `CONSUMED` **di transaksi yang sama**, lewat `UPDATE … WHERE status = 'APPROVED' AND consumedAt IS NULL` yang jumlah barisnya adalah jawabannya. Dua eksekusi paralel dengan `approvalId` sama: satu mengubah baris, satu tidak, dan yang tidak berhenti sebelum handler-nya jalan. Lalu tulis `AgentStep` + `AuditEvent`. Handler menerima transaksi itu lewat `ToolContext.tx`, dinarasikan oleh `requireToolTransaction()`.
6. Kembalikan hasil ringkas (bukan dump DB) ke orkestrator.

`request_quotes` (eksternal tidak mengikat) tanpa gerbang, tapi dibatasi 1 RFQ per pemasok per hari — lihat §10.

### Modul compliance dan pemetaan outcome ke HTTP (T-29)

| Lapis | Berkas | Isi |
|---|---|---|
| Domain murni | `rules/domain/compliance/r1-…`…`r10-…` | satu berkas per aturan, `(input, params) => RuleResult[]`, tanpa I/O |
| Domain murni | `rules/domain/compliance/evaluate.ts` | `evaluateCompliance` — jalankan aturan fase ini, tandai pengecualian, urutkan stabil |
| Domain murni | `rules/domain/compliance/verdict.ts` | `summarizeCompliance` — verdict, hitungan, temuan non-PASS |
| Domain murni | `rules/domain/compliance/matching.ts` | pencocokan label R4/R9 per kata utuh, bukan substring |
| Domain murni | `rules/domain/compliance/types.ts` | bentuk input; `ComplianceInput` adalah union berdiskriminan fase |
| Loader | `tools/compliance.service.ts` | baca DB, selesaikan HET/HAP, tanya portal, panggil domain |
| Loader | `tools/compliance.repository.ts` | kueri Prisma, baca saja |
| Kontrak | `packages/shared/src/rules/` | `RuleResult`, `ComplianceSummary`, `ruleSubjectKey` |

Tidak ada `number` untuk uang, jumlah, atau persen di mana pun di jalur ini: rupiah `bigint`, jumlah per-seribu, persen basis poin. Perbandingan batas memakai perkalian silang, bukan pembagian yang membulatkan, supaya pangsa tepat 20,00% lolos dan 20,01% tidak.

### Modul allocation (T-31)

| Lapis | Berkas | Isi |
|---|---|---|
| Domain murni | `allocation/domain/screening.ts` | buang penawaran yang pasti ditolak: R4 (nama barang) dan R9 (kanal) |
| Domain murni | `allocation/domain/candidates.ts` | urutan kandidat per bahan: ≤ acuan, lokal, termurah, kode pemasok |
| Domain murni | `allocation/domain/fill.ts` | isi kebutuhan per bahan dalam tiga tahap, hormati kapasitas dan pangsa |
| Domain murni | `allocation/domain/repair.ts` | perbaikan: jumlah pemasok, pangsa lokal, pangsa maksimum — hanya memindahkan |
| Domain murni | `allocation/domain/allocate.ts` | `allocate(input, params)` — satu fungsi, tanpa I/O, tanpa jam |
| Loader | `tools/allocation.service.ts` | baca kebutuhan dan penawaran, selesaikan HET/HAP, panggil domain, tulis draf |
| Penulis | `tools/allocation.repository.ts` | ganti draf PO periode dalam satu transaksi + `AuditEvent` |
| Kontrak | `packages/shared/src/tools/allocate-suppliers.ts` | argumen dan bentuk ringkasan hasil |

Alurnya, dan urutan ini yang juga dipakai test integrasinya:

```
compute_requirements   kebutuhan per bahan (kotor − stok), dari MenuPlan
        ↓
request_quotes         RFQ ke pemasok, 1 per pemasok per hari
        ↓
collect_quotes         penawaran RECEIVED yang masih berlaku
        ↓
allocate_suppliers     solver → PurchaseOrder DRAFT per pemasok
        ↓
check_compliance       R1–R10 atas draf itu, fase SOURCE
```

Loader alokasi memakai fungsi baca yang sama persis dengan dua tool pertama (`computeRequirements`, `findQuotes`, `isActionableQuote`), bukan kueri kedua: dua bacaan atas "apa yang perlu dibeli" berarti dua jawaban yang harus dipilih agen, dan draf yang dinilai `check_compliance` harus berasal dari angka yang sama.

Batas pangsa (R2) melingkar — pangsa dihitung dari total yang belum ada sebelum alokasinya ada — jadi batas rupiahnya dihitung dari alokasi percobaan tanpa batas, lalu ditegakkan dengan perbandingan pangsa yang sebenarnya lewat perbaikan yang hanya memindahkan volume. Batas yang tidak bisa dipenuhi menjadi `INFEASIBLE` beserta alasannya, bukan pesanan yang dipangkas diam-diam.

**Pemetaan outcome ke HTTP**, untuk endpoint yang nanti menolak aksi karena aturan:

| Verdict | Status | Kode | Catatan |
|---|---|---|---|
| `PASS`, `PASS_WITH_WARNINGS` | 200 | – | peringatan ikut di body, tidak menghalangi |
| `NEEDS_EXCEPTION` | **422** | `RULE_VIOLATION` | body memuat `findings`, semuanya `exceptionAllowed: true`; jalan keluarnya G2 |
| `BLOCKED` | **422** | `RULE_VIOLATION` | body memuat `findings`; tidak ada jalan keluar lewat approval |
| `NOTHING_TO_CHECK` | 200 | – | bukan 404: tidak ada subjek bukan sumber daya yang hilang |

422 untuk keduanya, bukan 409: permintaannya sah dan dimengerti, isinya yang melanggar aturan. Yang membedakan keduanya di body adalah `verdict` dan `exceptionAllowed` tiap temuan, bukan status — klien yang membedakan dua pelanggaran lewat status akan salah membacanya begitu satu aturan berubah sifat.

Registry tunggal yang dibaca orkestrator dan executor adalah `ToolRegistryService` (`modules/tools/tool-registry.service.ts`). Ia menggabungkan dua registry: `ReadToolsService` (tujuh tool baca, tidak ada handler yang menulis) dan `SourcingToolsService` (`request_quotes`, yang menulis Quote dan mengirim RFQ). Pemisahan itu bukan kenyamanan: janji `ReadToolsService` adalah bahwa tidak ada handler di dalamnya yang menulis apa pun, dan menitipkan handler yang menulis ke sana akan membatalkan janji itu diam-diam. `defineTool()` menerima satu objek opsi (`tool`, `toolClass`, `phases`, `handler`) dan `runFromRegistry()` yang mencari tool berdasarkan nama ada di `tool-registry.ts`. Kelas tool: `read`, `external_nonbinding`, `internal`, dan `external`. Hanya `external` yang lewat gerbang persetujuan, dan `runFromRegistry()` gagal tertutup — registry tanpa `APPROVAL_GATE` terpasang menolak tool `external` dengan `APPROVAL_REQUIRED`, bukan menjalankannya, karena bacaan aman dari gerbang yang hilang adalah "tidak ada approval yang bisa diperiksa", bukan "tidak perlu approval". `request_approval` (T-38) membawa entry registry-nya sendiri di `ApprovalToolsService`, kelas `internal`, dideklarasikan di semua fase; ia sendiri tidak bergerbang, karena tool yang membuka gerbang jelas tidak bisa menuntut satu. `check_compliance` (T-29) membawa entry registry-nya sendiri di `ComplianceService` dan bukan di `ReadToolsService`: handler-nya butuh loader compliance, dan kolaborator keempat di konstruktor `ReadToolsService` hanya akan menjadi konstruktor yang tidak terbaca. Kelasnya tetap `read`.

## 6. Approval

- `canonicalJson`: urutkan kunci rekursif, buang `undefined`, uang sebagai string, tanggal ISO UTC.
- `expiresAt = createdAt + 12 jam`.
- Maker-checker: `createdBy` (run milik Rina) ≠ penyetuju. G4: 2 penyetuju berbeda (KEPALA_SPPG + MITRA).
- G4: bandingkan `supplier.bankAccountHash` dengan hash pada pembayaran `SENT` terakhir dan hash yang ditandatangani; beda → **422 `BANK_ACCOUNT_CHANGED`**, `PAYMENT_BLOCKED` di jejak, butuh verifikasi di luar sistem. Pemasok yang belum pernah dibayar tetapi rekeningnya pernah berubah juga ditahan.
- Rekening G4 diperiksa empat kali: saat diminta, di setiap `APPROVE`, saat `schedule_payment` memakai approval, dan di dispatcher tepat sebelum simulator dipanggil. Cuplikan rekening di `Payment` tidak pernah diperbarui otomatis.
- G3 (T-49): satu persetujuan untuk satu penerimaan. `targetIds` berisi satu nomor PO atau id `GoodsReceipt`; barisnya dihitung dari database. Yang diklaim hanya selisih **di atas** `invoiceTolerance` (parameter R7) dari versi aturan run itu, dikali harga di baris PO. Tidak ada yang bisa diklaim, bukan milik dapur ini, atau sudah punya klaim aktif → `APPROVAL_TARGET_EMPTY`, tanpa approval.
- G3 dibangun ulang dengan baris penerimaan dan PO terkunci. Jumlah diterima atau harga PO yang berubah sesudah disetujui → **422 `APPROVAL_HASH_MISMATCH`**, tanpa klaim. `GET /approvals/:id` menambahkan `claim` (status sebenarnya, `null` sebelum diantrekan).
- Muatan G4 yang ditandatangani memuat hash rekening. `GET /approvals/:id` membuang hash itu dan menggantinya dengan `accountMatches`, lalu menambahkan `payment` (status sebenarnya, `null` sebelum dijadwalkan).
- Dua keputusan bersamaan mengunci baris Approval, jadi keduanya tercatat dan yang terakhir melihat yang pertama.
- Keputusan dari client wajib menyertakan `payloadHash` yang dilihat user; beda → 422.
- `requiredRoles` ada **di barisnya**, bukan di dekorator route: siapa yang boleh memutuskan adalah sifat approval, dan G4 diputuskan dua peran berbeda lewat endpoint yang sama. `POST /approvals/:id/decision` karena itu tidak punya `@Roles()`; `assertCanDecide` yang memeriksa, dan ia menjawab dengan kode yang spesifik (`APPROVAL_ROLE_FORBIDDEN`, `SELF_APPROVAL_FORBIDDEN`).
- `REJECT` tanpa `reason` ≥ 5 karakter → **400**. Penolakan tanpa alasan adalah jalan buntu bagi agen (US-2 menyuruhnya menyusun ulang rencana dari alasan itu) dan bagi orang berikutnya yang membaca jejak.

### Kedaluwarsa diperiksa malas, tanpa cron (T-38)

Setiap jalur yang **membaca, memutuskan, atau memakai** approval memeriksa tenggatnya lebih dulu, dan pembacaan pertama yang melewatinya itulah yang menulis `EXPIRED`, mengedaluwarsakan run yang menunggu, serta mencatat `APPROVAL_EXPIRED`. Tidak ada penyapu berkala: itu akan menjadi tempat kedua aturan yang sama tinggal, dan di CPU berbasis-permintaan Cloud Run ia tidak akan jalan dengan andal (ADR-004).

Satu perbedaan yang disengaja: **antrean** menjatuhkan entri yang jatuh tempo, sedangkan **pembacaan satu approval** menjawab 410. Antrean adalah daftar pekerjaan, dan entri yang langsung menjawab 410 begitu dibuka bukan pekerjaan.

### Jeda dan lanjut run

`request_approval` yang berhasil menulis baris Approval, memindahkan `AgentRun` ke `WAITING_APPROVAL`, dan mencatat `APPROVAL_REQUESTED` dalam **satu transaksi**, jadi tidak ada celah ketika gerbang sudah ada dan agen masih berbicara. Keputusan memindahkan run ke `RESUMABLE` dan mengirim `approval.decided`. Lanjutannya dipicu saat `GET /agent-runs/:id/stream` dibuka, bukan di dalam POST keputusan: penyetuju tidak boleh menunggu semenit giliran model, dan panel sudah menonton stream saat itu, jadi eventnya mendarat di tempat yang dilihat orang.

Percakapan diputar ulang dari `AgentStep`, bukan disimpan di memori — approval bisa makan berjam-jam dan prosesnya tidak akan sama. Giliran model diputar ulang **apa adanya** dari `modelContent`: thought signature Gemini ada di dalam objek itu, dan giliran yang disusun ulang dari teksnya ditolak 400 tepat di jalur ini (AI_AGENT.md §6).

## 6b. Layanan tiruan (T-28)

Lokapasar, portal pemasok, dan pembayaran dituangkan sebagai **port** di `modules/mock/domain/ports.ts`, dengan implementasi tiruan di modul yang sama dan controller HTTP tipis di atasnya.

| Port | Method | Isi |
|---|---|---|
| `MarketplacePort` | `searchListings({ ingredientCode, date })` | listing per pemasok: sku, nama, satuan, harga satuan (string rupiah), stok tersedia (string 3 desimal), `channel`, kode dan nama pemasok, `isLocal`. Termurah dulu |
| `SupplierPortalPort` | `getOfferings(supplierId)` | bahan yang dijual pemasok itu, plus harga indikatif |
| | `receiveRfq({ rfqId, supplierId, serviceDate, items })` | `OFFERED` / `REJECTED` / `NO_RESPONSE`, `supplierNote` opsional, baris penawaran dengan `validUntil` |
| | `receivePurchaseOrder({ idempotencyKey, poId, supplierId, lines })` | ACK dengan nomor konfirmasi. Key sama → objek yang **persis sama**, termasuk `acknowledgedAt` |
| | `receiveClaim({ idempotencyKey, claimId, supplierId, poNumber, invoiceNumber, kind, lines, totalClaimRupiah })` | ACK dengan nomor klaim (T-49). Key sama → objek yang **persis sama**. Artinya portal menerima, bukan pemasok setuju |
| `PaymentPort` | `createPayment({ idempotencyKey, invoiceId, supplierId, amountRupiah })` | `SUCCESS` atau `FAILED` + `failureReason`. Idempoten per key |

**Tool dan executor memanggil port ini in-process**, tidak lewat HTTP ke dirinya sendiri: satu lompatan jaringan, satu mode gagal, dan satu putaran serialisasi tanpa imbalan apa pun.

**Route hanya ada bila `DEMO_MODE=true`.** `AppModule` tidak meng-import `MockHttpModule` kalau flag mati, jadi route-nya 404 polos — bukan guard yang menjawab 403 dan justru memastikan route itu ada. Port-nya tetap terdaftar di kedua keadaan, karena tool memanggilnya in-process.

```
GET  /api/v1/mock/marketplace/listings?ingredientCode=BERAS-PREMIUM&date=2026-12-19
GET  /api/v1/mock/supplier-portal/suppliers/:supplierId/offerings
POST /api/v1/mock/supplier-portal/rfq
POST /api/v1/mock/supplier-portal/purchase-orders
POST /api/v1/mock/supplier-portal/claims
POST /api/v1/mock/payments
```

**Deterministik, bukan acak.** Semua angka dan keputusan diturunkan dari hash FNV-1a atas `(kode pemasok, kode bahan, tanggal layanan)` dengan seed konstan di `mock/domain/deterministic.ts`. Seed sengaja konstanta, bukan env: determinisme yang bergantung konfigurasi bukan determinisme. Harga berpusat di HET/HAP dari `ReferencePrice` ±15%; bahan tanpa harga acuan tetap diberi harga dari pita bersemai, karena katalog lebih besar daripada tabel harga dan `get_reference_price` yang melaporkan ketiadaan batas itu.

**Dua aturan ditegakkan di mock, bukan di hilir.** Bahan `isProhibited` (R4) tidak pernah terdaftar dan hasilnya menyebut `unavailableReason: 'PROHIBITED'`, supaya larangan tidak terbaca sebagai rak kosong. Bahan `isPortalMandatory` (R9) ditandai `channel: 'PORTAL_WAJIB'`.

**Skenario demo** ada di `mock/fixtures/scenarios.ts`, dikunci ke `Supplier.code` (lihat DATA.md §4). Pemasok skenario membawa seluruh katalog, supaya demo bisa diarahkan ke bahan mana pun.

**State tiruan** (ACK PO, ACK klaim, hasil pembayaran, balasan RFQ) ada di memori proses, di satu `MockStateStore` yang dikosongkan `POST /demo/reset` (KAN-45). Asumsinya satu instance Cloud Run saat demo; instance kedua akan punya salinan store sendiri dan bisa mengakui PO yang sama dua kali.

**Env:** `MOCK_PAYMENT_FAILURE_RATE` (0–1, default 0) adalah peluang gagal acak berbasis seed. Dibandingkan dalam basis poin, jadi rate 0 benar-benar tidak pernah gagal. Kegagalan skenario mengabaikan angka ini.

**Tidak ada nomor rekening** masuk atau keluar dari `PaymentPort`. Perubahan rekening diputuskan di G4 terhadap `Supplier.bankAccountHash` (§6); salinan kedua hanya akan jadi tempat kedua nomor itu bisa bocor.

## 6c. Batas RFQ harian (T-28)

Batas "1 RFQ per pemasok per hari" **adalah** indeks unik `RfqDispatch(supplierId, dispatchDate)`, bukan pengecekan di service.

Batas itu tidak bisa dititipkan ke `Quote`: satu RFQ mencakup beberapa bahan sehingga menulis beberapa baris Quote, dan kunci unik `Quote` sendiri per periode, bukan per hari. Menghitung dulu lalu menulis adalah baca-lalu-tulis yang bisa dilewati dua run bersamaan. Jadi klaimnya adalah insert-nya: yang kalah balapan mendapat pelanggaran unik, dan tool melaporkannya `RATE_LIMITED`, bukan error.

**Satu RFQ boleh ditulis dalam beberapa panggilan (KAN-28).** `request_quotes` menerima 20 bahan per panggilan, sementara satu periode bisa kurang lebih dari itu. `continueRfq()` menambah bahan ke RFQ hari itu kalau run-nya sama dan bahannya belum ditanyakan hari itu; barisnya dikunci dulu (`FOR UPDATE`), dan jejaknya mencatat `continuation: true`. Run lain, atau bahan yang sama dua kali, tetap `RATE_LIMITED`.

`dispatchDate` adalah hari kalender **Asia/Jakarta**, disimpan sebagai `DATE`. Hari UTC akan membuat pemasok yang sama bisa dikirimi dua RFQ antara tengah malam dan pukul 07.00 WIB.

`QuoteService.recordQuoteResponse()` sengaja method publik terpisah meskipun mock menjawab sinkron: portal sungguhan akan memanggil balik, dan callback itu akan mendarat tepat di method ini.

## 7. Outbox

Model `OutboxMessage { id, type, payload Json, idempotencyKey @unique, status PENDING|SENT|FAILED, attempts, lastError, createdAt, sentAt }`.
Jalur dispatcher masih **terbuka** (ADR-004). Kode handler dan tabel sama untuk kedua jalur; hanya pemicu dispatch yang beda.

**Alur `send_purchase_orders` (T-39, `modules/outbox/`):**

1. Di transaksi gerbang: PO di payload G1 pindah `DRAFT → APPROVED`, dan satu `OutboxMessage` ditulis per PO. Isinya dari payload yang ditandatangani, bukan dari draf periode. Key-nya `${approvalId}:send_purchase_orders:${poId}`, karena satu G1 mencakup banyak PO.
2. `targetIds` yang himpunannya berbeda atau PO yang bukan draf lagi dijawab `TOOL_STATE_INVALID`; periode yang dikunci dijawab `PERIOD_LOCKED`. Transaksinya batal, jadi approval masih bisa dipakai.
3. Sesudah commit, `OutboxWorker` menjalankan satu putaran di proses yang sama. Putaran yang sama jalan saat aplikasi mulai dan tiap 30 detik, jadi pesan dari proses yang mati tetap terkirim.
4. `OutboxDispatcher` mengunci satu pesan dengan `FOR UPDATE SKIP LOCKED`, memanggil portal (tenggat 10 detik; batas transaksinya tenggat itu + 10 detik), lalu menulis PO `SENT` + `sentAt`, outbox `SENT`, dan `PO_SENT` dalam transaksi itu juga.
5. Portal gagal: `attempts` naik dan `lastError` diisi. Percobaan berikutnya di putaran berikutnya; percobaan kelima yang gagal membuat pesan `FAILED`, sedangkan PO-nya tetap `APPROVED`. PO lain tidak ikut tertahan.

Kalau proses mati sesudah ACK tapi sebelum commit, pesan dikirim lagi dengan key yang sama dan pemasok mengenalinya. Pesan yang sudah `SENT` tidak pernah dikirim lagi.

PO dihubungkan ke persetujuannya lewat `OutboxMessage.approvalId`. `PurchaseOrder.approvalId` unik, jadi tidak bisa menampung banyak PO dari satu G1. Draf baru untuk pemasok yang PO-nya sudah disetujui di periode itu diberi nomor berakhiran `-2`, `-3`, dan seterusnya.

**Alur `propose_return` (T-49):**

1. Di transaksi gerbang: satu `SupplierClaim` `QUEUED` dan satu `OutboxMessage` `SUPPLIER_CLAIM` ditulis dari payload G3 yang ditandatangani. Key-nya `${approvalId}:propose_return:${goodsReceiptId}`. `goodsReceiptId` yang berbeda dari yang disetujui → `TOOL_STATE_INVALID`, approval masih bisa dipakai.
2. Sesudah commit, worker yang sama memanggil `receiveClaim`. Klaim menjadi `SENT` hanya setelah portal menjawab. Catatan penerima barang tidak ikut dikirim.
3. Portal gagal: dicoba lagi dengan key yang sama. Percobaan kelima yang gagal membuat klaim `FAILED` dengan alasan "hasilnya belum pasti", karena jawaban yang hilang tidak membuktikan portal belum menerima. Klaim baru lewat G3 baru sesudah itu diizinkan.
4. Klaim yang sudah `SENT` tidak dikirim ulang. Satu penerimaan paling banyak punya satu klaim aktif, dijaga indeks unik parsial (DATA.md §2).

Klaim tidak mengubah status `Invoice`. `match_invoice` membaca klaim yang berlaku lewat `ClaimRepository.findActiveClaimForReceipt`.

**Alur `match_invoice` (T-50):** internal, tanpa gerbang, satu transaksi.

1. PO lalu tagihannya dikunci (`FOR UPDATE`, urutan yang sama dengan antrean klaim). Tagihan `MATCHED` atau `PAID` mengembalikan hasil yang tersimpan.
2. Tiap barang di tagihan dibandingkan dengan PO dan jumlah semua penerimaan. Total dinilai oleh `evaluateR7`, jadi angkanya selalu sama dengan R7. Kalau PO punya dua harga untuk satu barang, yang lebih rendah dipakai, juga saat R7 menghitung nilai barang diterima.
3. Semua baris `OK` dan R7 bukan `HOLD` → `MATCHED`. Harga di atas PO atau barang yang tidak dipesan → `DISPUTED`. Kalau hanya jumlahnya yang salah, klaim G3 menentukan: `CREDIT_NOTE` `SENT` yang menutup selisih → `MATCHED` dengan sisa tagihan (barang di klaim harus barang yang kelebihan ditagih, dan satu klaim hanya untuk satu tagihan), `QUEUED` → `WAITING`, selain itu `DISPUTED`.
4. Hasil, status, dan `AuditEvent` ditulis bersama. Hasil yang tidak berubah tidak ditulis ulang.

G4 dan `schedule_payment` membayar `matchResult.payableRupiah`; tagihan tanpa `matchResult` dibayar penuh. G4 mencari tagihan di semua periode dapur yang belum dikunci, bukan hanya periode run.

## 7b. Laporan periode dan kunci G5 (T-51, `modules/report/`)

Laporan dihitung `report/domain/period-report.ts`, murni dan dengan `bigint`:

| Angka | Dihitung dari |
|---|---|
| `paguRupiah` | Anggaran menu dengan fungsi yang sama dengan dashboard (`periodBudgetRupiah`) + `carryInRupiah` |
| `committedRupiah` | PO berstatus `SENT` atau lebih jauh. Dashboard juga menghitung `APPROVED` |
| `invoicedRupiah` | Semua tagihan |
| `claimedRupiah` | `SupplierClaim` `SENT` |
| `realisasiRupiah` | `Payment` `SENT`, bukan status PO |
| `carryOutRupiah`, `overspendRupiah` | `computeCarryover(paguRupiah, realisasiRupiah)` (R8) |

`exceptions` adalah daftar untuk dibaca: lebih belanja, semua G2, semua klaim, tagihan `DISPUTED`, pembayaran `FAILED`, dan penerimaan yang tidak lengkap. `openItems` adalah penghalang kunci:

| Kode | Kapan |
|---|---|
| `INVOICE_NOT_MATCHED` | Tagihan masih `RECEIVED` |
| `INVOICE_NOT_PAID` | Tagihan `MATCHED` tanpa pembayaran, atau pembayarannya gagal |
| `PAYMENT_NOT_SENT` | Pembayaran belum `SENT` |
| `CLAIM_NOT_SENT` | Klaim masih `QUEUED` |
| `OUTBOX_NOT_SENT` | Pesan outbox masih `PENDING` |
| `ORDER_NOT_RECEIVED` | PO `SENT` tanpa penerimaan |

`reportHash` = `sha256(canonicalJson(isi laporan))`. Baris yang sama selalu memberi hash yang sama; laporan tidak memuat jam. Run penutupan sendiri tidak masuk `runs`, karena statusnya berubah selama menunggu G5.

**Alur kunci:**

1. `request_approval` G5 menghitung laporan. Ada `openItems` atau periode belum berakhir → 422 `PERIOD_NOT_CLOSABLE`, tanpa approval. Payload-nya snapshot laporan lengkap.
2. `lock_period` berjalan di transaksi gerbang: baris `Period` dikunci `FOR UPDATE`, laporan dihitung ulang, hash-nya dibandingkan. Beda → 422 `APPROVAL_HASH_MISMATCH`, tidak ada yang berubah, dan approval belum terpakai.
3. Transaksi yang sama mengisi `lockedAt`, `lockedById` (penyetuju G5), `status = LOCKED`, `carryOutRupiah`, menandai approval `CONSUMED`, dan menulis `PERIOD_LOCKED`.

**Jalur write yang dijaga:** RFQ dan penawaran, draf PO, `send_purchase_orders`, `propose_return`, `schedule_payment`, tiap pengiriman outbox, `POST /invoices`, `POST /invoices/:id/match`, `match_invoice`, permintaan dan keputusan approval, dan pembuatan run. Yang dihitung adalah periode **barangnya**: klaim atau pembayaran dari run periode 4 untuk PO periode 3 ditolak kalau periode 3 terkunci. Write mengambil baris `Period` `FOR SHARE`, jadi `lock_period` menunggu write yang sedang berjalan dan write berikutnya melihat kuncinya. Lewat HTTP jawabannya 409; tool menjawab `PERIOD_LOCKED` ke model. `demo:reset` dikecualikan. `POST /goods-receipts` belum ada; kalau dibuat, wajib memakai penjaga yang sama.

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
