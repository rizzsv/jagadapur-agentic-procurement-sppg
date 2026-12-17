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
4. Aturan gagal + alasan agen (G2) / selisih per baris (G3) / rekening tujuan & status cocok (G4).
5. Sidik hash pendek (8 karakter) + waktu kedaluwarsa.
6. Tombol **Setujui** dan **Tolak** (tolak wajib alasan). Konfirmasi sekali lagi untuk G4.

Kirim `payloadHash` yang ditampilkan bersama keputusan.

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
