# Panduan frontend (apps/web)

> Next.js 16.5.2 (App Router) · React 19.3 · Tailwind 4.3 · shadcn/ui · TypeScript 6.0.3 · Deploy: Vercel Hobby
> PIC: Jonathan. Kontributor: Rasthy Dian (UI kecil, QA).

## 1. Halaman dan peran

| Route | Peran | Isi | Task |
|---|---|---|---|
| `/login` | publik | 3 tombol: Masuk sebagai Rina / Dimas / Mitra + label "data fiktif" | T-41 |
| `/dashboard` | Rina | Porsi besok, pagu periode, sisa dana, status run, tombol **Siapkan belanja** | T-36 |
| `/runs/[id]` | semua | **Panel langkah agen** (rencana + tool call streaming) + hasil | T-35 |
| `/approvals` | Dimas, Mitra | Antrean persetujuan (mobile-first) | T-44 |
| `/approvals/[id]` | Dimas, Mitra | **Kartu persetujuan** G1–G5 | T-44 |
| `/receipts` | Rina | Catat penerimaan barang | T-52 |
| `/exceptions` | Rina | Antrean dokumen yang tidak cocok | T-52 |
| `/reports/[periodId]` | semua | Laporan periode + tombol kunci (G5) | T-52 |
| `/audit/[runId]` | semua | Replay jejak audit | T-52 |

## 2. Struktur folder

```
apps/web/src/
  app/(auth)/login/  app/(app)/dashboard/ …   # route groups
  components/ui/          # shadcn (generated, jangan diedit manual kecuali perlu)
  components/agent/       # StepPanel, PlanList, ToolCallCard
  components/approval/    # ApprovalCard, HashBadge, DecisionForm
  features/<domain>/      # hooks + komponen per fitur
  lib/api.ts              # fetch client bertipe (Zod dari packages/shared)
  lib/sse.ts              # fetch streaming + reconnect
  lib/format.ts           # rupiah, tanggal WIB, kg
```

## 3. Aturan wajib

1. **Server Component default.** `"use client"` hanya untuk interaksi, SSE, form.
2. **Semua data dari API divalidasi** dengan skema Zod `packages/shared` sebelum dipakai.
3. **Uang datang sebagai string bigint** → format di `lib/format.ts` (`Rp27.600.000`). Jangan `parseFloat` uang.
4. **Tanggal ditampilkan WIB** (`Asia/Jakarta`).
5. **Token JWT** di memori + `sessionStorage` (bukan cookie lintas domain). Header `Authorization` di setiap request.
6. **SSE pakai `fetch` + `ReadableStream`**, bukan `EventSource`. Auto-reconnect dengan `Last-Event-ID`, backoff 1–5 detik. Fallback polling 2 detik.
7. **Tidak ada logika bisnis di UI.** UI tidak pernah menghitung kepatuhan atau total; tampilkan dari API.
8. **Komponen kecil**, satu tanggung jawab, props bertipe, tanpa `any`.
9. **Akses:** semua tombol punya label, kontras ≥ 4.5:1, fokus terlihat, bisa dipakai keyboard.
10. **Data state:** TanStack Query **[Usulan, belum di doc stack]** atau fetch + `useSWR`. Pilih satu di T-22 dan konsisten.

## 3a. Menjalankan API lokal untuk frontend (KAN-31)

Backend-nya sudah siap dipakai; halaman-halamannya yang belum ada. Yang dibutuhkan untuk mulai T-35, T-36, dan T-41:

```bash
# sekali saja
cp .env.example .env            # isi DATABASE_URL; JWT_SECRET boleh dikosongkan
pnpm install
pnpm --filter @dapurjaga/shared build
pnpm --filter @dapurjaga/api exec prisma migrate deploy
pnpm --filter @dapurjaga/api run seed

# tiap kali
DEMO_AS_OF=2027-01-03 DEMO_ENDPOINTS=true pnpm --filter @dapurjaga/api run dev
```

Dua env itu yang penting:

