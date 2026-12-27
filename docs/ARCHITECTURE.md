# Arsitektur DapurJaga

> Versi 1.0 · 17 Des 2026 · Pemilik: Valeant · Bahan untuk Bab D proposal (T-04, T-57)

## 1. Prinsip arsitektur (tidak boleh dilanggar)

1. **LLM merencanakan, kode memutuskan, manusia menyetujui.** LLM tidak pernah menghitung angka, memutuskan lolos/gagal aturan, memilih rekening, atau memindahkan uang.
2. **Tidak ada aksi eksternal tanpa `approvalId` valid.** Ditegakkan di tool executor (backend), bukan di prompt atau UI.
3. **Persetujuan terikat isi.** `payloadHash = SHA-256(JSON kanonik)`. Isi berubah satu angka → hash beda → aksi ditolak.
4. **State run ada di Postgres**, bukan di memori. Run bisa berhenti berjam-jam menunggu approval lalu lanjut.
5. **Setiap langkah tercatat** (AgentStep, AuditEvent append-only) → replay untuk juri.
6. **Aturan = data berversi.** Ubah parameter tanpa deploy kode.
7. **Gagal dengan aman.** Gemini mati → mode manual/rekaman; aksi ganda → idempotency key.
8. **Sederhana > keren.** Setiap komponen harus bisa dijelaskan tim di sesi tanya jawab (bobot 25%).

## 2. Diagram sistem

```mermaid
flowchart LR
  subgraph Client["Browser (Vercel)"]
    WEB["Next.js 16 web<br/>Dashboard Rina / Kartu approval Dimas"]
  end
  subgraph API["NestJS 12 di Cloud Run (asia-southeast1)"]
    CTRL["REST controllers + SSE"]
    ORCH["Agent Orchestrator<br/>plan → act → observe"]
    EXEC["Tool Executor<br/>(cek fase, Zod, approval gate)"]
    RULES["Rule Engine R1–R10<br/>(deterministik)"]
    SOLVER["Supplier Allocator<br/>(solver)"]
    APPR["Approval Service<br/>(hash, maker-checker, expiry)"]
    OUTBOX["Outbox Dispatcher"]
    MOCK["Mock services<br/>pemasok · lokapasar · pembayaran"]
  end
  DB[("PostgreSQL (Neon, Singapura)<br/>data · AgentStep · AuditEvent · Outbox")]
  LLM["Gemini Flash<br/>@google/genai"]
  SM["Secret Manager"]

  WEB -- "HTTPS JSON + Bearer JWT" --> CTRL
  CTRL -- "SSE (fetch stream)" --> WEB
  CTRL --> ORCH
  ORCH <--> LLM
  ORCH --> EXEC
  EXEC --> RULES
  EXEC --> SOLVER
  EXEC --> APPR
  EXEC --> OUTBOX
  OUTBOX --> MOCK
  CTRL --> APPR
  ORCH & EXEC & APPR & OUTBOX --> DB
  SM -.-> API
```

Satu deployable backend (modular monolith). Mock services hidup di backend yang sama dengan prefix `/mock/*` supaya demo tidak bergantung layanan luar. Tool dan executor memanggilnya lewat **port** in-process (`modules/mock/domain/ports.ts`), bukan HTTP ke dirinya sendiri; route `/mock/*` adalah pembungkus implementasi yang sama dan hanya terdaftar bila `DEMO_MODE=true` (BACKEND.md §6b).

## 3. Layer dan arah dependensi

```
apps/web  ──HTTP──▶  apps/api
                         │
   presentation (controller, DTO, SSE)
        ▼
   application (use case, orchestrator, tool executor)
        ▼
   domain (rules, allocator, money, hash) ← murni, tanpa I/O
        ▲
   infrastructure (Prisma repo, Gemini client, mock adapter, outbox)
```

- `domain` tidak boleh import NestJS, Prisma, atau SDK apa pun.
- `packages/shared`: skema Zod + tipe yang dipakai web dan api (DTO, enum, event SSE).
- Dependensi hanya mengarah ke dalam. Lint rule `import/no-restricted-paths` menegakkan ini.

## 4. Alur kerja user–agent

```mermaid
sequenceDiagram
  autonumber
  actor Rina as Rina (Pengawas Keuangan)
  participant Web
  participant API as API/Orchestrator
  participant LLM as Gemini
  participant Ex as Tool Executor
  actor Dimas as Dimas (Kepala SPPG)

  Rina->>Web: "Siapkan belanja periode 4"
  Web->>API: POST /agent-runs
  API->>LLM: goal + tools fase PLAN
  LLM-->>API: rencana langkah (JSON)
  API-->>Web: SSE plan.created (tampil ke Rina)
  loop plan → act → observe
    API->>LLM: konteks + hasil langkah sebelumnya
    LLM-->>API: functionCall(tool, args)
    API->>Ex: execute(tool, args, phase)
    Ex-->>API: hasil / error terstruktur
    API-->>Web: SSE step.completed
  end
  Ex->>Ex: check_compliance R1–R10
  alt ada aturan gagal & bisa dikecualikan
    API->>Ex: request_approval(G2, alasan)
  end
  API->>Ex: request_approval(G1, draf PO)
  API-->>Web: SSE run.waiting_approval
  Dimas->>Web: buka kartu G1 di HP
  Web->>API: POST /approvals/:id/decision (APPROVE, payloadHash)
  API->>API: verifikasi hash, expiry, maker≠checker
  Rina->>Web: (panel run tetap terbuka / buka ulang)
  Web->>API: GET /agent-runs/:id/stream (resume)
  API->>LLM: observation: G1 disetujui
  LLM-->>API: functionCall(send_purchase_orders, approvalId)
  API->>Ex: execute → cek hash = payload saat ini
  Ex->>Ex: insert Outbox (idempotencyKey), commit, lalu dispatch ke mock pemasok
  API-->>Web: SSE step.completed, 15 PO diantrekan
```

