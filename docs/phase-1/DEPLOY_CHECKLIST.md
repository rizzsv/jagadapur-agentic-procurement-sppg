# Checklist deploy phase 1

> **Digantikan oleh [`docs/DEPLOY_RUNBOOK.md`](../DEPLOY_RUNBOOK.md) (27 Des 2026). Jangan ikuti langkah deploy di bawah:** setelan instance, peran IAM, dan ambang budget-nya sudah usang. Disimpan sebagai catatan phase 1.

> Versi 1.0 · 17 Des 2026
> **Semua langkah di sini butuh akun Anda.** Tidak ada satu pun yang sudah dijalankan: tidak ada project GCP yang dibuat, tidak ada database Neon, tidak ada project Vercel, tidak ada secret yang diunggah, tidak ada deploy.
> Jalankan berurutan. Setelah bagian 1–6 selesai, workflow `deploy.yml` bisa jalan sendiri setiap merge ke `main`.

## Ringkasan: yang perlu Anda siapkan

| Hal | Dipakai oleh | Biaya |
|---|---|---|
| Project GCP + Artifact Registry + Cloud Run | backend | free tier, kecuali egress |
| Neon Postgres (Singapura) | database | free tier |
| Secret Manager (3 secret) | kredensial runtime | free (maks. 6 versi aktif) |
| Workload Identity Federation | auth GitHub → GCP tanpa service account key | free |
| Vercel Hobby | frontend | free |
| Gemini API key + billing | agen (phase berikutnya) | ±$25, OD-2 masih terbuka |

Ganti nilai di bawah sesuai punya Anda:

```bash
export PROJECT_ID="dapurjaga"          # ganti kalau sudah terpakai
export REGION="asia-southeast1"
export REPOSITORY="dapurjaga"
export SERVICE="dapurjaga-api"
export GITHUB_REPO="OWNER/REPO"        # mis. rizq/jaga-dapur
```

---

## 1. Project GCP dan API yang dipakai

```bash
gcloud auth login
gcloud projects create "$PROJECT_ID" --name="DapurJaga"
gcloud config set project "$PROJECT_ID"

# Billing wajib aktif untuk Cloud Run dan Artifact Registry, walau pemakaian
# masih di free tier. Pasang budget alert di langkah 7.
gcloud billing projects link "$PROJECT_ID" --billing-account=BILLING_ACCOUNT_ID

gcloud services enable \
  run.googleapis.com \
  artifactregistry.googleapis.com \
  secretmanager.googleapis.com \
  iamcredentials.googleapis.com \
  cloudresourcemanager.googleapis.com \
  logging.googleapis.com \
  clouderrorreporting.googleapis.com
```

## 2. Artifact Registry

```bash
gcloud artifacts repositories create "$REPOSITORY" \
  --repository-format=docker \
  --location="$REGION" \
  --description="Image backend DapurJaga"
```

## 3. Database Neon

Lewat dashboard Neon (tidak ada CLI wajib):

1. Buat project baru, region **Singapore (ap-southeast-1)**, Postgres 17.
2. Catat **dua** connection string:
   - **Pooled** (`...-pooler...`) → dipakai aplikasi, jadi `DATABASE_URL`.
   - **Direct** (tanpa `-pooler`) → dipakai migrasi, jadi `DIRECT_DATABASE_URL`.
3. Keduanya harus berakhiran `?sslmode=require`.
4. Jangan tempel keduanya ke file mana pun di repo. Langsung ke Secret Manager (langkah 4) dan GitHub secret (langkah 6).

Catatan kuota (INFRA.md §8): Neon free autosuspend 5 menit dan punya batas 100 CU-jam/bulan. Jangan pasang cron yang menyentuh DB tiap menit.

## 4. Secret Manager

```bash
# JWT: minimal 32 byte acak. Dibuat di mesin Anda, tidak pernah ditulis ke file.
openssl rand -base64 48 | tr -d '\n' | \
  gcloud secrets create dapurjaga-jwt-secret --data-file=- --replication-policy=automatic

# Neon pooled connection string.
printf '%s' 'postgresql://USER:PASSWORD@HOST-pooler.ap-southeast-1.aws.neon.tech/dapurjaga?sslmode=require' | \
  gcloud secrets create dapurjaga-database-url --data-file=- --replication-policy=automatic

# Gemini API key. OD-2 masih terbuka; sampai diputuskan, isi placeholder dan
# jalankan Cloud Run dengan AGENT_MODE=replay.
printf '%s' 'PLACEHOLDER_SAMPAI_OD2_DIPUTUSKAN' | \
  gcloud secrets create dapurjaga-gemini-api-key --data-file=- --replication-policy=automatic
```

