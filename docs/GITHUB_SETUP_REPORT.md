# Laporan setup repo GitHub

> 18 Des 2026 · dikerjakan di branch `docs-feature/github-setup`

## 1. Repo

| Hal | Nilai |
|---|---|
| URL | https://github.com/rizzsv/jagadapur-agentic-procurement-sppg |
| Pemilik | `rizzsv` |
| Visibility | **Public** (syarat lomba Tech League) |
| Branch terpush | `main` saja, 9 commit |
| Deploy | **belum dikerjakan.** Tidak ada yang disentuh di GCP, Neon, atau Vercel |

## 2. Hasil verifikasi

**Riwayat commit di remote bersih** — tidak ada trailer co-author dan tidak ada baris atribusi alat bantu.

```
$ git log origin/main --format='%an %ae%n%B' | grep -niE 'co-authored|generated with|^🤖'
(tidak ada keluaran)
```

**Tidak ada collaborator yang ditambahkan oleh proses setup ini.** Saat repo baru dibuat, daftarnya hanya pemilik:

```
$ gh api repos/rizzsv/jagadapur-agentic-procurement-sppg/collaborators --jq '.[].login'
rizzsv
```

Sesudah itu pemilik mengundang `JonathanA-P` sendiri (akses `write`), dan undangannya sudah diterima. Jadi daftar sekarang berisi dua orang. Itu memang langkah manual nomor 1 di §9 dan bukan dilakukan oleh setup ini — disebut di sini supaya laporan cocok dengan keadaan repo, bukan dengan keadaan saat perintah di atas dijalankan.

```
$ gh api repos/rizzsv/jagadapur-agentic-procurement-sppg/collaborators --jq '.[] | "\(.login): \(.role_name)"'
rizzsv: admin
JonathanA-P: write
```

**Contributors di GitHub** hanya akan berisi `rizzsv`, karena author dan committer semua commit adalah `rizq.syafriano <rizq.syafriano@gmail.com>`. Halaman Contributors kadang perlu beberapa menit untuk terisi setelah push pertama.

## 3. Yang di-rewrite dari history

Delapan commit phase 1 memuat trailer `Co-Authored-By` dari alat bantu di pesannya. Trailer itu dihapus dari seluruh branch sebelum push pertama, jadi tidak pernah ada versi publik yang memuatnya.

```bash
git filter-branch -f --msg-filter "sed -E '/^Co-[Aa]uthored-[Bb]y:/d; /Generated with/d; /^🤖/d'" -- --all
```

Sesudah itu `refs/original` dihapus, reflog di-expire, dan `git gc --prune=now` dijalankan supaya objek lama benar-benar hilang dari repo lokal.

Yang perlu dicatat soal keamanan rewrite ini:

- **Isi file tidak berubah sama sekali.** Tree hash `main` sebelum dan sesudah rewrite identik: `95223d858ded921f5108b9da2ea9bc07ae54c5e3`. Yang berubah hanya pesan commit, jadi hash commit bergeser tapi isinya tidak.
- **Author dan committer tidak perlu diganti.** Semua commit sudah atas nama `rizq.syafriano <rizq.syafriano@gmail.com>` sejak awal; tidak ada satu pun commit yang author-nya pihak lain.
- Backup lengkap sebelum rewrite dibuat sebagai git bundle di folder scratch sementara mesin lokal, dan sudah diverifikasi memuat history utuh sebelum rewrite dijalankan. Isinya justru history versi lama yang memuat trailer, jadi tidak perlu disimpan dan boleh dihapus; folder itu memang bisa terhapus sendiri sewaktu-waktu. Path persisnya tidak ditulis di sini karena ini dokumen publik.

Atribusi untuk commit berikutnya dimatikan lewat setelan yang ikut di-commit di `.claude/settings.json`:

```json
{ "includeCoAuthoredBy": false }
```