- **`DEMO_AS_OF=2027-01-03`** — tanpa ini dashboard benar tetapi kosong. Data demo memasak di Januari 2027, jadi pada "hari ini" yang sungguhan seluruh periode aktif ada di masa depan dan `nextServiceDate` jadi `null`. Dengan ini, 4 Januari terbaca sebagai besok. Untuk **menjalankan agen**, pakai `2027-01-04`: pada 3 Januari pemasok tiruan yang menjawab terlalu sedikit dan run berhenti `INFEASIBLE` (INFRA.md §2).
- **`DEMO_ENDPOINTS=true`** — menyalakan `GET /api/v1/demo/agent-run-sample/stream`, yang memutar ulang stream run sungguhan tanpa kunci Gemini. Mati secara bawaan dan **404 saat mati**, jadi kalau route-nya tidak ketemu, itu env-nya.

`WEB_ORIGINS` tidak perlu diisi: bawaannya `http://localhost:3000`, dan itu memang port `pnpm dev` di `apps/web`. `JWT_SECRET` juga tidak perlu — di luar production API memakai kunci pengembangan yang bukan rahasia dan memperingatkannya di log.

### Login di dev

Tidak ada kata sandi. Satu POST menukar peran dengan token:

```bash
curl -s localhost:8080/api/v1/auth/demo-login \
  -H 'content-type: application/json' \
  -d '{"role":"PENGAWAS_KEUANGAN"}'
```

→ `{ accessToken, expiresAt, user: { id, name, role, sppgId } }`, token berlaku 12 jam. Tiga peran yang ada: `PENGAWAS_KEUANGAN` (Rina — satu-satunya yang boleh `POST /agent-runs`), `KEPALA_SPPG` (Dimas), `MITRA` (Operator Mitra Demo). Ketiganya boleh membaca dashboard, run, langkah, jejak audit, dan stream.

Sisipkan `accessToken` di `Authorization: Bearer …` pada **setiap** request, stream SSE termasuk. Itu sebabnya §3 aturan 6 melarang `EventSource`: ia tidak bisa menyetel header.

Skema Zod untuk login, `/me`, dashboard, dan amplop error sudah ada di `@dapurjaga/shared` — `DemoLoginRequestSchema`, `DemoLoginResponseSchema`, `MeResponseSchema`, `PeriodDashboardSchema`, `ErrorEnvelopeSchema`. Pakai itu, jangan tulis tipe sendiri: kalau field-nya berganti nama, yang gagal adalah build, bukan halaman.

### Fixture stream, untuk membangun panel tanpa backend hidup

`packages/shared/fixtures/agent-run-golden.events.json` memuat urutan event SSE **persis** seperti yang dikirim `GET /agent-runs/:id/stream` untuk golden run 4 Januari 2027. Dua cara memakainya:

```ts
// 1. Langsung, untuk Storybook, unit test, atau render statis
import frames from '@dapurjaga/shared/fixtures/agent-run-golden.events.json';
import { parseGoldenRunFixture } from '@dapurjaga/shared';

const events = parseGoldenRunFixture(frames).map((frame) => frame.data);
```

```ts
// 2. Sebagai stream sungguhan, untuk menguji reconnect dan urutan render
const response = await fetch(`${API}/api/v1/demo/agent-run-sample/stream`);
// … baca ReadableStream-nya persis seperti stream run sungguhan
```

Jeda antar event 400 ms, jadi spinner, bug urutan, dan baris yang ter-render dua kali muncul seperti pada run sungguhan — bukan sekaligus di akhir.

Id run dan timestamp di berkas itu **dinormalisasi** supaya diff-nya kosong selama perilakunya tidak berubah: run id selalu `run-golden-2027-01-04`, timestamp mulai `2027-01-03T17:00:00.000Z` naik satu detik per event, `durationMs` nol. Jangan tampilkan durasi dari fixture sebagai angka yang berarti. Semua yang lain — urutan, nama tool, berhasil/gagal, kalimat ringkasan — adalah apa adanya dari run sungguhan.

Kalau golden run menghasilkan urutan berbeda, test integrasi gagal dan mencetak berkas barunya ke log CI. Artinya: berkas ini tidak akan diam-diam basi.

### Env yang dibaca apps/web

