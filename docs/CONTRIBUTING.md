# Cara kerja tim (Git, PR, review)

## 1. Branch

- `main` = selalu bisa deploy; diproteksi (wajib PR, CI hijau, 1 review).
- Branch kerja: `<tipe>/KAN-<nomor>-<slug>`, contoh `feat/KAN-8-monorepo-ci`. Nomor diambil dari board Jira (`KAN-xx`); kalau task juga punya issue Linear, nomor `RIZ-xxx` ditulis di footer commit.
- Umur branch ≤ 2 hari; rebase dari `main` sebelum PR.

## 2. Commit (Conventional Commits)

`<tipe>(<scope>): <ringkas, imperatif>` + footer `Refs: KAN-8` (tambahkan `RIZ-xxx` bila issue Linear-nya ada).

| Tipe | Untuk |
|---|---|
| `feat` | fitur baru |
| `fix` | perbaikan bug |
| `refactor` | ubah struktur tanpa ubah perilaku |
| `test` | tambah/ubah test |
| `docs` | dokumentasi |
| `chore` / `ci` / `build` | tooling, pipeline |

Scope: `api`, `web`, `shared`, `agent`, `db`, `infra`, `docs`.
Commit yang dibantu AI tetap ditulis dan direview manusia; daftar alat AI dicatat untuk deklarasi (T-73).

## 3. Pull request

- Kecil: target ≤ 400 baris diff (di luar lockfile/migrasi).
- Judul mengikuti format commit; deskripsi pakai template:

```
## Apa
## Kenapa (link RIZ-xxx / T-xx)
## Cara uji
## Screenshot (jika UI)
## Checklist
- [ ] CI hijau
- [ ] Test untuk logika baru
- [ ] Tidak ada secret / data pribadi
- [ ] Migrasi disertakan (jika skema berubah)
- [ ] Docs diperbarui (jika kontrak berubah)
```

- **Squash merge**; hapus branch setelah merge.
- Review ≤ 24 jam; reviewer fokus ke kebenaran, keamanan gerbang, dan keterbacaan.

## 4. Kepemilikan (CODEOWNERS **[Usulan]**)

| Path | Pemilik | Reviewer cadangan |
|---|---|---|
| `apps/api/**`, `prisma/**`, infra | Valeant | Abiyi |
| `apps/api/src/agent/**`, seed, prompt | Abiyi | Valeant |
| `apps/web/**` | Jonathan | Rasthy Dian |
| `docs/**`, README, materi | Rasthy Dian | Jonathan |

## 5. Definition of Done

1. Kriteria penerimaan di PRD/issue terpenuhi.
2. CI hijau (lint, typecheck, test, build).
3. Ter-deploy dan dicek di URL live.
4. AuditEvent tercatat untuk aksi penting.
5. Issue Linear dipindah ke Done dengan link PR.

## 6. Ritme

- Sinkron harian singkat (apa kemarin, hari ini, terhambat).
- Checkpoint: CP1 22 Des 19.30, CP2 27 Des 19.30, CP3 31 Des 16.00 → demo dari URL live.
- Setelah **freeze 3 Jan**: hanya `fix` yang disetujui tim. Setelah **submit 6 Jan**: tidak ada commit ke `main` sampai pengumuman.
- Sumber tugas: board Jira (`KAN-xx`), Linear proyek DapurJaga (RIZ-207..RIZ-253), dan Task Board di sheet tim. Pemetaan `T-xx` → `KAN-xx` → `RIZ-xxx` belum lengkap; selama belum lengkap, kunci Jira yang dipakai di branch dan commit.
