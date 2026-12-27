# Runbook deploy DapurJaga

> Untuk Valeant, pemilik akun Google Cloud, Neon, dan variable GitHub. Vercel dipegang Jonathan.
> Dari akun kosong sampai aplikasi publik, lalu mematikannya. Kerjakan berurutan.

**Tidak ada satu pun langkah di sini yang pernah dijalankan ke cloud** (per 27 Des 2026). Yang sudah diuji hanya di mesin lokal: image production, migrasi, seed, pemeriksa konfigurasi, smoke test, dan perintah `curl` di langkah 10 dan 11 (tanpa Gemini, dengan proxy yang ditirukan). Nama perintah dan flag `gcloud` diperiksa dengan `gcloud` asli tanpa login. Tanda di tiap langkah:

| Tanda | Arti |
|---|---|
| 💰 | Menimbulkan biaya |
| 🧪 | Belum pernah dicoba di cloud, dan perilakunya perlu dilihat langsung |
| ⚠️ | Tidak bisa dibatalkan |

Huruf besar seperti `GANTI_PROJECT_ID` adalah teks contoh. Jangan pernah menempel nilai rahasia ke berkas di repo, chat, atau issue: repo ini publik.

## Tanggal

| Kapan | Apa |
|---|---|
| Sebelum 3 Jan | Langkah 1–10 selesai, supaya masih ada waktu memperbaiki |
| 3 Jan | Freeze kode. Sesudahnya hanya deploy ulang commit yang sama |
| 6 Jan 23.59 WIB | Submit |
| sampai 19 Jan | Aplikasi harus tetap hidup |
| 30 Jan | Awarding. INFRA.md §5 menyarankan aplikasi tetap aktif |

## Perkiraan biaya

Server dan Gemini dirancang muat di jatah gratis: Cloud Run mati saat tidak ada orang, dan Neon ikut tidur. **Tidak ada yang otomatis berhenti di batas gratis Cloud Run.** Lewat dari situ, pemakaiannya ditagih.

| Layanan | Biaya |
|---|---|
| Cloud Run | Gratis sampai ±36 jam aktif per bulan (perkiraan, lihat di bawah). Lewat dari itu ±US$0,09–0,13 per jam aktif |
| Neon Free | US$0. Kalau 100 CU-jam habis, database **berhenti** sampai bulan berikutnya, bukan ditagih |
| Gemini free tier | US$0. Kalau kuota harian habis, run live **gagal** sampai sekitar 15.00 WIB, bukan ditagih (INFRA.md §8) |
| 💰 Artifact Registry | 0,5 GB pertama gratis, lalu US$0,10 per GB per bulan. Dengan pembersihan di langkah 2, beberapa sen |
| 💰 Trafik keluar Cloud Run | Jatah gratis 1 GiB hanya untuk Amerika Utara. Yang dikirim di sini teks, jadi beberapa sen |
| Secret Manager | Gratis sampai 6 versi aktif |
| GitHub Actions, Vercel Hobby | Gratis |