Perhatikan `printf '%s'` tanpa newline: `echo` menambah `\n` dan connection string jadi rusak dengan cara yang sulit dilacak.

## 5. Service account deploy + Workload Identity Federation

Tujuannya: GitHub Actions bisa deploy **tanpa** ada service account JSON key di repo (INFRA.md §4, SECURITY.md §3.1).

```bash
export PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"

gcloud iam service-accounts create github-deployer \
  --display-name="GitHub Actions deployer"

export DEPLOYER="github-deployer@${PROJECT_ID}.iam.gserviceaccount.com"

for ROLE in roles/run.admin roles/artifactregistry.writer roles/iam.serviceAccountUser; do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" \
    --member="serviceAccount:${DEPLOYER}" --role="$ROLE"
done

# Cloud Run membaca secret saat start, jadi service account runtime-nya
# (default compute) butuh akses baca ke tiga secret itu.
for SECRET in dapurjaga-database-url dapurjaga-jwt-secret dapurjaga-gemini-api-key; do
  gcloud secrets add-iam-policy-binding "$SECRET" \
    --member="serviceAccount:${PROJECT_NUMBER}-compute@developer.gserviceaccount.com" \
    --role=roles/secretmanager.secretAccessor
done

gcloud iam workload-identity-pools create github \
  --location=global --display-name="GitHub Actions"

gcloud iam workload-identity-pools providers create-oidc github-provider \
  --location=global \
  --workload-identity-pool=github \
  --display-name="GitHub OIDC" \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository" \
  --attribute-condition="assertion.repository == '${GITHUB_REPO}'"

# Tanpa attribute-condition di atas, repo mana pun di GitHub bisa menukar token
# dan deploy ke project Anda. Jangan dilewati.
gcloud iam service-accounts add-iam-policy-binding "$DEPLOYER" \
  --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/github/attribute.repository/${GITHUB_REPO}"

echo "GCP_WORKLOAD_IDENTITY_PROVIDER=projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/github/providers/github-provider"
echo "GCP_DEPLOY_SERVICE_ACCOUNT=${DEPLOYER}"
```

## 6. Konfigurasi GitHub

**Repository variables** (Settings → Secrets and variables → Actions → Variables). Ini bukan rahasia:

| Nama | Nilai |
|---|---|
| `GCP_PROJECT_ID` | `$PROJECT_ID` |
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | hasil `echo` di langkah 5 |
| `GCP_DEPLOY_SERVICE_ACCOUNT` | `github-deployer@PROJECT_ID.iam.gserviceaccount.com` |
| `WEB_ORIGINS` | URL produksi Vercel, mis. `https://dapurjaga.vercel.app` |

**Repository secret** (tab Secrets):

| Nama | Nilai |
|---|---|
| `DIRECT_DATABASE_URL` | Neon **direct** connection string (dipakai `prisma migrate deploy`) |

Lewat CLI:

```bash
gh variable set GCP_PROJECT_ID --body "$PROJECT_ID"
gh variable set WEB_ORIGINS --body "https://GANTI.vercel.app"
gh secret set DIRECT_DATABASE_URL   # akan minta input, tidak tersimpan di shell history
```

**Branch protection** untuk `main` (CONTRIBUTING.md §1): wajib PR, CI hijau, 1 review.

## 7. Budget alert

```bash
gcloud billing budgets create \
  --billing-account=BILLING_ACCOUNT_ID \
  --display-name="DapurJaga" \
  --budget-amount=30USD \
  --threshold-rule=percent=50 \
  --threshold-rule=percent=90
```

NFR-8 menargetkan total ≤ ±$30 sampai 30 Jan.

## 8. Deploy pertama

Workflow `deploy.yml` jalan otomatis saat merge ke `main`. Untuk menjalankan manual:

```bash
gh workflow run deploy.yml
gh run watch
```