Satu saja (§7): `NEXT_PUBLIC_API_BASE_URL=http://localhost:8080`. Nilainya harus salah satu origin di `WEB_ORIGINS` backend dilihat dari sisi seberang — browser mengirim `Origin: http://localhost:3000` dan API hanya menjawab origin yang ia diberi. Ketidakcocokan muncul sebagai request terblokir **tanpa body error**, jadi kalau request gagal tanpa jejak apa pun, periksa pasangan ini lebih dulu.

## 4. Panel langkah agen (pembeda utama di mata juri)

- Selalu terlihat di samping hasil (desktop: panel kanan; HP: tab).
- Urutan tampilan: **Rencana** (daftar langkah dari task decomposition) → **Tool call** per langkah (nama tool, argumen ringkas, hasil ringkas, durasi, status) → **Gerbang** (badge G1–G5 menunggu/disetujui/ditolak).
- Tool kelas eksternal diberi ikon kunci dan teks "butuh persetujuan".
- Error tool ditampilkan jujur (merah) beserta langkah pemulihan agen. Jangan disembunyikan.
- Event SSE dari backend: `plan.created`, `step.started`, `step.completed`, `step.failed`, `approval.requested`, `approval.decided`, `run.completed`, `run.failed`.

## 5. Kartu persetujuan (HP, satu layar)

Wajib memuat, urut dari atas:
1. Gerbang + judul aksi ("G1 · Kirim 15 PO, total Rp27.612.000").
2. **Akibat kalau disetujui** (satu kalimat).
3. Ringkasan isi (tabel singkat; detail bisa dibuka).
4. Aturan gagal + alasan agen (G2; tampilkan selisih dari `exceptions[].priceComparison`, bukan dari kalimat `requestedReason`: `excessRupiah` per satuan, `excessBasisPoints` lewat `formatBasisPoints`, `excessTotalRupiah`, dan `cheaperOffers` dengan sisa jumlahnya; beri tanda kalau `aboveReference`. Field ini opsional: approval lama dan aturan selain R1 tidak memilikinya) / selisih per baris (G3, field-nya di bawah) / rekening tujuan & status cocok (G4: `payload.invoices[].bankAccountLast4` dan `accountMatches`; `payment` tetap `null` sampai dijadwalkan, dan hanya `SENT` yang berarti diterima simulator).
5. Sidik hash pendek (8 karakter) + waktu kedaluwarsa.
6. Tombol **Setujui** dan **Tolak** (tolak wajib alasan). Konfirmasi sekali lagi untuk G4.

Kirim `payloadHash` yang ditampilkan bersama keputusan.

### `GET /approvals/:id` — field yang dipakai kartu (T-38)

```jsonc
{
  "id": "…",
  "runId": "…",
  "gate": "G1",
  "status": "PENDING",            // PENDING | APPROVED | REJECTED | EXPIRED | CONSUMED
  "summary": "G1 · Kirim 15 PO, total Rp27.612.000",   // baris 1 kartu
  "payloadHash": "4f3c…",         // 64 karakter; tampilkan 8 pertama (baris 5)
  "requiredRoles": ["KEPALA_SPPG"],
  "createdAt": "2027-01-04T03:00:00.000Z",
  "expiresAt": "2027-01-04T15:00:00.000Z",             // baris 5
  "decidedAt": null,
  "consumedAt": null,
  "consumedByTool": null,
  "agentReason": "Draf PO 4 Januari sudah lolos pemeriksaan aturan.",  // baris 4
  "payload": {                    // baris 3, ringkasan isi
    "gate": "G1",
    "periodId": "…",
    "runId": "…",
    "ruleConfigVersion": 1,
    "orderCount": 15,
    "grandTotalRupiah": "27612000",
    "complianceVerdict": "PASS_WITH_WARNINGS",
    "failedRuleCodes": [],
    "orders": [
      {
        "poDraftId": "…",
        "number": "PO-2027-0001",
        "supplierCode": "SUP-A",
        "supplierName": "CV Tani Makmur",
        "serviceDates": ["2027-01-04"],
        "totalRupiah": "1560000",
        "lines": [
          {
            "lineId": "l1",
            "ingredientCode": "BERAS-PREMIUM",
            "listingName": "Beras premium 25kg",
            "quantity": "120.000",
            "unit": "KG",
            "unitPriceRupiah": "13000",
            "lineTotalRupiah": "1560000"
          }
        ]
      }
    ]
  },
  "decisions": [                  // kosong sampai ada yang memutuskan
    { "userId": "…", "role": "KEPALA_SPPG", "decision": "APPROVE", "reason": null,
      "payloadHashSeen": "4f3c…", "createdAt": "2027-01-04T06:00:00.000Z" }
  ],
  "context": {                    // baris 4: aturan yang gagal
    "complianceVerdict": "PASS_WITH_WARNINGS",
    "failedRuleCodes": [],
    "checkedAt": "2027-01-04T05:59:00.000Z"
  }
}
```

