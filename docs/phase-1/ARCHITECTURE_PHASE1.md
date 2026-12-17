# Arsitektur Phase 1 — Sistem dan alur user–agent (KAN-7 / T-04)

> Versi 1.0 · 17 Des 2026 · Pemilik: Valeant
> **Dokumen ini menurunkan `ARCHITECTURE.md`, bukan menggantinya.** Tidak ada komponen, prinsip, atau state baru di sini; yang ditambahkan hanya detail yang dibutuhkan implementasi: posisi 5 gerbang di alur, state machine lengkap, dan titik penegakan approval.
> Bahan untuk Bab D proposal (T-57).

## 1. Ruang lingkup dokumen

| Pertanyaan | Jawaban ada di |
|---|---|
| Komponen apa saja dan bagaimana terhubung? | §3 diagram sistem |
| Apa yang benar-benar ada setelah phase 1? | §4 |
| Bagaimana alur dari perintah Rina sampai PO terkirim, dengan G1–G5? | §5 sequence diagram |
| Kapan tiap gerbang muncul dan siapa yang menyetujui? | §6 |
| Bagaimana state `AgentRun`, `Approval`, `PurchaseOrder` berpindah? | §7 |
| Di mana persetujuan ditegakkan? | §8 |
| Tool mana boleh dipanggil di fase mana? | §9 |

Prinsip arsitektur (`ARCHITECTURE.md` §1), pembagian layer (§3), dan tanggung jawab komponen (§6) **berlaku apa adanya** dan tidak diulang di sini.

## 2. Satu kalimat yang menjelaskan seluruh sistem

LLM menyusun rencana, **kode deterministik** memutuskan lolos atau gagal aturan, dan **manusia** menyetujui setiap aksi yang menyangkut uang — penegakannya di tool executor di backend, bukan di prompt dan bukan di UI.

## 3. Diagram sistem

```mermaid
flowchart LR
  subgraph Client["Browser — Vercel"]
    WEB["Next.js 16 web<br/>Dashboard Rina · Kartu approval Dimas/Mitra"]
  end

  subgraph API["NestJS 12 — Cloud Run asia-southeast1"]
    direction TB
    CTRL["REST controllers + SSE<br/>/api/v1/*"]
    ORCH["Agent Orchestrator<br/>plan - act - observe"]
    EXEC["Tool Executor<br/>fase · Zod · approval gate"]
    RULES["Rule Engine R1-R10<br/>domain murni"]
    SOLVER["Supplier Allocator<br/>domain murni"]
    APPR["Approval Service<br/>hash · maker-checker · expiry"]
    OUTBOX["Outbox Dispatcher"]
    MOCK["Mock services /mock/*<br/>pemasok · lokapasar · pembayaran"]
  end

  DB[("PostgreSQL — Neon Singapura<br/>data · AgentStep · AuditEvent · OutboxMessage")]
  LLM["Gemini Flash<br/>@google/genai"]
  SM["Secret Manager"]

  WEB -- "HTTPS JSON + Bearer JWT" --> CTRL
  CTRL -- "SSE via fetch stream" --> WEB
  CTRL --> ORCH
  CTRL --> APPR
  ORCH <--> LLM
  ORCH --> EXEC
  EXEC --> RULES
  EXEC --> SOLVER
  EXEC --> APPR
  EXEC --> OUTBOX
  OUTBOX --> MOCK
  ORCH --> DB
  EXEC --> DB
  APPR --> DB
  OUTBOX --> DB
  SM -.-> API

  classDef phase1 fill:#dcfce7,stroke:#16a34a,color:#14532d
  classDef later fill:#f1f5f9,stroke:#94a3b8,color:#475569
  class WEB,CTRL,DB,SM phase1
  class ORCH,EXEC,RULES,SOLVER,APPR,OUTBOX,MOCK,LLM later
```

Hijau = ada setelah phase 1 (kerangka). Abu = phase berikutnya. Satu deployable backend; mock services hidup di backend yang sama supaya demo tidak bergantung layanan luar.

## 4. Yang nyata setelah phase 1