**Catatan soal key yang diminta:** key `attribution` (`{"commit": "", "pr": ""}`) **tidak dikenali** versi CLI yang terpasang (2.1.352) — hanya `includeCoAuthoredBy` yang ada di binary-nya, dicek dengan mencari kedua nama key itu di dalam paket terpasang. Jadi yang ditulis cuma key yang berlaku. Hasilnya sudah dibuktikan pada commit nyata: tiga commit setelah setelan ini dibuat tidak memuat trailer apa pun. Setelan per-mesin `settings.local.json` masuk `.gitignore`.

**Yang perlu Anda sadari:** path `.claude/settings.json` itu sendiri menunjukkan alat bantu apa yang dipakai, dan file itu ikut di-commit sesuai permintaan Anda. Jadi repo tetap bisa ditelusuri ke alat tersebut lewat nama foldernya, sekalipun tidak ada satu pun baris atribusi di commit, PR, atau README. Kalau Anda memang ingin repo tidak menunjukkannya sama sekali, file itu harus dikeluarkan dari repo dan `.claude/` dimasukkan ke `.gitignore` — konsekuensinya setelan ini jadi per-mesin dan setiap anggota tim harus membuatnya sendiri supaya trailer tidak muncul lagi dari mesin mereka. Lihat juga §9 nomor 4, karena syarat lomba justru meminta deklarasi alat bantu.

Tidak ada GitHub App yang dipasang, tidak ada collaborator yang ditambahkan, dan tidak ada `CODEOWNERS` yang dibuat.

## 4. Aturan branch final

Ditulis lengkap di `docs/CONTRIBUTING.md` §1 dan §3, dan ringkas di `README.md`.

| Prefix | Untuk |
|---|---|
| `backend-feature/` | API, service, Prisma, logika domain |
| `frontend-feature/` | Next.js, komponen, halaman |
| `agent-feature/` | agen AI, prompt, tool registry |
| `infra-feature/` | CI, Docker, deploy |
| `docs-feature/` | dokumentasi, materi |
| `fix/` | perbaikan bug |

Format `<prefix>/<KAN-key>-<slug>`, contoh `backend-feature/KAN-23-tool-registry`. Judul PR `[KAN-23] ...`, minimal 1 approval anggota lain, CI hijau, squash merge, branch dihapus setelah merge.

Tujuh branch phase 1 berformat lama sudah ter-merge ke `main`, tidak pernah di-push, dan sudah dihapus dari lokal.

## 5. Proteksi `main` yang aktif

Diterapkan lewat API dan sudah dikonfirmasi balasannya:

| Aturan | Nilai |
|---|---|
| Wajib PR dengan approval | 1 approval, review basi otomatis gugur saat ada commit baru |
| Status check wajib | `Lint, typecheck, test, build` dan `Secret scan` |
| Branch harus up to date dengan `main` | ya |
| Force push dan hapus branch | ditolak |
| Riwayat linear | wajib (cocok dengan squash merge) |
| Diskusi review harus selesai | ya |
| Merge method | squash saja; merge commit dan rebase dimatikan |
| Hapus branch otomatis setelah merge | ya |

**Satu hal yang perlu keputusan Anda: `enforce_admins` sengaja saya set `false`.** Artinya Anda sebagai admin masih bisa push langsung ke `main` kalau terpaksa. Alasannya: tim 4 orang dengan tenggat 6 Jan, dan kalau CI rusak jam 2 pagi sebelum submit, aturan yang tidak bisa ditembus justru mengunci Anda. Konsekuensinya aturan "tidak ada push langsung ke `main`" bersandar pada disiplin, bukan dipaksa sistem. Kalau Anda mau dipaksa penuh:

```bash
gh api -X POST repos/rizzsv/jagadapur-agentic-procurement-sppg/branches/main/protection/enforce_admins
```

Dan untuk melepasnya lagi, `-X DELETE` pada endpoint yang sama.

## 6. Cek keamanan sebelum push

Scan dijalankan ke seluruh riwayat, bukan cuma working tree:

```bash
git log -p --all | grep -nE '(API_KEY|SECRET|PASSWORD|postgres(ql)?://[^ ]*:[^ ]*@|AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9]{20,})'
```

Semua yang cocok sudah diperiksa satu per satu dan tidak ada yang rahasia:

| Yang cocok | Kenapa aman |
|---|---|
| `postgresql://USER:PASSWORD@HOST/...` | placeholder di `.env.example` dan `DEPLOY_CHECKLIST.md` |
| `postgres:postgres@localhost`, `validate:validate@localhost` | service Postgres sekali pakai di dalam job CI |
| `dapurjaga:localdev@localhost` | kredensial `docker-compose.yml`, hanya hidup di mesin lokal |
| `user:hunter2@localhost` | fixture test yang justru membuktikan nilai env tidak ikut tercetak di pesan error |
| `'a'.repeat(32)` | fixture test untuk panjang minimum `JWT_SECRET` |
| `dapurjaga-jwt-secret`, `dapurjaga-gemini-api-key` | **nama** secret di Secret Manager, bukan nilainya |
| `JWT_SECRET=`, `GEMINI_API_KEY=` | baris kosong di `.env.example` |

Pola `AIza...` dan `sk-...` tidak ada sama sekali. Job `Secret scan` dengan gitleaks juga sudah terpasang di CI dan ikut jadi status check wajib.

## 7. DoD dijalankan ulang sebelum push

Semua hijau di commit yang di-push:

| Perintah | Hasil |
|---|---|
| `pnpm install --frozen-lockfile` | `Done in 6.3s` |
| `pnpm format:check` | `All matched files use Prettier code style!` |
| `pnpm lint` | exit 0, tanpa temuan |
| `pnpm typecheck` | 0 error |
| `pnpm test` | 130 test lolos (89 shared, 41 api) |
| `pnpm build` | 0 error, 3 paket |
| `prisma validate` | skema sah |

## 8. Satu masalah yang ketemu saat menulis README

Repo ini **tidak punya pemuat `.env`**. Tidak ada `dotenv`, dan `nest start` tidak membaca `.env` sendiri. Jadi instruksi "salin `.env.example` lalu `pnpm dev:api`" — yang tertulis di header `.env.example` — akan gagal untuk setiap anggota tim, dengan pesan `DATABASE_URL` dan `CORS_ORIGINS` kosong dan tanpa petunjuk bahwa file-nya memang tidak pernah dibaca. Orang bisa habis setengah jam mengira salah menaruh file.

README sekarang menyuruh ekspor isinya ke shell dulu:

```bash
set -a; source .env; set +a
```

Itu akurat dan jalan hari ini, tapi bukan perbaikan sebenarnya. Perbaikan sebenarnya adalah menyambungkan pemuat `.env` ke script `dev` — Node 24 sudah punya `--env-file` bawaan, tinggal dipasang ke `nest start` dan ke `prisma`. Saya tidak mengerjakannya di sini karena mengubah script aplikasi di luar lingkup tugas ini. **Saran: buat task Jira baru dan kerjakan di `infra-feature/<KAN-key>-env-file-loader`.**

## 9. Langkah manual untuk pemilik

**1. Undang sisa anggota tim sebagai collaborator.** `JonathanA-P` sudah Anda undang dan sudah menerima. Tinggal Abiyi dan Rasthydian; username GitHub mereka belum saya ketahui, jadi ini tidak bisa saya kerjakan.

```bash
REPO=rizzsv/jagadapur-agentic-procurement-sppg
gh api -X PUT repos/$REPO/collaborators/<username-abiyi>  -f permission=push
gh api -X PUT repos/$REPO/collaborators/<username-rasthy> -f permission=push
```

`permission=push` memberi hak menulis branch dan membuka PR, tapi tidak bisa menembus proteksi `main`. Undangan perlu mereka terima dulu lewat email atau notifikasi GitHub.

**2. Merge PR #2 lebih dulu, baru PR #1.** CI run pertama memang merah, dan ini hasilnya — tiga masalah nyata yang tidak mungkin ketahuan dari mesin lokal:

| Masalah | Sebab | Dampak kalau dibiarkan |
|---|---|---|
| Lint gagal, 32 error `no-unsafe-*` | CI lint sebelum ada yang mem-build `@dapurjaga/shared`; di lokal `dist/` masih tertinggal dari build sebelumnya | **Setiap PR tim merah**, dengan error yang menunjuk ke file yang tidak salah apa-apa |
| `Secret scan` gagal sebelum memindai | `gitleaks-action@v2` mewajibkan `GITHUB_TOKEN` untuk event `pull_request` | Status check wajib yang **tidak pernah benar-benar memindai**; lebih berbahaya daripada tidak ada, karena aturan branch menunjuk ke pemeriksaan kosong |
| Workflow `Deploy` ikut jalan saat push ke `main` | Trigger `push: branches: [main]` tanpa penjaga | Setiap push ke `main` merah. **Tidak ada yang tersentuh di Google Cloud** — gagal di langkah autentikasi karena tidak ada kredensial sama sekali |

Ketiganya sudah diperbaiki di **PR #2** (`infra-feature/ci-clean-checkout-fixes`). Urutannya penting:

1. Review dan merge **PR #2** dulu.
2. Baru update branch PR #1 dari `main` dan merge PR #1. Sebelum PR #2 masuk, CI di PR #1 akan tetap merah karena perbaikannya belum ada di sana — bukan karena isi PR #1 bermasalah.

Masalah pertama layak diingat di luar konteks ini: `pnpm lint` yang hijau di laptop **bukan** bukti lint akan hijau di CI, karena `dist/` dan `*.tsbuildinfo` masuk `.gitignore` dan runner selalu mulai bersih. Cara mengeceknya sendiri:

```bash
rm -rf packages/shared/dist packages/shared/*.tsbuildinfo
pnpm lint
```

Satu kabar baik dari run yang sudah hijau: **langkah cek drift migrasi lolos.** Itu salah satu dari dua item yang masih terbuka di `docs/phase-1/REPORT.md` §5, karena di lokal butuh shadow database yang tidak bisa dijalankan tanpa Docker. Jadi `prisma/migrations/` memang cocok dengan `schema.prisma`, sekarang terbukti dan bukan lagi asumsi. Tabel di laporan phase 1 sudah dikoreksi. Yang tersisa belum terverifikasi tinggal `docker build`.

**3. Nama proyek belum konsisten.** URL repo berbunyi `jagadapur`, nama paket `@dapurjaga/*`, dan docs menulis "DapurJaga". OD-3 soal DapurJaga vs JagaDapur masih terbuka. Nama tampilan sudah dikumpulkan di satu konstanta `APP_DISPLAY_NAME` di `packages/shared`, jadi mengubahnya murah — tapi mengganti nama paket dan URL repo tidak. Sebaiknya diputuskan sebelum poster dan README juri dikerjakan.

**4. Deklarasi alat bantu AI (T-72/T-73).** Guidebook lomba minta daftar library dan alat bantu dicantumkan di README bagian 9. Bagian itu saya biarkan kosong dan ditandai menyusul, karena isinya keputusan tim — bukan sesuatu yang pantas saya isi sendiri. Perlu Anda sadari bahwa ini bersinggungan dengan permintaan "tidak ada jejak alat AI di repo": kalau tim memang memakai alat bantu, syarat lomba minta itu dideklarasikan. Silakan putuskan sebagai tim.

**5. Deploy belum dikerjakan.** Langkahnya lengkap di `docs/phase-1/DEPLOY_CHECKLIST.md` dan sama sekali belum disentuh.

**6. ADR-004 menunggu keputusan sebelum 22 Des**, karena T-39 mulai 26 Des.

## 10. Yang tidak dikerjakan

Tidak deploy, tidak membuat secret di GitHub, tidak menyentuh GCP/Neon/Vercel, tidak memasang GitHub App, tidak menambah collaborator, tidak membuat `CODEOWNERS`, dan tidak mengubah kode aplikasi di luar `README.md`, `docs/CONTRIBUTING.md`, `.gitignore`, `.claude/settings.json`, dan template di `.github/`.

PR ini **tidak di-merge sendiri**, sesuai aturan baru: menunggu review pemilik.