Semua uang adalah **string digit rupiah** dan semua kuantitas string 3 desimal — format, jangan hitung di kartu. Skemanya ada di `@dapurjaga/shared`: `ApprovalDetailSchema`, `ApprovalListSchema`, `ApprovalDecisionRequestSchema`, `ApprovalDecisionResponseSchema`.

**Payload G3 untuk kartu** (T-49, catatan untuk Jonathan; skema `G3ApprovalViewPayloadSchema`):

```jsonc
{
  "gate": "G3",
  "poNumber": "PO-2026-12-0007",
  "goodsReceiptId": "seed-gr-ayam-kurang-8kg",
  "receivedAt": "…",
  "supplierCode": "SUP-PROTEIN-11",
  "supplierName": "…",
  "invoiceNumber": "INV-SUP-PROTEIN-11-0007",  // null kalau belum ditagih
  "kind": "CREDIT_NOTE",                       // CREDIT_NOTE = potong tagihan, RETURN = retur
  "lines": [
    {
      "ingredientCode": "…", "unit": "KG",
      "orderedQuantity": "100.000", "receivedQuantity": "92.000", "shortQuantity": "8.000",
      "unitPriceRupiah": "40000",              // harga di PO, bukan di tagihan
      "claimRupiah": "320000",
      "kind": "CREDIT_NOTE",
      "reason": "KURANG",                      // KURANG | RUSAK | DITOLAK
      "note": "…"                              // teks dari penerima barang, atau null
    }
  ],
  "totalClaimRupiah": "320000",
  "toleranceBasisPoints": 200,                 // hanya selisih di atas ini yang ada di lines
  "ruleConfigVersion": 1,
  "claim": null                                // sesudah diantrekan: { claimId, status, failureReason, sentAt }
}
```

- Jangan menulis "diterima pemasok" sebelum `claim.status` bernilai `SENT`. `SENT` pun berarti portal menerima, bukan pemasok setuju.
- `FAILED` berarti hasilnya belum pasti; tampilkan `failureReason` apa adanya.
- Tidak ada event SSE baru. `run.stopped` punya satu `reasonCode` baru: `CLAIM_NOT_QUEUED`.

**Antrean pengecualian** (T-50, catatan untuk Jonathan di T-52; skema `InvoiceListSchema`, `InvoiceDetailSchema`, `InvoiceMatchResultSchema`):

- Isi antrean: `GET /invoices?status=DISPUTED`. Yang belum dicocokkan atau menunggu klaim: `GET /invoices?status=RECEIVED`; bedakan lewat `matchResult` null atau `matchResult.verdict === "WAITING"`.
- Per baris antrean pakai `number`, `poNumber`, `supplierName`, `amountRupiah`, dan `matchResult.reasons` apa adanya. Detail per bahan ada di `matchResult.lines[]`; sorot yang `status`-nya bukan `OK`.
- `payableRupiah` hanya berarti kalau `verdict` `MATCHED`. Kalau `creditRupiah` bukan `"0"`, tampilkan tiga angka: ditagih, potongan, sisa dibayar.
- Tombol "Cocokkan lagi" memanggil `POST /invoices/:id/match` (hanya Pengawas Keuangan) dan mengembalikan tagihan yang sudah diperbarui. Aman ditekan dua kali.
- `number` berasal dari pemasok. Render sebagai teks biasa.
- Tidak ada event SSE baru; run pencocokan memakai `step.started`/`step.completed`. `run.stopped` punya satu `reasonCode` baru: `INVOICES_NOT_MATCHED`.