**Kenapa 36 jam dan bukan 50.** Google memberi 180.000 vCPU-detik per bulan per akun billing, yaitu 50 jam, tetapi menghitungnya sebagai potongan senilai harga Tier 1. Singapura Tier 2. Halaman harganya tidak menampilkan angka Tier 2; 36 jam memakai kelipatan 1,4 yang **belum dikonfirmasi**. Cek di [kalkulator harga](https://cloud.google.com/products/calculator).

"Aktif" berarti ada minimal satu panel atau request terbuka. Dua orang bersamaan tetap satu jam. Satu kunjungan sampai G1 memakan ±10 menit, termasuk 5 menit panel yang ditinggal:

| Rentang | Aktif per hari supaya tetap gratis | Kira-kira |
|---|---|---|
| 3–19 Januari (17 hari) | ±2,1 jam | 12 kunjungan bergantian |
| 3–30 Januari (28 hari) | ±1,3 jam | 7 kunjungan bergantian |

Terburuk, kalau selalu ada yang membuka: ±US$2–3 per hari untuk Cloud Run. Akun billing dengan kartu tetap wajib, walau tagihannya nol.

## 0. Siapkan terminal

Pasang [gcloud CLI](https://docs.cloud.google.com/sdk/docs/install), [GitHub CLI](https://cli.github.com), dan `jq`. Semua perintah untuk bash atau zsh, dijalankan di folder repo.

**Kalau memakai zsh** (bawaan macOS), jalankan ini dulu di setiap terminal baru. Tanpanya, zsh menganggap komentar `#` di dalam perintah sebagai argumen dan perintahnya gagal:

```bash
setopt interactive_comments
```

```bash
export PROJECT_ID="GANTI_PROJECT_ID"        # 6-30 karakter, huruf kecil, unik sedunia
export BILLING_ACCOUNT="GANTI_BILLING_ID"   # dari: gcloud billing accounts list
export REGION="asia-southeast1"
export SERVICE="dapurjaga-api"
export GITHUB_REPO="rizzsv/jagadapur-agentic-procurement-sppg"
export DEPLOYER="github-deployer@${PROJECT_ID}.iam.gserviceaccount.com"
export RUNTIME="dapurjaga-runtime@${PROJECT_ID}.iam.gserviceaccount.com"
```

Jangan ganti `REGION`, `SERVICE`, nama repository `dapurjaga`, nama ketiga secret, atau `dapurjaga-runtime`: `deploy.yml` memakai nama yang sama. Buka terminal baru? Jalankan blok ini lagi.

## 1. Project, billing, dan API

```bash
gcloud auth login
gcloud projects create "$PROJECT_ID" --name="DapurJaga"
gcloud config set project "$PROJECT_ID"
gcloud billing accounts list
gcloud billing projects link "$PROJECT_ID" --billing-account="$BILLING_ACCOUNT"

gcloud services enable \
  run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com \
  iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com \
  cloudresourcemanager.googleapis.com billingbudgets.googleapis.com \
  logging.googleapis.com clouderrorreporting.googleapis.com

export PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
echo "$PROJECT_NUMBER"
```

**Pasang peringatan anggaran sekarang.** Email pertama datang di 10%, jadi biaya server yang tidak sengaja cepat ketahuan. Mata uangnya harus sama dengan akun billing (`IDR` kalau akunnya rupiah), dan `percent` adalah pecahan: `0.5` berarti 50%.

```bash
gcloud billing budgets create \
  --billing-account="$BILLING_ACCOUNT" \
  --display-name="DapurJaga" \
  --budget-amount=10USD \
  --filter-projects="projects/${PROJECT_ID}" \
  --threshold-rule=percent=0.1 \
  --threshold-rule=percent=0.5 \
  --threshold-rule=percent=0.9 \
  --threshold-rule=percent=1.0,basis=forecasted-spend
```

Angkanya sudah dipotong jatah gratis. Anggaran hanya mengirim email. Ia **tidak menghentikan** pemakaian.

## 2. Artifact Registry

```bash
gcloud artifacts repositories create dapurjaga \
  --repository-format=docker --location="$REGION" \
  --description="Image backend DapurJaga"
```

Setiap deploy menambah satu image. Simpan dua yang terbaru saja, supaya rollback masih bisa dan penyimpanannya tidak menumpuk:

```bash
cat > /tmp/bersihkan-image.json <<'JSON'
[
  {"name": "simpan-dua", "action": {"type": "Keep"}, "mostRecentVersions": {"keepCount": 2}},
  {"name": "hapus-lama", "action": {"type": "Delete"}, "condition": {"tagState": "any", "olderThan": "1d"}}
]
JSON
gcloud artifacts repositories set-cleanup-policies dapurjaga \
  --location="$REGION" --policy=/tmp/bersihkan-image.json --no-dry-run
```

## 3. Neon, database baru khusus demo

Di [console.neon.tech](https://console.neon.tech), buat **project baru**. Jangan pakai project `jagadapur` yang sudah ada.

1. Region **AWS Asia Pacific 1 (Singapore)**, Postgres **17**, nama database `dapurjaga`.
2. Di setelan compute, kunci ukurannya di **0,25 CU** (minimum = maksimum), supaya CU-jam tidak melonjak.
3. Pilih plan **Free**. 100 CU-jam per bulan cukup untuk 400 jam menyala pada 0,25 CU. Neon tidur 5 menit sesudah API berhenti membaca database, jadi 36 jam aktif memakan ±10–25 CU-jam. **Selama API selalu menyala (langkah 13), Neon tidak tidur: 6 CU-jam per hari.**
4. Buka **Connect** dan catat dua connection string:

| Jenis | Ciri host | Dipakai |
|---|---|---|
| Pooled | ada `-pooler` | aplikasi, secret `dapurjaga-database-url` |
| Direct | tanpa `-pooler` | migrasi dan seed, secret GitHub `DIRECT_DATABASE_URL` |

Salin utuh beserta `?sslmode=require...` di ujungnya. Migrasi wajib lewat direct karena Prisma memegang kunci satu sesi, dan pooler Neon memakai mode transaksi. Pemeriksa konfigurasi menolak host `-pooler`.

## 4. Secret Manager

`read -rs` menyembunyikan ketikan dan tidak masuk riwayat shell. Tempel nilainya, tekan Enter.

```bash
openssl rand -base64 48 | tr -d '\n' | \
  gcloud secrets create dapurjaga-jwt-secret --replication-policy=automatic --data-file=-

read -rs VALUE   # connection string Neon POOLED
printf '%s' "$VALUE" | gcloud secrets create dapurjaga-database-url --replication-policy=automatic --data-file=-

read -rs VALUE   # Gemini API key
printf '%s' "$VALUE" | gcloud secrets create dapurjaga-gemini-api-key --replication-policy=automatic --data-file=-
unset VALUE
```

**Kunci Gemini harus dari project lain.** Semua project yang tertaut billing mewarisi paket akun billing itu, dan Cloud Run wajib tertaut billing. Kunci yang dibuat di `$PROJECT_ID` bisa menjadi berbayar.

1. Di [Google AI Studio](https://aistudio.google.com/apikey), buat kunci di **project baru**, misalnya `dapurjaga-gemini`. Jangan pilih `$PROJECT_ID` dan jangan tautkan billing ke sana.
2. Buka [Projects](https://aistudio.google.com/projects). Kolom **Billing Tier** untuk project itu harus gratis.
3. Buka [Rate limit](https://aistudio.google.com/rate-limit) dan catat angka `gemini-3.5-flash-lite`. Repo ini menganggap 15 permintaan per menit dan 500 per hari, dan itu **belum dikonfirmasi**. Kalau angkanya lebih kecil, turunkan batas di langkah 13 sebelum deploy.

Kuota dihitung per project, jadi jangan pakai kunci dari project yang juga dipakai untuk uji coba tim. Isi prompt di free tier boleh dipakai Google untuk memperbaiki produknya: **hanya data sintetis** (INFRA.md §8).

Teks contoh yang diawali `PLACEHOLDER` atau `GANTI` membuat API menolak start.

## 5. Service account

Dua akun: satu untuk GitHub yang men-deploy, satu untuk aplikasi yang hanya boleh membaca tiga secret.

```bash
gcloud iam service-accounts create github-deployer --display-name="GitHub Actions deployer"
gcloud iam service-accounts create dapurjaga-runtime --display-name="DapurJaga API"

# Deployer: kelola Cloud Run, unggah image, dan menjalankan service sebagai akun runtime.
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:${DEPLOYER}" --role=roles/run.admin --condition=None
gcloud artifacts repositories add-iam-policy-binding dapurjaga --location="$REGION" \
  --member="serviceAccount:${DEPLOYER}" --role=roles/artifactregistry.writer
gcloud iam service-accounts add-iam-policy-binding "$RUNTIME" \
  --member="serviceAccount:${DEPLOYER}" --role=roles/iam.serviceAccountUser

for SECRET in dapurjaga-database-url dapurjaga-jwt-secret dapurjaga-gemini-api-key; do
  # Runtime membaca isinya. Deployer hanya melihat bahwa versinya ada.
  gcloud secrets add-iam-policy-binding "$SECRET" \
    --member="serviceAccount:${RUNTIME}" --role=roles/secretmanager.secretAccessor
  gcloud secrets add-iam-policy-binding "$SECRET" \
    --member="serviceAccount:${DEPLOYER}" --role=roles/secretmanager.viewer
done
```

`roles/run.admin` dan bukan `run.developer`, karena membuka service untuk publik butuh izin mengubah IAM-nya.

## 6. 🧪 Workload Identity Federation

GitHub masuk ke Google tanpa kunci JSON. Syaratnya memakai **ID** repo, bukan nama, karena nama bisa diambil orang lain; dan hanya branch `main`.

```bash
export REPO_ID="$(gh api "repos/${GITHUB_REPO}" --jq .id)"

gcloud iam workload-identity-pools create github --location=global --display-name="GitHub Actions"

gcloud iam workload-identity-pools providers create-oidc github-provider \
  --location=global --workload-identity-pool=github --display-name="GitHub OIDC" \
  --issuer-uri="https://token.actions.githubusercontent.com/" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository_id=assertion.repository_id,attribute.ref=assertion.ref" \
  --attribute-condition="assertion.repository_id == '${REPO_ID}' && assertion.ref == 'refs/heads/main'"

gcloud iam service-accounts add-iam-policy-binding "$DEPLOYER" \
  --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/github/attribute.repository_id/${REPO_ID}"
```

Tunggu **5 menit** sebelum deploy pertama. Izin baru belum langsung berlaku.

## 7. Vercel, bagian pertama

Domain Vercel dibutuhkan API, dan alamat API dibutuhkan Vercel. Mulai dari domainnya.

1. Vercel → **Add New → Project** → impor repo, **Root Directory `apps/web`**, preset Next.js.
2. Deploy sekali. Halamannya belum bisa menghubungi API, dan itu wajar.
3. Catat domain produksinya, misalnya `https://GANTI.vercel.app`.

Domain preview tidak bisa memanggil API; hanya yang didaftarkan di `WEB_ORIGINS`.

## 8. Variable dan secret GitHub

Pakai tingkat **repository**, bukan environment: workflow tidak bisa melihat variable environment saat memutuskan apakah deploy dilewati. **Isi `GCP_WORKLOAD_IDENTITY_PROVIDER` terakhir**, karena sejak itu setiap merge ke `main` otomatis men-deploy.

> **Jangan isi `GCP_WORKLOAD_IDENTITY_PROVIDER` sebelum PR #31 di-merge.** Begitu variable itu ada, merge PR lain mana pun menjalankan workflow lama di `main`: tanpa pemeriksa konfigurasi, tanpa tanggal demo, dan tanpa batas run.

```bash
gh secret set DIRECT_DATABASE_URL --repo "$GITHUB_REPO"      # tempel connection string DIRECT
gh variable set WEB_ORIGINS --repo "$GITHUB_REPO" --body "https://GANTI.vercel.app"
gh variable set GCP_PROJECT_ID --repo "$GITHUB_REPO" --body "$PROJECT_ID"
gh variable set GCP_DEPLOY_SERVICE_ACCOUNT --repo "$GITHUB_REPO" --body "$DEPLOYER"
gh variable set GCP_WORKLOAD_IDENTITY_PROVIDER --repo "$GITHUB_REPO" \
  --body "projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/github/providers/github-provider"

gh variable list --repo "$GITHUB_REPO"
gh secret list --repo "$GITHUB_REPO"
```

Batas run punya default, jadi tidak perlu diisi. Untuk menggantinya, lihat langkah 13.

`WEB_ORIGINS` sekarang masih berisi teks contoh, jadi langkah ini wajib. Formatnya `https://domain` **tanpa** garis miring di ujung; lebih dari satu dipisah koma.

## 9. 🧪 Deploy pertama

```bash
gh workflow run deploy.yml --repo "$GITHUB_REPO" --ref main
sleep 5
gh run watch --repo "$GITHUB_REPO" "$(gh run list --repo "$GITHUB_REPO" --workflow deploy.yml --limit 1 --json databaseId --jq '.[0].databaseId')"
```

Urutannya: periksa konfigurasi → login Google → periksa secret → bangun image → migrasi → seed kalau kosong → Cloud Run → smoke test.

| Gagal di | Biasanya |
|---|---|
| Check deploy configuration | Daftar variable yang kurang ada di pesannya. Belum ada yang berubah |
| Authenticate | Kurang dari 5 menit sejak langkah 6, atau bukan dari branch `main` |
| Check runtime secrets exist | Langkah 4 atau peran `secretmanager.viewer` di langkah 5 terlewat |
| Apply migrations, tidak bisa tersambung | `DIRECT_DATABASE_URL` salah. Belum ada yang berubah |
| Apply migrations, `P3018` atau `P3009` | Migrasi gagal di tengah. Lihat "Migrasi gagal di tengah" di bawah |
| Deploy to Cloud Run, container gagal start | Baca log di langkah 10. API menulis nama env yang salah |
| Smoke test, "API tidak bisa diakses publik" | Kebijakan organisasi. Lihat "Smoke test menjawab 403" di bawah |

### 🧪 Smoke test menjawab 403

Kalau project berada di organisasi yang membatasi berbagi ke luar domain, `gcloud run deploy` **tidak gagal**. Ia hanya mencetak peringatan "Setting IAM policy failed", service terpasang, dan Google menolak semua pengunjung. Karena itu masalahnya baru terlihat di smoke test.

Jalan keluar yang disarankan Google untuk project seperti ini adalah mematikan pemeriksaan pemanggil di service:

```bash
gcloud run services update "$SERVICE" --region "$REGION" --no-invoker-iam-check
curl -s "$(gcloud run services describe "$SERVICE" --region "$REGION" --format='value(status.url)')/api/v1/health" | jq .status
```

- Butuh `roles/run.admin`. Setelan ini milik service, dan deploy berikutnya tidak menyentuhnya.
- Efeknya sama dengan akses publik biasa: siapa pun di internet bisa memanggil API. Untuk demo ini memang itu tujuannya.
- Kalau organisasi memasang `constraints/run.managed.requireInvokerIam`, perintah ini juga ditolak. Pakai project di luar organisasi, atau minta admin organisasi.
- Membatalkannya: perintah yang sama dengan `--invoker-iam-check`.

Sesudah `/health` menjawab, jalankan ulang workflow supaya smoke test-nya hijau.

### 🧪 Migrasi gagal di tengah

Deploy berhenti sebelum Cloud Run, jadi aplikasi lama tetap jalan. Tetapi **perintah SQL yang sudah lewat tidak dibatalkan**, dan deploy berikutnya ditolak dengan `P3009` sampai dibereskan (diuji di Postgres lokal). Jangan langsung menjalankan `migrate resolve`: ia hanya mengubah catatan, bukan isi database.

Catat dulu nama migrasi dan pesan error dari log workflow, lalu pilih:

**Database masih kosong** (deploy pertama). ⚠️ Kosongkan lewat Neon → SQL Editor. Periksa dua kali bahwa yang terbuka project demo:

```sql
DROP SCHEMA public CASCADE;
CREATE SCHEMA public;
```

Jalankan ulang workflow. Semua migrasi dan seed berjalan dari awal.

**Database sudah berisi.** Kembalikan ke saat sebelum deploy:

1. Neon → branch utama → **Backup & Restore** → **Restore from history** → waktu tepat sebelum workflow mulai. ⚠️ Semua perubahan sesudah waktu itu hilang, tetapi Neon menyimpan keadaan sekarang sebagai branch cadangan. Connection string tidak berubah.
2. Lakukan segera. Riwayat Neon hanya 6 jam di Free; di plan berbayar default-nya 1 hari.
3. Perbaiki penyebabnya. Koneksi putus: cukup jalankan ulang workflow. SQL-nya salah: perbaiki lewat PR, dan ingat larangan mengubah skema sesudah freeze.
4. Mulai ulang API (langkah 13), lalu cek `/health`.

Catatan migrasi ikut kembali ke waktu itu, jadi `migrate resolve` tidak diperlukan.

### Seed

Seed hanya mengisi database yang belum punya dapur. Deploy berikutnya mencetak "Database sudah berisi: seed dilewati".

## 10. Cek kesehatan, lalu Vercel bagian kedua

```bash
export API_URL="$(gcloud run services describe "$SERVICE" --region "$REGION" --format='value(status.url)')"
echo "$API_URL"
curl -s "$API_URL/api/v1/health" | jq
```

Harus `status: "ok"`, `database.status: "up"`, dan `version` sama dengan commit di `main`.

**Vercel:** Settings → Environment Variables → `NEXT_PUBLIC_API_BASE_URL` = nilai `$API_URL` (tanpa `/api/v1`), untuk Production. Lalu **Deployments → Redeploy**: nilainya ditanam saat build, jadi mengubah variable saja tidak cukup.

Pastikan setelannya benar dan reset memang mati:

```bash
gcloud run services describe "$SERVICE" --region "$REGION" --format=yaml \
  | grep -E 'minScale|maxScale|minInstanceCount|maxInstanceCount|cpu-throttling|timeoutSeconds|containerConcurrency|serviceAccountName'
curl -s -o /dev/null -w '%{http_code}\n' "$API_URL/api/v1/demo/agent-run-sample/stream"   # harus 404
```

🧪 **Pembatas login membaca IP yang benar.** Dokumentasi Google tidak menyebut cara Cloud Run menulis `X-Forwarded-For`, jadi buktikan di sini. Alamat palsunya berganti terus, tetapi login ke-31 harus tetap ditolak:

```bash
for i in $(seq 1 32); do
  curl -s -o /dev/null -w '%{http_code} ' "$API_URL/api/v1/auth/demo-login" \
    -H 'content-type: application/json' -H "X-Forwarded-For: 10.0.0.$i" -d '{"role":"MITRA"}'
done; echo
```

- Diakhiri `429`: benar. Lalu buka aplikasi dari jaringan lain (data seluler) dalam menit yang sama; login di sana harus tetap bisa.
- Semua `200`: alamat palsu dipercaya. Jangan lanjut; laporkan sebagai bug.
- Jaringan lain ikut `429`: semua orang terlihat sebagai satu alamat. `TRUST_PROXY_HOPS` perlu dinaikkan.

Log error: `gcloud run services logs read "$SERVICE" --region "$REGION" --limit 50`

## 11. 🧪 Uji sampai G1

Memanggil Gemini sungguhan, ±11 permintaan dari kuota harian. Run penuh dengan model lite sebagai model utama belum pernah dicoba.

**Lewat aplikasi:** masuk sebagai Rina (Pengawas Keuangan), mulai run dengan tujuan `Siapkan belanja untuk 4 Januari 2027.`, dan tunggu sampai meminta persetujuan G1. Lalu masuk sebagai Dimas (Kepala SPPG) dan setujui.

**Lewat terminal,** kalau halaman webnya belum siap:

```bash
TOKEN="$(curl -s "$API_URL/api/v1/auth/demo-login" -H 'content-type: application/json' \
  -d '{"role":"PENGAWAS_KEUANGAN"}' | jq -r .accessToken)"
RUN_ID="$(curl -s "$API_URL/api/v1/agent-runs" -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"goal":"Siapkan belanja untuk 4 Januari 2027."}' | jq -r .runId)"
curl -sN "$API_URL/api/v1/agent-runs/$RUN_ID/stream" -H "authorization: Bearer $TOKEN"   # Ctrl+C sesudah approval.requested
curl -s "$API_URL/api/v1/agent-runs/$RUN_ID" -H "authorization: Bearer $TOKEN" \
  | jq '{status, model, toolCallCount, stoppedReason, errorMessage}'
curl -s "$API_URL/api/v1/periods/active/dashboard" -H "authorization: Bearer $TOKEN" | jq '{asOf, lastRun}'
```

Lolos kalau `status` = `WAITING_APPROVAL`, `model` diawali `gemini-3.5-flash-lite`, dan `asOf` tanggal 4 Januari 2027. Golden run mode `manual` berisi 15 PO, Rp25.776.112; model boleh menyusun belanja yang sedikit berbeda. Pakai tujuan persis seperti di atas: tujuan "5 Januari" menghasilkan angka lain (Rp19.991.654 di uji lokal).

Kalau perlu data bersih untuk juri, kosongkan lewat CLI. ⚠️ Ini menghapus semua run, persetujuan, dan audit di database itu. Tutup semua run dulu.

```bash
read -rs DIRECT_DATABASE_URL && export DIRECT_DATABASE_URL    # connection string DIRECT
pnpm --filter @dapurjaga/shared run build && pnpm --filter @dapurjaga/api run prisma:generate
pnpm demo:reset                                               # menolak, dan menyebut host tujuannya
DEMO_RESET_CONFIRM="GANTI_HOST_YANG_DISEBUT" pnpm demo:reset
unset DIRECT_DATABASE_URL
```

Lalu mulai ulang API supaya ingatan pemasok tiruannya ikut kosong: perintah **Mulai ulang** di langkah 13. Reset mengosongkan hitungan run semua pengunjung, dan mulai ulang mengosongkan hitungan per IP.

## 12. 🧪 Rollback

Memindahkan trafik ke revisi lama, tanpa membangun ulang. Run yang sedang jalan bisa putus (INFRA.md §10).

```bash
gcloud run revisions list --service "$SERVICE" --region "$REGION"
gcloud run services update-traffic "$SERVICE" --region "$REGION" --to-revisions=GANTI_NAMA_REVISI=100
curl -s "$API_URL/api/v1/health" | jq .version
```

- **Migrasi database tidak ikut mundur.** Kalau rilis yang gagal membawa migrasi, pastikan kode lama masih cocok sebelum rollback.
- Sesudah rollback, trafik terkunci di revisi itu dan deploy berikutnya tidak menerima pengunjung (smoke test akan gagal). Kembalikan dengan:

```bash
gcloud run services update-traffic "$SERVICE" --region "$REGION" --to-latest
```

## 13. Selama demo publik

**Deploy, mulai ulang, dan ganti env sama-sama membuat instance baru dan memutus run yang sedang jalan.** Run itu dilanjutkan saat panelnya dibuka lagi, tetapi bisa menunggu sekitar satu menit. Lakukan saat sepi.

Hentikan deploy otomatis sesudah versi final terpasang, supaya merge yang tidak sengaja tidak memutus juri:

```bash
gh workflow disable deploy.yml --repo "$GITHUB_REPO"    # nyalakan lagi: gh workflow enable deploy.yml
```

Env yang diganti dengan perintah di bawah berlaku sampai deploy berikutnya, yang mengembalikan nilai di `deploy.yml`. Batas run bisa dibuat bertahan, lihat di bawah tabel. Sesudah 6 Januari baca INFRA.md §6 dulu.

| Perlu | Perintah |
|---|---|
| Mulai ulang | `gcloud run services update "$SERVICE" --region "$REGION" --update-labels=restart="$(date +%s)"` |
| Kuota harian Gemini habis: jalan tanpa Gemini, tetap sampai G1 | `gcloud run services update "$SERVICE" --region "$REGION" --update-env-vars=AGENT_MODE=manual` |
| Kembali ke `gemini-3.8-flash` | `gcloud run services update "$SERVICE" --region "$REGION" --update-env-vars=GEMINI_MODEL=gemini-3.8-flash,GEMINI_TIMEOUT_MS=45000` (cadangan tetap lite) |
| Pakai Gemini lagi sesudah 15.00 WIB | `gcloud run services update "$SERVICE" --region "$REGION" --update-env-vars=AGENT_MODE=live` |
| Kunci Gemini bocor | Cabut di AI Studio, buat baru, `gcloud secrets versions add dapurjaga-gemini-api-key --data-file=-` seperti langkah 4, lalu **Mulai ulang** |

**Mengubah batas run.** Cek dulu ke aturan lomba kalau sudah submit (INFRA.md §6). Isi variable GitHub supaya nilainya bertahan di deploy berikutnya, lalu terapkan langsung tanpa deploy:

```bash
gh variable set AGENT_MAX_NEW_RUNS --repo "$GITHUB_REPO" --body 6
gcloud run services update "$SERVICE" --region "$REGION" --update-env-vars=AGENT_MAX_NEW_RUNS=6
```

Cara yang sama untuk `AGENT_MAX_NEW_RUNS_PER_IP`, misalnya saat banyak juri memakai satu Wi-Fi, `AGENT_MAX_CONCURRENT_RUNS`, `AGENT_NEW_RUNS_WINDOW_MINUTES`, dan `GEMINI_RPM_BUDGET`. Default 10 run per 6 jam berarti paling banyak 40 sehari, dan 500 permintaan cukup untuk 26 sampai 45 run. Menaikkannya membuat kuota harian lebih cepat habis. Kembali ke default di deploy berikutnya: `gh variable delete NAMA_VARIABLE --repo "$GITHUB_REPO"`.

### Cek jatah gratis, setiap hari

| Apa | Di mana | Bertindak kalau |
|---|---|---|
| Jam aktif Cloud Run | Console → Cloud Run → `dapurjaga-api` → **Metrics** → *Billable container instance time*, rentang sejak tanggal 1 | Lewat 25 jam sebelum 19 Januari |
| Biaya sungguhan | Billing → **Reports**, kelompokkan per SKU | Ada SKU Cloud Run yang tidak nol sesudah potongan |
| Kuota Gemini | [AI Studio](https://aistudio.google.com/rate-limit), pilih project kuncinya | Lewat 400 permintaan sebelum malam |
| Neon | Dashboard project → **Usage**, CU-jam bulan ini | Lewat 70 |
| Error | Error Reporting dan `/health` | Ada yang baru |

Jatah Cloud Run dihitung per akun billing, jadi project lain di akun yang sama ikut memakannya. Hitungannya kembali nol setiap awal bulan.

**Kalau hampir habis:** biarkan dan bayar ±US$0,09–0,13 per jam aktif, atau hentikan sementara (langkah 14). Jangan memasang pemantau yang memanggil `/health` terus-menerus: setiap panggilan membangunkan API dan Neon.

### Juri membuka saat API tidur

Pembuka pertama sesudah ±15 menit sepi menunggu API dan Neon bangun. Di mesin lokal API siap dalam ±1 detik; di Cloud Run **belum pernah diukur**, siapkan sampai 10 detik. Sebelum presentasi, buka `$API_URL/api/v1/health` satu menit sebelumnya dan biarkan satu panel run terbuka.

Selama panel run terbuka, agen bekerja. Kalau panel ditutup, run berhenti di tempat dan lanjut saat dibuka lagi. Sesudah 5 menit menunggu persetujuan, stream menutup diri supaya tab yang lupa ditutup tidak menghabiskan jatah.

### 💰 Selalu menyala, untuk hari penjurian atau final

Tanpa cold start, dan run jalan terus walau panelnya ditutup. ±US$1,64 per hari di harga dasar, Singapura lebih mahal, dan Neon ikut menyala terus (6 CU-jam per hari). Nyalakan malam sebelumnya, saat tidak ada run:

```bash
gh variable set API_ALWAYS_ON --repo "$GITHUB_REPO" --body true     # bertahan di deploy berikutnya
gcloud run services update "$SERVICE" --region "$REGION" --min=1 --no-cpu-throttling
```

Kembali ke jatah gratis sesudahnya. **Jangan lupa, ini yang menagih setiap jam:**

```bash
gh variable delete API_ALWAYS_ON --repo "$GITHUB_REPO"
gcloud run services update "$SERVICE" --region "$REGION" --min=0 --cpu-throttling
```

Cek mana yang aktif dengan perintah `gcloud run services describe` di langkah 10: `cpu-throttling: 'false'` berarti selalu menyala. Setelan ini tidak mengubah kode, tetapi sesudah submit baca INFRA.md §6 dulu.

## 14. Mematikan sesudah 19 Januari

INFRA.md §5 menyarankan aplikasi tetap aktif sampai awarding 30 Januari. Putuskan dulu bersama tim.

**Berhenti sementara**, bisa dinyalakan lagi. Semua request gagal, dan biaya compute berhenti:

```bash
gh workflow disable deploy.yml --repo "$GITHUB_REPO"
gcloud run services update "$SERVICE" --region "$REGION" --scaling=0
gcloud run services update "$SERVICE" --region "$REGION" --scaling=auto --min=0 --max=1   # menyalakan lagi
```

Sesudah itu Neon tertidur sendiri dalam 5 menit.

**⚠️ Hapus permanen.** Simpan dulu cadangan database kalau datanya masih dibutuhkan untuk laporan.

1. Cabut kunci Gemini di AI Studio.
2. `gcloud run services delete "$SERVICE" --region "$REGION"`
3. `gcloud projects delete "$PROJECT_ID"`: menghapus image, secret, dan akun service sekaligus. Google memberi masa pemulihan 30 hari.
4. Hapus project demo di Neon, bukan project `jagadapur`.
5. `gh secret delete DIRECT_DATABASE_URL --repo "$GITHUB_REPO"` dan `gh variable delete GCP_WORKLOAD_IDENTITY_PROVIDER --repo "$GITHUB_REPO"`
6. Cek halaman Billing beberapa hari kemudian: harus nol.

## Sumber

Dibaca 27 Des 2026: Cloud Run [akses publik](https://docs.cloud.google.com/run/docs/authenticating/public), [billing settings](https://docs.cloud.google.com/run/docs/configuring/billing-settings), [min instances](https://docs.cloud.google.com/run/docs/configuring/min-instances), [request timeout](https://docs.cloud.google.com/run/docs/configuring/request-timeout), [container contract](https://docs.cloud.google.com/run/docs/container-contract), [rollback](https://docs.cloud.google.com/run/docs/rollouts-rollbacks-traffic-migration), [secret](https://docs.cloud.google.com/run/docs/configuring/services/secrets), [IAM](https://docs.cloud.google.com/run/docs/reference/iam/roles), [harga](https://cloud.google.com/run/pricing) · [Workload Identity Federation](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines) · [google-github-actions/auth](https://github.com/google-github-actions/auth) · [budget](https://docs.cloud.google.com/sdk/gcloud/reference/billing/budgets/create) · Prisma [migrasi gagal](https://www.prisma.io/docs/orm/prisma-migrate/workflows/patching-and-hotfixing) · Neon [restore](https://neon.com/docs/introduction/branch-restore), [plan](https://neon.com/docs/introduction/plans), [connection pooling](https://neon.com/docs/connect/connection-pooling), [Prisma](https://neon.com/docs/guides/prisma)