Workflow melakukan: build image → push Artifact Registry → `prisma migrate deploy` (direct connection) → `gcloud run deploy` dengan secret dari Secret Manager → smoke test `/api/v1/health` dengan 5 percobaan untuk menyerap cold start.

Verifikasi manual:

```bash
URL="$(gcloud run services describe "$SERVICE" --region "$REGION" --format 'value(status.url)')"
curl -s "$URL/api/v1/health" | jq
```

Yang diharapkan: `status: "ok"`, `dependencies.database.status: "up"`, dan `version` sama dengan commit SHA yang di-deploy.

## 9. Vercel

1. Import repo di Vercel, **Root Directory: `apps/web`**.
2. Framework preset: Next.js. Install dan build command sudah diatur `apps/web/vercel.json`.
3. Environment variable (Production dan Preview): `NEXT_PUBLIC_API_BASE_URL` = URL Cloud Run dari langkah 8.
4. Setelah URL produksi Vercel ada, **kembali ke langkah 6** dan isi `WEB_ORIGINS` dengan URL itu, lalu jalankan `deploy.yml` sekali lagi. Tanpa ini browser akan memblokir request dari frontend.

## 10. Verifikasi Docker lokal (belum pernah dijalankan)

Docker tidak tersedia di WSL tempat phase 1 dikerjakan, jadi `docker build` **belum terverifikasi**. Begitu Docker Desktop aktif (Settings → Resources → WSL integration):

```bash
cd /path/ke/jaga-dapur
docker build -f apps/api/Dockerfile -t dapurjaga-api:local --build-arg COMMIT_SHA="$(git rev-parse --short HEAD)" .

# Harus mencetak "node", bukan "root".
docker run --rm dapurjaga-api:local whoami

docker run --rm -p 8080:8080 \
  -e DATABASE_URL="postgresql://dapurjaga:localdev@host.docker.internal:5432/dapurjaga" \
  -e WEB_ORIGINS="http://localhost:3000" \
  dapurjaga-api:local

curl -s http://localhost:8080/api/v1/health | jq
```

Postgres lokal untuk uji ini: `docker compose up -d postgres postgres-shadow` di root repo.

## 11. Migrasi lokal (opsional, butuh Docker)

```bash
docker compose up -d postgres postgres-shadow
export DATABASE_URL="postgresql://dapurjaga:localdev@localhost:5432/dapurjaga"
export DIRECT_DATABASE_URL="$DATABASE_URL"
export SHADOW_DATABASE_URL="postgresql://dapurjaga:localdev@localhost:5433/dapurjaga_shadow"

pnpm --filter @dapurjaga/api exec prisma migrate deploy
pnpm --filter @dapurjaga/api exec prisma migrate diff \
  --from-migrations prisma/migrations --to-schema prisma/schema.prisma --exit-code
```

Perintah kedua harus keluar dengan kode 0: artinya migrasi yang di-commit menghasilkan persis skema yang ada di `schema.prisma`.

`SHADOW_DATABASE_URL` di atas hanya dibutuhkan oleh `migrate diff --from-migrations` (dan `migrate dev`). `migrate deploy` tidak memerlukannya, jadi workflow deploy sengaja tidak menyetelnya — dan memang tidak boleh menyetelnya ke string kosong, karena Prisma 7 menolak URL shadow kosong dengan `P1013` sebelum satu migrasi pun dijalankan.

## 12. Setelah deploy

- [ ] Catat URL Cloud Run dan URL Vercel di `README.md` publik (T-66).
- [ ] Error Reporting dicek, tidak ada error saat start.
- [ ] Cold start diuji: buka app setelah idle > 15 menit (TESTING.md §4).
- [ ] 7–10 Jan dan 17 Jan: naikkan `--min-instances 1` untuk jendela juri (INFRA.md §5).

```bash
gcloud run services update "$SERVICE" --region "$REGION" --min-instances=1
```

## Yang sengaja tidak ada di sini

- **Upstash Redis / BullMQ.** ADR-004 belum diputuskan tim. Tidak ada infrastruktur antrean yang disiapkan, dan `REDIS_URL` tidak dibaca kode mana pun. Kalau tim memilih jalur B, checklist ini bertambah: Upstash Fixed plan dan Cloud Run CPU always-allocated.
- **Billing Gemini.** OD-2 masih terbuka. Secret dibuat dengan placeholder supaya struktur deploy tidak menunggu keputusan itu.