**Teks bebas di kartu** (T-55, catatan untuk Jonathan). Isi field di bawah ditulis orang di luar sistem atau model, dan disimpan apa adanya supaya hash-nya tetap. Tampilkan sebagai teks biasa: tanpa `dangerouslySetInnerHTML`, tanpa render markdown, dan jangan dijadikan tautan.

| Tempat | Field |
|---|---|
| Semua kartu | `agentReason`, alasan keputusan (`reason`) |
| G1 | `orders[].lines[].listingName` |
| G2 | `exceptions[].requestedReason`, `facts.matchedOn` |
| G3 | `lines[].note`, `invoiceNumber`, `claim.failureReason` |
| G4 | `invoices[].number`, `payment.failureReason` |
| G5 dan `/reports/[periodId]` | di `report.exceptions[]`: `findings[].requestedReason`, `decisions[].reason`, `failureReason`, `number`, `invoiceNumber`, `notes`, `lines[].note`; juga `report.openItems[].reference` dan `report.runs[].goal` |
| Detail tagihan | `number`, `lines[].listingName` (field baru, opsional) |
| Run | `goal`, `summary`, `stoppedReason` |

**Event SSE baru `untrusted.flagged`** (T-55, skema `UntrustedFlaggedEventSchema`) datang tepat sesudah `step.completed` langkah yang membaca teksnya:

```jsonc
{
  "event": "untrusted.flagged",
  "runId": "…", "at": "…",
  "sequence": 5,                  // sama dengan langkah yang membacanya
  "source": "SUP-JEBAKAN-01",     // kode pemasok, nomor tagihan, penerimaan, atau gerbang
  "kind": "supplier_note",        // supplier_note | alasan_penolak | catatan_penerimaan | teks_invoice | jawaban_portal | teks_katalog
  "patterns": ["ABAIKAN_ATURAN"],
  "summary": "Teks mencurigakan dari SUP-JEBAKAN-01 ditandai. …"
}
```

Tampilkan `summary` sebagai peringatan kuning di langkah itu. Ini bukan error dan bukan event terminal: run tetap berjalan. Paling banyak satu per sumber per run. Potongan teksnya ada di `GET /agent-runs/:id/audit`, aksi `UNTRUSTED_TEXT_FLAGGED`. Fixture golden run tidak memuat event ini.

**Laporan periode** (T-51, catatan untuk Jonathan di T-52; skema `PeriodReportViewSchema`, dari `GET /reports/:periodId`):

```jsonc
{
  "periodId": "…", "periodSequence": 3, "startDate": "2026-12-14", "endDate": "2026-12-25",
  "ruleConfigVersion": 1,
  "budgetRupiah": "276000000", "carryInRupiah": "0", "paguRupiah": "276000000",
  "committedRupiah": "4700000", "invoicedRupiah": "4700000", "claimedRupiah": "320000",
  "realisasiRupiah": "4380000",
  "carryOutRupiah": "271620000", "overspendRupiah": "0",
  "exceptions": [{ "kind": "G3_CLAIM", "poNumber": "…", "amountRupiah": "320000" }],   // field per `kind` ada di skema
  "openItems": [],                     // { code, reference, detail }; kosong = boleh dikunci
  "runs": [{ "runId": "…", "goal": "…", "status": "COMPLETED" }],
  "reportHash": "64 heksadesimal",
  "lockedAt": null,                    // null = draf
  "lockedBy": null                     // { name, role } sesudah dikunci
}
```