Bila ditolak: alasan penolakan masuk konteks sebagai batasan baru, agen susun ulang maks. 2 kali, lalu berhenti dan minta arahan manusia.

## 5. State machine

**AgentRun**
```mermaid
stateDiagram-v2
  [*] --> PLANNING
  PLANNING --> RUNNING
  RUNNING --> WAITING_APPROVAL: request_approval
  WAITING_APPROVAL --> RESUMABLE: approved / rejected
  RESUMABLE --> RUNNING: client membuka stream
  RUNNING --> COMPLETED
  RUNNING --> FAILED: error tak terpulihkan
  RUNNING --> STOPPED: batas 40 call / 5 menit
  WAITING_APPROVAL --> EXPIRED: > 12 jam
```

**Approval** (seperti yang diterapkan T-38, `modules/approval/domain/approval-state.ts`):

```mermaid
stateDiagram-v2
  [*] --> PENDING
  PENDING --> APPROVED: semua requiredRoles menyetujui
  PENDING --> REJECTED: satu penolakan
  PENDING --> EXPIRED: > 12 jam
  APPROVED --> CONSUMED: aksi eksternal dieksekusi
  APPROVED --> EXPIRED: > 12 jam
```

`REJECTED`, `EXPIRED`, dan `CONSUMED` terminal. Yang paling penting di tabel ini: **tidak ada jalan keluar dari `CONSUMED`** — itulah arti "sekali pakai" di model, bukan hanya di `UPDATE` yang menegakkannya.

`requiredRoles` ada di baris approval: G1/G2/G3/G5 `[KEPALA_SPPG]`, G4 `[KEPALA_SPPG, MITRA]` — dan G4 baru `APPROVED` setelah **kedua peran** ditandatangani **orang yang berbeda**. Satu penolakan langsung menjadikannya `REJECTED`, walau peran lain sudah menyetujui.

**`EXPIRED` ditulis malas, tanpa cron.** Setiap pembacaan, keputusan, atau pemakaian approval memeriksa tenggatnya lebih dulu, dan pembacaan pertama yang melewatinya itulah yang menulis `EXPIRED`, mengedaluwarsakan run yang menunggu, dan mencatat `APPROVAL_EXPIRED`. Penyapu berkala akan menjadi tempat kedua aturan yang sama tinggal, dan di CPU berbasis-permintaan Cloud Run ia tidak akan jalan dengan andal (ADR-004). Batasnya inklusif: approval yang kartunya berbunyi "berlaku sampai 20:00" masih bisa dipakai pada 20:00, dan baru kedaluwarsa satu detik sesudahnya.

## 6. Komponen dan tanggung jawab

| Komponen | Tanggung jawab | Tidak boleh |
|---|---|---|
| Orchestrator | Loop agen, kirim tools per fase, simpan `content` Gemini utuh, batas call/waktu | Mengeksekusi aksi tanpa executor |
| Tool Executor | Validasi Zod argumen, cek fase, cek approval untuk tool eksternal, catat AgentStep | Mempercayai argumen dari LLM tanpa validasi |
| Rule Engine | R1–R10 murni, input → `RuleResult[]` | I/O, LLM |
| Allocator | Bagi kebutuhan ke ≥15 pemasok, pangsa ≤20%, prioritas lokal | Memilih rekening |
| Approval Service | Buat approval + hash, verifikasi keputusan, maker-checker, expiry, consume | Menerima keputusan tanpa `payloadHash` dari client |
| Outbox Dispatcher | Kirim pesan outbox ke mock, idempotent, retry manual | Mengirim tanpa row outbox |
| Mock services | Meniru pemasok (RFQ, PO, invoice), lokapasar, pembayaran; bisa kirim "teks jebakan"; jawaban deterministik dari seed tetap | Menyentuh layanan sungguhan; menyimpan atau mengembalikan nomor rekening |

## 7. Keputusan arsitektur utama

Ringkas di sini, detail di `DECISIONS.md`.

| ADR | Keputusan | Status |
|---|---|---|
| 001 | Modular monolith NestJS + Next.js dalam monorepo pnpm | Diterima |
| 002 | Orkestrator agen buatan sendiri, bukan framework | Diterima (cadangan: LangGraph.js) |
| 003 | Persetujuan terikat SHA-256 payload kanonik | Diterima |
| 004 | Dispatcher aksi eksternal: outbox Postgres in-request vs Redis+BullMQ | **Terbuka** |
| 005 | Realtime pakai SSE via fetch streaming | Diterima |
| 006 | Auth demo: akun seed + JWT di header | Diterima |

## 8. Kebutuhan kualitas → taktik

| Kualitas | Taktik |
|---|---|
| Keandalan demo | Seed tetap, `demo:reset`, mode rekaman, mode manual, run yang dilanjutkan dari database kalau instance mati |
| Keamanan aksi | Approval hash, maker-checker, executor-level gate, rekening di-hash |
| Auditabilitas | AgentStep + AuditEvent append-only, replay |
| Kemudahan dijelaskan | Satu bahasa (TS), satu DB, satu deployable backend |
| Biaya | Free tier di semua lapisan kecuali Gemini |

## 9. Batasan yang disadari

- Satu SPPG per instance data (multi-SPPG di roadmap).
- Mock menggantikan pemasok/pembayaran/portal sungguhan.
- Paling banyak satu instance Cloud Run, dan CPU-nya hanya ada selama ada request: run berhenti saat panel ditutup dan lanjut saat dibuka lagi (INFRA.md §10).
- Neon free autosuspend 5 menit → cold start; dipanaskan via `/health` sebelum demo.
