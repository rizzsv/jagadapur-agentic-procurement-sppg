# Catatan keputusan (ADR) DapurJaga

> Format: konteks → keputusan → konsekuensi. Keputusan baru = tambah ADR baru, jangan edit yang lama (ubah status jadi "Diganti oleh ADR-xxx").

## ADR-001 Modular monolith dalam monorepo pnpm
- **Status:** Diterima (17 Des 2026)
- **Konteks:** 4 orang, 3 minggu, juri menilai code ownership.
- **Keputusan:** `apps/api` (NestJS 12), `apps/web` (Next.js 16), `packages/shared` (Zod + tipe). Satu backend deployable, modul per domain.
- **Konsekuensi:** + skema dipakai bersama, satu CI. − Satu image backend harus menampung mock services.

## ADR-002 Orkestrator agen buatan sendiri
- **Status:** Diterima
- **Konteks:** Approval bisa menunggu berjam-jam; state harus di Postgres. ADK TS konfirmasi tool masih eksperimental; Genkit Agents API beta.
- **Keputusan:** Loop plan-act-observe sendiri + `@google/genai` 3.11.1, function calling manual (auto-execute mati).
- **Konsekuensi:** + Kontrol penuh dan mudah dijelaskan. − Tulis sendiri retry, batas, resume. Cadangan: LangGraph.js 1.8.

## ADR-003 Persetujuan terikat hash payload
- **Status:** Diterima
- **Keputusan:** `payloadHash = sha256(canonicalJson(payload))`, kunci objek diurutkan, angka uang sebagai string bigint. Approval sekali pakai, kedaluwarsa 12 jam.
- **Konsekuensi:** Agen tidak bisa mengubah PO setelah disetujui. Client wajib mengirim balik `payloadHash` yang dilihat user.

## ADR-004 Dispatcher aksi eksternal — **TERBUKA**
- **Status:** Terbuka. Sheet (Rubric & Rules), T-21, dan T-39 masih menulis Redis+BullMQ. Rekomendasi doc tech stack: outbox Postgres. **Tim yang memutuskan**, target sebelum CP1 (22 Des) karena T-39 mulai 26 Des.
- **Yang sama di kedua jalur:** tabel `OutboxMessage` (model ke-18), `idempotencyKey` unik, aksi eksternal hanya lewat outbox, tombol "Kirim ulang" untuk yang gagal.

| | Jalur A: Outbox Postgres in-request (rekomendasi) | Jalur B: Outbox + Redis (Upstash) + BullMQ |
|---|---|---|
| Cara kirim | Executor insert outbox lalu langsung dispatch di request yang sama (`SELECT … FOR UPDATE SKIP LOCKED`) | Executor insert outbox; worker BullMQ mengambil dan mengirim |
| Cocok dengan Cloud Run request-based | Ya, CPU ada selama request | Tidak; worker tidur tanpa request. Butuh CPU always-on/min instance atau service worker terpisah |
| Biaya | $0 | Upstash: BullMQ polling terus, free 500K cmd/bln bisa habis; disarankan Fixed $10/bln |
| Komponen | 1 DB | DB + Redis + worker |
| Retry otomatis | Manual (tombol) + retry saat request berikutnya | Bawaan BullMQ (backoff) |
| Cerita ke juri | "Transactional outbox, idempotent" | "Queue + worker" (lebih familiar) |
| Dampak task | T-21 lewati Upstash; T-39 hapus BullMQ | T-21, T-39 tetap; tambah setting Cloud Run CPU always allocated |

- **Konsekuensi bila A:** update Rubric & Rules, T-21, T-39, Bab D proposal. **Bila B:** anggarkan Upstash Fixed + Cloud Run CPU always-on di jendela demo, uji worker setelah idle.

## ADR-005 Realtime lewat SSE
- **Status:** Diterima
- **Keputusan:** `@Sse` NestJS; browser membaca dengan `fetch` streaming (EventSource tidak bisa header Authorization). Cadangan: polling 2 detik.
- **Konsekuensi:** Cloud Run timeout 900 detik; client auto-reconnect dengan `Last-Event-ID`.

## ADR-006 Auth demo
- **Status:** Diterima
- **Keputusan:** Akun seed (Rina, Dimas, Mitra) + tombol "Masuk sebagai …"; JWT di header `Authorization`; guard peran di NestJS. Tanpa cookie lintas domain (vercel.app ↔ run.app).
- **Konsekuensi:** Juri masuk tanpa hambatan. Bukan auth produksi; disebut sebagai batasan di Bab G.

## ADR-007 Versi dikunci
- **Status:** Diterima
- **Keputusan:** Versi pasti (tanpa `^`) di `package.json`, lockfile di-commit, `pnpm install --frozen-lockfile` di CI dan Docker. Prisma 7.10.1 (bukan tag latest = RC), TypeScript 6.0.3 (NestJS 12 schematics butuh TS 6), Node 24.15+.