| Ada | Belum ada |
|---|---|
| Monorepo `apps/api` + `apps/web` + `packages/shared` | Orchestrator, 17 tool, rule engine, allocator |
| 18 model Prisma + migrasi awal | Seed sintetis (T-23) |
| `GET /api/v1/health` + validasi env Zod saat boot | Endpoint domain dan SSE |
| Helmet, CORS allowlist, logger JSON | Auth JWT dan guard peran (ADR-006) |
| `OutboxMessage` di skema | Dispatcher (jalur ADR-004 belum diputuskan) |
| Helper uang, `canonicalJson`, `sha256` + unit test | Approval service dan 5 gerbang |
| Dockerfile, CI PR, workflow deploy | Deploy yang sudah dijalankan |

Helper hash masuk phase 1 lebih awal karena ADR-003 mengikat seluruh gerbang ke fungsi itu; salah di fondasi berarti salah di lima tempat.

## 5. Alur user–agent dengan 5 gerbang

```mermaid
sequenceDiagram
  autonumber
  actor Rina as Rina · Pengawas Keuangan
  participant Web
  participant API as API + Orchestrator
  participant LLM as Gemini
  participant Ex as Tool Executor
  participant DB as Postgres
  actor Dimas as Dimas · Kepala SPPG
  actor Mitra as Mitra · penyetuju kedua

  Rina->>Web: "Siapkan belanja periode 4"
  Web->>API: POST /agent-runs
  API->>LLM: goal + tools fase PLAN
  LLM-->>API: rencana langkah JSON
  API->>DB: simpan AgentRun + plan
  API-->>Web: SSE plan.created

  loop plan - act - observe, batas 40 call / 5 menit
    API->>LLM: konteks + hasil langkah sebelumnya
    LLM-->>API: functionCall(tool, args)
    API->>Ex: execute(tool, args, phase)
    Ex->>DB: AgentStep + AuditEvent
    Ex-->>API: hasil ringkas atau error terstruktur
    API-->>Web: SSE step.completed
  end

  Note over Ex: check_compliance R1-R10 sebelum gerbang mana pun
  alt R4 barang terlarang
    Ex-->>API: RULE_VIOLATION, tanpa jalan keluar
    API-->>Web: run berhenti, tidak ada gerbang
  else R1/R2/R3/R9 gagal dan bisa dikecualikan
    API->>Ex: request_approval G2 + alasan
    Ex->>DB: Approval PENDING, payloadHash
    Dimas->>API: POST /approvals/:id/decision
  end

  API->>Ex: request_approval G1 draf PO
  Ex->>DB: Approval PENDING, payloadHash, expiresAt +12 jam
  API-->>Web: SSE run.waiting_approval, AgentRun WAITING_APPROVAL
  Dimas->>Web: buka kartu G1 di HP
  Web->>API: decision APPROVE + payloadHash yang dilihat
  API->>API: verifikasi hash, expiry, maker != checker
  API->>DB: Approval APPROVED, AgentRun RESUMABLE

  Rina->>Web: buka ulang panel run
  Web->>API: GET /agent-runs/:id/stream
  API->>LLM: observation "G1 disetujui"
  LLM-->>API: functionCall(send_purchase_orders, approvalId)
  API->>Ex: execute
  Ex->>Ex: hash payload saat ini == approval.payloadHash
  Ex->>DB: OutboxMessage idempotencyKey, Approval CONSUMED
  Ex->>Ex: dispatch ke mock pemasok
  API-->>Web: SSE step.completed "PO terkirim ke 15 pemasok"

  Note over Rina,Mitra: fase SETTLE
  Rina->>API: POST /goods-receipts, ayam kurang 8 kg
  API->>Ex: request_approval G3 usulan potong tagihan
  Dimas->>API: decision G3
  API->>Ex: request_approval G4 bayar
  Dimas->>API: decision 1 dari 2
  Mitra->>API: decision 2 dari 2
  Ex->>Ex: bankAccountHash berubah? tolak BANK_ACCOUNT_CHANGED
  Ex->>DB: OutboxMessage pembayaran
  Rina->>API: request_approval G5 kunci laporan
  Dimas->>API: decision G5
  API->>DB: Period LOCKED, write berikutnya 409 PERIOD_LOCKED
```