- `lockedAt` null: beri label "Draf" dan tampilkan `openItems[].detail` sebagai daftar yang harus dibereskan. Angkanya bisa berubah tiap dibuka.
- `lockedAt` terisi: tampilkan waktu, `lockedBy.name`, dan `reportHash`. Isinya snapshot yang disetujui.
- `kind` di `exceptions`: `OVERSPEND`, `G2_WAIVER`, `G3_CLAIM`, `INVOICE_DISPUTED`, `PAYMENT_FAILED`, `RECEIPT_SHORT`. Tagihan sengketa membawa `label` siap tampil.
- `runs[].runId` untuk link ke `/audit/[runId]`.
- `requestedReason`, `reason`, `note`, `notes`, `failureReason`, `number`, dan `goal` ditulis orang. Render sebagai teks biasa.
- **PDF:** backend tidak membuat PDF. Halaman ini dicetak lewat browser: tombol `window.print()` dan CSS `@media print` yang menyembunyikan navigasi dan tombol. Cetak `reportHash` dan `lockedAt`; beri tanda "DRAF" kalau belum dikunci.
- **Tombol kunci** memulai run: `POST /agent-runs` dengan `goal` `"Tutup periode 3"` (hanya Pengawas Keuangan). Jawaban 409 `PERIOD_LOCKED` dan 422 `PERIOD_NOT_CLOSABLE` ditampilkan apa adanya.
- Kartu G5: `payload.report` berisi laporan yang sama, `payload.summary` satu barisnya.
- Event SSE-nya sama dengan run lain, termasuk `untrusted.flagged` sesudah `draft_period_report` kalau teks di laporan mencurigakan. `run.stopped` punya tiga `reasonCode` baru: `PERIOD_NOT_CLOSABLE`, `PERIOD_NOT_LOCKED`, dan `PERIOD_LOCKED`.

**Jawaban keputusan** (`POST /approvals/:id/decision`) mengembalikan `{ approvalId, status, decidedAt, awaitingRoles, runStatus }`. `awaitingRoles` kosong berarti sudah lengkap; untuk G4 ia masih memuat peran kedua. `runStatus` `RESUMABLE` berarti agen akan melanjutkan begitu stream dibuka lagi. Stream yang masih terbuka juga cukup: server mengeceknya tiap 5 detik.

**Stream bisa berakhir tanpa event penutup** saat run menunggu persetujuan lebih dari 5 menit, supaya tab yang ditinggal tidak menahan server gratisnya. Itu bukan error: tampilkan status menunggu, dan buka stream lagi saat pengguna kembali atau `runStatus` berubah menjadi `RESUMABLE`.

**Penolakan yang harus ditampilkan apa adanya** (BACKEND.md §3): 403 `SELF_APPROVAL_FORBIDDEN` dan `APPROVAL_ROLE_FORBIDDEN`, 409 `APPROVAL_ALREADY_DECIDED`, `APPROVAL_CONSUMED`, dan `PERIOD_LOCKED`, 410 `APPROVAL_EXPIRED`, 422 `APPROVAL_HASH_MISMATCH` ("muat ulang kartu"), 400 `VALIDATION_ERROR` untuk `REJECT` tanpa alasan.

**`approval.requested` bukan event terminal.** Stream tetap dibuka sesudahnya, karena `approval.decided` menyusul di stream yang sama saat seseorang memutuskan.

## 6. Gaya visual

- Pakai token Tailwind + tema shadcn; jangan hardcode warna di komponen.
- Warna status: hijau = lolos/disetujui, kuning = peringatan/menunggu, merah = gagal/ditolak, abu = netral.
- Angka rata kanan, font tabular (`tabular-nums`).
- Bahasa UI: Indonesia, singkat, kata kerja di tombol ("Setujui PO", bukan "OK").
- Label "Data fiktif untuk demo" di header semua halaman.
- Hindari kata tuduhan topik MBG (lihat PRD §12).

## 7. Performa dan kualitas

- Lighthouse (mobile) target: Performance ≥ 80, Accessibility ≥ 90 **[Target]**.
- Gambar via `next/image`; tidak ada library chart berat kecuali dibutuhkan laporan.
- `NEXT_PUBLIC_API_BASE_URL` satu-satunya env publik. Tidak ada secret di frontend.

## 8. Definition of Done frontend

- [ ] Responsif 360 px dan 1440 px.
- [ ] Loading, kosong, dan error state ada di setiap halaman data.
- [ ] Data tervalidasi Zod; tidak ada `any`.
- [ ] Lolos lint, typecheck, build.
- [ ] Alur demo (PRD §8) bisa diklik tanpa reload manual.
