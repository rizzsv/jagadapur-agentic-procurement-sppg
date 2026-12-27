#!/usr/bin/env bash
# Runs in CI. No value here is real.
set -euo pipefail
cd "$(dirname "$0")"

password='kata-sandi-uji'
failed=0

# expect NAME EXIT TEXT [VAR=VALUE...] : the valid configuration with these changes.
expect() {
  local name="$1" exit_code="$2" text="$3" output actual=0
  shift 3
  output="$(env -i PATH="${PATH}" \
    GCP_PROJECT_ID='dapurjaga-uji' \
    GCP_WORKLOAD_IDENTITY_PROVIDER='projects/123/locations/global/workloadIdentityPools/github/providers/github-provider' \
    GCP_DEPLOY_SERVICE_ACCOUNT='deployer@dapurjaga-uji.iam.gserviceaccount.com' \
    WEB_ORIGINS='https://dapurjaga.vercel.app' \
    DIRECT_DATABASE_URL="postgresql://pemilik:${password}@ep-uji-1.ap-southeast-1.aws.neon.tech/dapurjaga?sslmode=require" \
    "$@" ./check-deploy-config.sh 2>&1)" || actual=$?
  if [[ "${actual}" != "${exit_code}" || "${output}" != *"${text}"* || "${output}" == *"${password}"* ]]; then
    echo "GAGAL: ${name} (exit ${actual})"
    echo "${output//${password}/***}"
    failed=1
  else
    echo "ok: ${name}"
  fi
}

expect 'lengkap' 0 'lengkap'
expect 'dua origin' 0 'lengkap' WEB_ORIGINS='https://a.vercel.app, https://b.vercel.app'
expect 'WEB_ORIGINS teks contoh yang ada di GitHub' 1 'WEB_ORIGINS: masih teks contoh' WEB_ORIGINS='<nilai lama CORS_ORIGINS>'
expect 'WEB_ORIGINS kosong' 1 'WEB_ORIGINS: kosong' WEB_ORIGINS=
expect 'WEB_ORIGINS localhost' 1 'WEB_ORIGINS: bentuknya' WEB_ORIGINS='http://localhost:3000'
expect 'WEB_ORIGINS dengan path' 1 'WEB_ORIGINS: bentuknya' WEB_ORIGINS='https://a.vercel.app/'
expect 'WEB_ORIGINS bintang' 1 'WEB_ORIGINS: bentuknya' WEB_ORIGINS='*'
expect 'project kosong' 1 'GCP_PROJECT_ID: kosong' GCP_PROJECT_ID=
expect 'provider kosong' 1 'GCP_WORKLOAD_IDENTITY_PROVIDER: kosong' GCP_WORKLOAD_IDENTITY_PROVIDER=
expect 'provider salah' 1 'GCP_WORKLOAD_IDENTITY_PROVIDER: bentuknya' GCP_WORKLOAD_IDENTITY_PROVIDER='github'
expect 'service account kosong' 1 'GCP_DEPLOY_SERVICE_ACCOUNT: kosong' GCP_DEPLOY_SERVICE_ACCOUNT=
expect 'secret database kosong' 1 'DIRECT_DATABASE_URL: kosong' DIRECT_DATABASE_URL=
expect 'secret database teks contoh' 1 'DIRECT_DATABASE_URL: masih teks contoh' DIRECT_DATABASE_URL='postgresql://USER:PASSWORD@HOST/DATABASE'
expect 'secret database lewat pooler' 1 'DIRECT_DATABASE_URL: memakai host -pooler' \
  DIRECT_DATABASE_URL="postgresql://pemilik:${password}@ep-uji-1-pooler.ap-southeast-1.aws.neon.tech/dapurjaga"
expect 'secret database salah bentuk, tanpa mencetaknya' 1 'DIRECT_DATABASE_URL: bentuknya' DIRECT_DATABASE_URL="mysql://a:${password}@b/c"
expect 'nama yang memuat kata ganti' 0 'lengkap' GCP_PROJECT_ID='dapur-pengganti' \
  GCP_DEPLOY_SERVICE_ACCOUNT='deployer@dapur-pengganti.iam.gserviceaccount.com' WEB_ORIGINS='https://dapur-ganti-menu.vercel.app'
expect 'project teks contoh' 1 'GCP_PROJECT_ID: masih teks contoh' GCP_PROJECT_ID='GANTI_PROJECT_ID'
expect 'project teks contoh huruf kecil' 1 'GCP_PROJECT_ID: masih teks contoh' GCP_PROJECT_ID='ganti-project-id'
expect 'domain teks contoh' 1 'WEB_ORIGINS: masih teks contoh' WEB_ORIGINS='https://GANTI.vercel.app'
expect 'batas run diisi' 0 'lengkap' AGENT_MAX_NEW_RUNS=40 AGENT_MAX_NEW_RUNS_PER_IP=500 AGENT_NEW_RUNS_WINDOW_MINUTES=1440
expect 'batas run bukan angka' 1 'AGENT_MAX_NEW_RUNS: harus bilangan bulat 1 sampai 500' AGENT_MAX_NEW_RUNS='dua puluh'
expect 'batas run di luar rentang' 1 'AGENT_MAX_CONCURRENT_RUNS: harus' AGENT_MAX_CONCURRENT_RUNS=21
expect 'batas run nol' 1 'AGENT_MAX_NEW_RUNS_PER_IP: harus' AGENT_MAX_NEW_RUNS_PER_IP=0
expect 'permintaan Gemini per menit nol' 1 'GEMINI_RPM_BUDGET: harus' GEMINI_RPM_BUDGET=0
expect 'selalu menyala' 0 'lengkap' API_ALWAYS_ON=true
expect 'selalu menyala dimatikan' 0 'lengkap' API_ALWAYS_ON=false
expect 'selalu menyala salah tulis' 1 'API_ALWAYS_ON: harus true atau false' API_ALWAYS_ON=ya
expect 'semua masalah sekaligus' 1 'DIRECT_DATABASE_URL: kosong' GCP_PROJECT_ID= DIRECT_DATABASE_URL=

exit "${failed}"