Bila ditolak: alasan penolakan masuk konteks sebagai batasan baru, agen menyusun ulang **maksimal 2 kali**, lalu berhenti dan meminta arahan manusia.

## 6. Lima gerbang

| Gerbang | Dibuka oleh | Penyetuju | Tool yang dibuka | Aturan khusus |
|---|---|---|---|---|
| **G1** Kirim PO | `request_approval` setelah `create_po_drafts` + `check_compliance` lolos | Kepala SPPG | `send_purchase_orders` | Hanya untuk isi PO dengan hash identik |
| **G2** Pengecualian aturan | R1/R2/R3/R9 gagal dan agen gagal cari jalan keluar | Kepala SPPG | menyertai G1 | **R4 tidak bisa dikecualikan**; semua G2 masuk laporan |
| **G3** Retur / potong tagihan | Selisih penerimaan di atas toleransi | Kepala SPPG | `propose_return` | Pesan ke pemasok terkirim setelah disetujui |
| **G4** Bayar pemasok | Invoice sudah cocok 3 arah | Kepala SPPG **dan** Mitra | `schedule_payment` | 2 penyetuju berbeda; rekening berubah = selalu ditolak |
| **G5** Kunci laporan | Akhir periode | Kepala SPPG | mengunci `draft_period_report` | Data periode read-only setelah kunci |

Berlaku untuk semuanya: `payloadHash = sha256(canonicalJson(payload))`, kedaluwarsa 12 jam, pembuat ≠ penyetuju, sekali pakai (`CONSUMED`). **G1, G2, G4 tidak boleh dipotong dari scope** (`PRD.md` §11).

## 7. State machine

### 7.1 AgentRun

```mermaid
stateDiagram-v2
  [*] --> PLANNING
  PLANNING --> RUNNING: rencana valid
  PLANNING --> FAILED: rencana gagal validasi Zod 2x
  RUNNING --> WAITING_APPROVAL: request_approval
  WAITING_APPROVAL --> RESUMABLE: approved atau rejected
  WAITING_APPROVAL --> EXPIRED: lewat 12 jam
  RESUMABLE --> RUNNING: client membuka stream
  RUNNING --> COMPLETED: tujuan tercapai
  RUNNING --> FAILED: error tak terpulihkan
  RUNNING --> STOPPED: batas 40 call atau 5 menit
  COMPLETED --> [*]
  FAILED --> [*]
  STOPPED --> [*]
  EXPIRED --> [*]
```

State hidup di Postgres, bukan di memori: run boleh berhenti berjam-jam menunggu approval lalu lanjut (`ARCHITECTURE.md` §1 poin 4). Cloud Run request-based tidak menjamin proses yang sama masih hidup.

### 7.2 Approval

```mermaid
stateDiagram-v2
  [*] --> PENDING: request_approval, payloadHash + expiresAt
  PENDING --> APPROVED: keputusan setuju, hash cocok, maker != checker
  PENDING --> REJECTED: keputusan tolak, alasan wajib
  PENDING --> EXPIRED: lewat expiresAt
  APPROVED --> CONSUMED: tool eksternal dieksekusi
  REJECTED --> [*]
  EXPIRED --> [*]
  CONSUMED --> [*]
```

G4 tetap `PENDING` sampai **dua penyetuju berbeda** (`KEPALA_SPPG` + `MITRA`) memberi keputusan setuju. Keputusan pertama dicatat tanpa memindahkan state.

### 7.3 PurchaseOrder

```mermaid
stateDiagram-v2
  [*] --> DRAFT: create_po_drafts
  DRAFT --> PENDING_APPROVAL: request_approval G1
  PENDING_APPROVAL --> DRAFT: ditolak, agen susun ulang maks 2x
  PENDING_APPROVAL --> APPROVED: G1 disetujui
  APPROVED --> SENT: send_purchase_orders lewat outbox
  SENT --> PARTIALLY_RECEIVED: sebagian barang diterima
  SENT --> RECEIVED: barang lengkap
  PARTIALLY_RECEIVED --> RECEIVED: sisa diterima
  PARTIALLY_RECEIVED --> CLOSED_SHORT: G3 potong tagihan disetujui
  RECEIVED --> INVOICED: invoice masuk
  CLOSED_SHORT --> INVOICED
  INVOICED --> MATCHED: cocok 3 arah
  MATCHED --> PAID: G4 disetujui, pembayaran terjadwal
  DRAFT --> CANCELLED: dibatalkan sebelum dikirim
  PAID --> [*]
  CANCELLED --> [*]
```

