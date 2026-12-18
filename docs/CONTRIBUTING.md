# Cara kerja tim (Git, PR, review)

## 1. Branch

- `main` = selalu bisa di-build dan di-deploy. **Hanya diisi lewat PR.** Tidak ada push langsung ke `main` setelah push awal repo.
- Satu fitur satu branch, selalu dicabang dari `main`. Prefix mengikuti area kerja:

| Prefix | Untuk |
|---|---|
| `backend-feature/` | API, service, Prisma, logika domain |
| `frontend-feature/` | Next.js, komponen, halaman |
| `agent-feature/` | agen AI, prompt, tool registry |
| `infra-feature/` | CI, Docker, deploy, konfigurasi cloud |
| `docs-feature/` | dokumentasi, materi, laporan |
| `fix/` | perbaikan bug di area mana pun |

- Format: `<prefix>/<KAN-key>-<slug>`, contoh `backend-feature/KAN-23-tool-registry`.
- Slug huruf kecil, kata dipisah `-`. `KAN-key` **wajib** kalau task-nya ada di board Jira; kalau task-nya tidak ada di Jira, tulis slug saja.
- Umur branch ≤ 2 hari; rebase dari `main` sebelum PR.

> Commit phase 1 (KAN-7 sampai KAN-11) dibuat sebelum aturan ini ada dan memakai format lama `<tipe>/KAN-<nomor>-<slug>`. Branch-nya sudah ter-merge ke `main` dan tidak di-push. Aturan di atas berlaku untuk semua branch baru.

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
- Judul: `[KAN-23] ringkas, imperatif`. Kalau tidak ada task Jira-nya, judul mengikuti format commit.
- **Minimal 1 approval dari anggota lain** dan CI hijau sebelum merge. Tidak merge PR sendiri.
- Deskripsi memakai `.github/pull_request_template.md`, yang terisi otomatis saat PR dibuat:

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
