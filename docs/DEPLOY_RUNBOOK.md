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

| Layanan | Biaya |
|---|---|
| 💰 Cloud Run, 1 vCPU + 512 MiB menyala terus | ±US$1,64 per hari di harga dasar. Singapura Tier 2, jadi lebih mahal. Ada jatah gratis bulanan 240.000 vCPU-detik (±2,8 hari) |
| 💰 Gemini, `gemini-3.5-flash-lite` | ±US$0,05 per run belanja satu hari. Terburuk 80 run sehari: ±US$4, atau ±US$10 kalau semuanya belanja satu periode penuh (INFRA.md §8) |
| 💰 Neon | Free hanya cukup 16–17 hari menyala terus. Launch US$0,106 per CU-jam, ±US$0,64 per hari pada 0,25 CU |
| 💰 Artifact Registry | US$0,10 per GB per bulan di atas 0,5 GB gratis. Satu image ±550 MB sebelum dikompres |
| Secret Manager | Gratis sampai 6 versi aktif |
| GitHub Actions, Vercel Hobby | Gratis |

Terburuk sekitar US$6–12 per hari di harga dasar, jadi 16 hari (4–19 Januari) bisa US$100–200. Tanpa penyalahgunaan sekitar US$2,30 per hari ditambah US$0,05 per run. Keduanya melewati target NFR-8 (±US$30). Cek [kalkulator harga](https://cloud.google.com/products/calculator) untuk angka Singapura sebelum mulai.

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

## 1. 💰 Project, billing, dan API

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

**Pasang peringatan anggaran sekarang.** Mata uangnya harus sama dengan akun billing (`IDR` kalau akunnya rupiah), dan `percent` adalah pecahan: `0.5` berarti 50%.

```bash
gcloud billing budgets create \
  --billing-account="$BILLING_ACCOUNT" \
  --display-name="DapurJaga" \
  --budget-amount=30USD \
  --filter-projects="projects/${PROJECT_ID}" \
  --threshold-rule=percent=0.5 \
  --threshold-rule=percent=0.9 \
  --threshold-rule=percent=1.0,basis=forecasted-spend
```

Anggaran hanya mengirim email. Ia **tidak menghentikan** pemakaian.

## 2. Artifact Registry

```bash
gcloud artifacts repositories create dapurjaga \
  --repository-format=docker --location="$REGION" \
  --description="Image backend DapurJaga"
```

## 3. 💰 Neon, database baru khusus demo

Di [console.neon.tech](https://console.neon.tech), buat **project baru**. Jangan pakai project `jagadapur` yang sudah ada.

1. Region **AWS Asia Pacific 1 (Singapore)**, Postgres **17**, nama database `dapurjaga`.
2. Di setelan compute, kunci ukurannya di **0,25 CU** (minimum = maksimum), supaya CU-jam tidak melonjak.
3. Pilih plan. API membaca database tiap 30 detik, jadi compute tidak pernah tidur: 6 CU-jam per hari. **Free (100 CU-jam per bulan) habis sebelum 19 Januari kalau menyala sejak 1 Januari.** Pakai Launch untuk bulan itu, atau siap berpindah sebelum habis.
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

Kunci Gemini dibuat di [Google AI Studio](https://aistudio.google.com/apikey). Billing-nya harus aktif: kuota gratis tidak cukup untuk demo publik. Teks contoh yang diawali `PLACEHOLDER` atau `GANTI` membuat API menolak start.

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

## 9. 💰🧪 Deploy pertama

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

## 11. 💰🧪 Uji sampai G1

Memanggil Gemini sungguhan, ±US$0,05. Run penuh dengan model lite sebagai model utama belum pernah dicoba.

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

**Deploy, mulai ulang, dan ganti env sama-sama membuat instance baru dan memutus run yang sedang jalan.** Lakukan saat sepi.

Hentikan deploy otomatis sesudah versi final terpasang, supaya merge yang tidak sengaja tidak memutus juri:

```bash
gh workflow disable deploy.yml --repo "$GITHUB_REPO"    # nyalakan lagi: gh workflow enable deploy.yml
```

Env yang diganti dengan perintah di bawah berlaku sampai deploy berikutnya, yang mengembalikan nilai di `deploy.yml`. Batas run bisa dibuat bertahan, lihat di bawah tabel. Sesudah 6 Januari baca INFRA.md §6 dulu.

| Perlu | Perintah |
|---|---|
| Mulai ulang | `gcloud run services update "$SERVICE" --region "$REGION" --update-labels=restart="$(date +%s)"` |
| Hentikan biaya Gemini, aplikasi tetap hidup | `gcloud run services update "$SERVICE" --region "$REGION" --update-env-vars=AGENT_MODE=manual` |
| Kembali ke `gemini-3.8-flash` | `gcloud run services update "$SERVICE" --region "$REGION" --update-env-vars=GEMINI_MODEL=gemini-3.8-flash,GEMINI_TIMEOUT_MS=45000` (cadangan tetap lite) |
| Kunci Gemini bocor | Cabut di AI Studio, buat baru, `gcloud secrets versions add dapurjaga-gemini-api-key --data-file=-` seperti langkah 4, lalu **Mulai ulang** |

**Mengubah batas run.** Cek dulu ke aturan lomba kalau sudah submit (INFRA.md §6). Isi variable GitHub supaya nilainya bertahan di deploy berikutnya, lalu terapkan langsung tanpa deploy:

```bash
gh variable set AGENT_MAX_NEW_RUNS --repo "$GITHUB_REPO" --body 40
gcloud run services update "$SERVICE" --region "$REGION" --update-env-vars=AGENT_MAX_NEW_RUNS=40
```

Cara yang sama untuk `AGENT_MAX_NEW_RUNS_PER_IP`, misalnya saat banyak juri memakai satu Wi-Fi, `AGENT_MAX_CONCURRENT_RUNS`, dan `AGENT_NEW_RUNS_WINDOW_MINUTES`. Menaikkan batas global menaikkan biaya terburuk sebanding: 40 run per 6 jam berarti dua kali angka di atas. Kembali ke default di deploy berikutnya: `gh variable delete NAMA_VARIABLE --repo "$GITHUB_REPO"`.

Cek harian: `/health`, CU-jam di dashboard Neon, biaya di Billing, dan Error Reporting.

## 14. Mematikan sesudah 19 Januari

INFRA.md §5 menyarankan aplikasi tetap aktif sampai awarding 30 Januari. Putuskan dulu bersama tim.

**Berhenti sementara**, bisa dinyalakan lagi. Semua request gagal, dan biaya compute berhenti:

```bash
gh workflow disable deploy.yml --repo "$GITHUB_REPO"
gcloud run services update "$SERVICE" --region "$REGION" --scaling=0
gcloud run services update "$SERVICE" --region "$REGION" --scaling=auto --min=1 --max=1   # menyalakan lagi
```

Sesudah itu Neon tertidur sendiri dalam 5 menit. Kalau memakai Launch, turunkan ke Free supaya tagihan berhenti.

**⚠️ Hapus permanen.** Simpan dulu cadangan database kalau datanya masih dibutuhkan untuk laporan.

1. Cabut kunci Gemini di AI Studio.
2. `gcloud run services delete "$SERVICE" --region "$REGION"`
3. `gcloud projects delete "$PROJECT_ID"`: menghapus image, secret, dan akun service sekaligus. Google memberi masa pemulihan 30 hari.
4. Hapus project demo di Neon, bukan project `jagadapur`.
5. `gh secret delete DIRECT_DATABASE_URL --repo "$GITHUB_REPO"` dan `gh variable delete GCP_WORKLOAD_IDENTITY_PROVIDER --repo "$GITHUB_REPO"`
6. Cek halaman Billing beberapa hari kemudian: harus nol.

## Sumber

Dibaca 27 Des 2026: Cloud Run [akses publik](https://docs.cloud.google.com/run/docs/authenticating/public), [billing settings](https://docs.cloud.google.com/run/docs/configuring/billing-settings), [min instances](https://docs.cloud.google.com/run/docs/configuring/min-instances), [request timeout](https://docs.cloud.google.com/run/docs/configuring/request-timeout), [container contract](https://docs.cloud.google.com/run/docs/container-contract), [rollback](https://docs.cloud.google.com/run/docs/rollouts-rollbacks-traffic-migration), [secret](https://docs.cloud.google.com/run/docs/configuring/services/secrets), [IAM](https://docs.cloud.google.com/run/docs/reference/iam/roles), [harga](https://cloud.google.com/run/pricing) · [Workload Identity Federation](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines) · [google-github-actions/auth](https://github.com/google-github-actions/auth) · [budget](https://docs.cloud.google.com/sdk/gcloud/reference/billing/budgets/create) · Prisma [migrasi gagal](https://www.prisma.io/docs/orm/prisma-migrate/workflows/patching-and-hotfixing) · Neon [restore](https://neon.com/docs/introduction/branch-restore), [plan](https://neon.com/docs/introduction/plans), [connection pooling](https://neon.com/docs/connect/connection-pooling), [Prisma](https://neon.com/docs/guides/prisma)