PO yang sudah `SENT` tidak pernah kembali ke `DRAFT`: koreksi lewat G3, bukan lewat edit.

## 8. Titik penegakan persetujuan

Urutan wajib di executor untuk **setiap** tool call (`BACKEND.md` §5):

```mermaid
flowchart TD
  A["LLM functionCall"] --> B{"Tool ada di registry<br/>dan diizinkan di fase ini?"}
  B -- tidak --> B1["TOOL_NOT_ALLOWED"]
  B -- ya --> C{"Argumen lolos Zod?"}
  C -- tidak --> C1["error terstruktur ke LLM<br/>maks 2x per langkah"]
  C -- ya --> D{"Tool kelas eksternal?"}
  D -- tidak --> H["jalankan handler dalam transaksi"]
  D -- ya --> E{"approvalId APPROVED,<br/>belum CONSUMED,<br/>belum kedaluwarsa?"}
  E -- tidak --> E1["403 / 409 / 410"]
  E -- ya --> F{"sha256(canonicalJson(payload saat ini))<br/>== approval.payloadHash?"}
  F -- tidak --> F1["422 APPROVAL_HASH_MISMATCH"]
  F -- ya --> G{"Gerbang cocok dengan tool?<br/>G1 send PO · G3 return · G4 payment"}
  G -- tidak --> G1x["TOOL_NOT_ALLOWED"]
  G -- ya --> H
  H --> I["aksi luar: insert OutboxMessage<br/>idempotencyKey = approvalId:tool"]
  I --> J["Approval CONSUMED"]
  J --> K["AgentStep + AuditEvent"]
  K --> L["hasil ringkas ke orchestrator"]
```

Penegakan ada di **satu tempat**, di backend. Prompt dan UI boleh salah; executor tidak boleh.

## 9. Fase dan tool yang dideklarasikan

Fase menentukan daftar tool yang **dikirim ke model**. Tool di luar fase tidak dideklarasikan sama sekali, bukan sekadar ditolak (`AI_AGENT.md` §3).

| Fase | Tool yang dideklarasikan | Gerbang yang mungkin muncul |
|---|---|---|
| `PLAN` | `get_menu_plan`, `compute_requirements`, `get_inventory`, `request_approval` | – |
| `SOURCE` | 1–12 kecuali tool eksternal eksekusi | G2 |
| `EXECUTE` | `send_purchase_orders`, `request_approval` | G1 |
| `SETTLE` | `check_compliance`, `propose_return`, `match_invoice`, `schedule_payment`, `request_approval` | G3, G4 |
| `CLOSE` | `draft_period_report`, `request_approval` | G5 |

## 10. Perbedaan dengan dokumen acuan

| Hal | `ARCHITECTURE.md` | Di sini | Alasan |
|---|---|---|---|
| State `PurchaseOrder` | tidak dirinci | §7.3 | Diminta KAN-7; diturunkan dari alur `PRD.md` §5 F4 dan gerbang G1/G3/G4, tanpa state baru di luar itu |
| `AgentRun` `PLANNING --> FAILED` | tidak digambar | §7.1 | Rencana yang gagal validasi Zod 2x harus punya akhir yang jelas |
| Lint rule arah layer | `import/no-restricted-paths` | `import-x/no-restricted-paths` | `eslint-plugin-import@2.32.0` belum mendukung ESLint 10; `eslint-plugin-import-x` fork drop-in. Lihat `PLAN.md` asumsi A-1 |

Tidak ada perbedaan lain. Bila dokumen ini dan `ARCHITECTURE.md` bertentangan, **`ARCHITECTURE.md` yang berlaku**.
