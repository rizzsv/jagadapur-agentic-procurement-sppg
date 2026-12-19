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

## ADR-004 Dispatcher aksi eksternal — **Jalur B dipilih**
- **Status:** Diterima. Jalur B (Outbox + Redis Upstash + BullMQ) dipilih Valeant, 19 Des 2026; menutup OD-1. Tim perlu dikabari sebelum CP1 (22 Des). Upstash `jagadapur` (free, ap-southeast-1, eviction off) dan Neon `jagadapur` (Postgres 17, ap-southeast-1) sudah dibuat 19 Des.
- **Yang sama di kedua jalur:** tabel `OutboxMessage` (model ke-18), `idempotencyKey` unik, aksi eksternal hanya lewat outbox, tombol "Kirim ulang" untuk yang gagal.

| | Jalur A: Outbox Postgres in-request | Jalur B: Outbox + Redis (Upstash) + BullMQ **(dipilih)** |
|---|---|---|
| Cara kirim | Executor insert outbox lalu langsung dispatch di request yang sama (`SELECT … FOR UPDATE SKIP LOCKED`) | Executor insert outbox; worker BullMQ mengambil dan mengirim |
| Cocok dengan Cloud Run request-based | Ya, CPU ada selama request | Tidak; worker tidur tanpa request. Butuh CPU always-on/min instance atau service worker terpisah |
| Biaya | $0 | Upstash: BullMQ polling terus, free 500K cmd/bln bisa habis; disarankan Fixed $10/bln |
| Komponen | 1 DB | DB + Redis + worker |
| Retry otomatis | Manual (tombol) + retry saat request berikutnya | Bawaan BullMQ (backoff) |
| Cerita ke juri | "Transactional outbox, idempotent" | "Queue + worker" (lebih familiar) |
| Dampak task | T-21 lewati Upstash; T-39 hapus BullMQ | T-21, T-39 tetap; tambah setting Cloud Run CPU always allocated |

- **Konsekuensi (B):** T-21 dan T-39 tetap. Anggarkan Upstash Fixed bila kuota free habis + Cloud Run CPU always-on/min instance di jendela demo, uji worker setelah idle. `OutboxMessage` tetap dipakai.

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

## ADR-008 Parameter aturan sebagai `RuleConfig` berversi
- **Status:** Diterima (19 Des 2026, Valeant). Menutup OD-4. Mengganti catatan usulan di `DATA.md` §3.
- **Konteks:** T-26 minta "aturan berubah = ganti data, bukan kode". Batas pangsa 20%, target lokal 50%, toleransi nota 2%, porsi maks 3.000, anggaran per porsi, daftar R4 dan R9 tersebar sebagai angka di kepala tim dan belum punya tempat. Empat di antaranya **[Asumsi]** dan menunggu OD-5, jadi angkanya pasti berubah sebelum demo. Mesin aturan R1–R10 (T-29) dan solver pemasok (T-31) membaca parameter ini, jadi kontrak bacanya harus stabil lebih dulu.
- **Keputusan:**
  1. Model `RuleConfig { id, version @unique, effectiveFrom, params Json, note, createdAt }`, **append-only**: tidak ada UPDATE dan DELETE. Perubahan = baris versi baru.
  2. `params` divalidasi **Zod setiap kali dibaca**. Tidak sah = `RULE_PARAMS_INVALID` yang menyebut nomor versi; tidak ada default diam-diam.
  3. `AgentRun.ruleConfigVersion Int` (relasi ke `RuleConfig.version`), **dikunci saat run mulai**. Run yang sedang jalan tetap memakai versinya walau ada versi baru.
  4. **Versi aktif** = versi tertinggi dengan `effectiveFrom <= now`. Versi bertanggal masa depan diabaikan.
  5. Perubahan aturan di MVP hanya lewat **seed/migrasi**. Tidak ada endpoint tulis, tidak ada halaman admin. Satu endpoint baca: `GET /api/v1/rules/active`.
  6. HET/HAP **tetap di `ReferencePrice`** (per komoditas, zona, berlaku sejak), tidak dipindah: itu angka publik bersumber, bukan parameter yang tim setel.
  7. Uang = `BigInt` rupiah, disimpan di JSON sebagai string. Persen = desimal (maksimal 4 desimal, presisi 1 basis poin). Tidak ada `float` untuk uang.
- **Konsekuensi:**
  - + Angka [Asumsi] OD-5 diganti dengan menambah versi 2 di seed, tanpa menyentuh kode aturan, dan laporan lama tetap bisa dijelaskan dengan angka yang dipakai saat itu.
  - + Setiap run bisa ditelusuri ke parameter persis yang menilainya; itu bagian cerita audit ke juri.
  - − Satu pembacaan DB tambahan di awal run, dan setiap baris `RuleConfig` yang salah ketik menghentikan run alih-alih berjalan dengan angka tebakan. Itu memang yang diinginkan.
  - − Tanpa halaman admin, mengubah aturan saat demo berarti seed ulang. Diterima untuk MVP; halaman admin adalah pekerjaan setelah freeze.
