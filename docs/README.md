# DapurJaga — Paket Dokumen Proyek

> Agen AI pengadaan bahan pangan untuk satu dapur SPPG program Makan Bergizi Gratis. Agen merencanakan dan mengerjakan; manusia menyetujui setiap aksi uang.
> Tech League 2026 GDGoC IPB · Software Development · Submit 6 Jan 2027 23.59 WIB

Ini adalah **dokumen internal tim** (folder `docs/` di repo). README publik repo untuk juri ada di T-66 dan wajib memuat 9 bagian (lihat GUIDEBOOK_CHECKLIST.md §4).

## Peta dokumen

| File | Isi | Pembaca utama |
|---|---|---|
| [PRD.md](PRD.md) | Masalah, persona, fitur F1–F5, gerbang G1–G5, aturan R1–R10, user story, KPI, milestone, keputusan terbuka | Semua |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Prinsip, diagram sistem, layer, alur agen + approval, state machine | Semua dev |
| [DECISIONS.md](DECISIONS.md) | ADR-001..007 (termasuk ADR-004 dispatcher yang **masih terbuka**) | Semua dev |
| [BACKEND.md](BACKEND.md) | Struktur NestJS, konvensi API, endpoint, tool executor, outbox | Valeant, Abiyi |
| [FRONTEND.md](FRONTEND.md) | Route, struktur Next.js, panel langkah agen (SSE), kartu approval | Jonathan |
| [AI_AGENT.md](AI_AGENT.md) | Loop agen, 18 tool, prompt, guardrail, mode live/replay/manual, evaluasi | Abiyi, Valeant |
| [DATA.md](DATA.md) | Model data, konvensi uang/waktu, ERD, seed sintetis, skenario gangguan | Valeant, Abiyi |
| [INFRA.md](INFRA.md) | Cloud Run, Neon, Vercel, env var, Docker, CI/CD, kalender ops, runbook | Valeant, Jonathan |
| [SECURITY.md](SECURITY.md) | Ancaman dan kontrol, auth, aturan wajib, insiden | Semua dev |
| [CLEAN_CODE.md](CLEAN_CODE.md) | Aturan TypeScript, penamaan, fungsi, error, tooling, checklist review | Semua dev |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Branch, commit, PR, CODEOWNERS, DoD, ritme | Semua |
| [TESTING.md](TESTING.md) | Piramida test, kasus wajib aturan/gerbang/agen, QA demo | Semua dev |
| [SMOKE_INJECTION.md](SMOKE_INJECTION.md) | Demo prompt injection untuk juri: langkah dan apa yang harus dilihat | Semua |
| [GUIDEBOOK_CHECKLIST.md](GUIDEBOOK_CHECKLIST.md) | Semua syarat lomba dalam bentuk checklist | Rasthy Dian, ketua |
| [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) | Library langsung dan lisensinya, hasil `pnpm licenses:list` | Semua |

## Fakta cepat

- **Pengguna utama:** Rina (Pengawas Keuangan). Penyetuju: Dimas (Kepala SPPG), Mitra (G4). Semua fiktif.
- **Stack:** pnpm monorepo · NestJS 12 + Prisma 7 + Postgres (Neon) · Next.js 16 + Tailwind 4 + shadcn · Gemini via `@google/genai` · Cloud Run + Vercel.
- **Gerbang manusia:** G1 kirim PO · G2 pengecualian harga · G3 selisih penerimaan · G4 bayar (2 penyetuju) · G5 tutup periode.
- **Tidak boleh dipotong:** G1, G2, G4. Urutan potong jika waktu habis: multi-SPPG → foto nota → G3 → G5.
- **Checkpoint:** CP1 22 Des · CP2 27 Des · CP3 31 Des · freeze 3 Jan · submit 6 Jan.

## Keputusan yang masih terbuka

| ID | Topik | Tempat |
|---|---|---|
| OD-1 | Dispatcher: outbox Postgres in-request vs Redis + BullMQ (putuskan sebelum CP1) | DECISIONS.md ADR-004 |
| OD-2 | Billing Gemini (perlu kartu, ±$25) | PRD.md §14 |
| OD-3 | Nama: DapurJaga vs JagaDapur | PRD.md §14 |
| OD-4 | Tempat parameter aturan (`RuleConfig`) | DATA.md §3 |
| OD-5 | Verifikasi asumsi juknis/gramasi (T-37) | PRD.md §14 |

## Konvensi dokumen

- **[Asumsi]** = belum diverifikasi ke sumber resmi. **[Usulan]** = saran, belum disepakati tim.
- Kode `T-xx` = Task Board di sheet tim; `RIZ-xxx` = issue Linear.
- Ubah dokumen lewat PR seperti kode; kalau kontrak API/skema berubah, update dokumen di PR yang sama.
- Semua contoh data **sintetis**. Jangan tambahkan secret, nomor HP, atau data pribadi asli: repo akan publik.
