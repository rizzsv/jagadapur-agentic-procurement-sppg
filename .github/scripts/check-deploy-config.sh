#!/usr/bin/env bash
# Refuses a deploy whose configuration is missing or still example text, before
# anything is built, migrated or released (docs/DEPLOY_RUNBOOK.md).
#
# Reads the environment, lists every problem at once, and names variables only:
# a value is never printed, because one of them is a database password.
set -euo pipefail

problems=()
problem() { problems+=("$1: $2"); }

# Text a guide tells somebody to replace, in the forms this repo has used.
is_placeholder() {
  [[ "$1" =~ [\<\>] || "${1^^}" =~ (PLACEHOLDER|GANTI|CHANGEME|EXAMPLE|USER:PASSWORD|PROJECT_ID|PROJECT_NUMBER|OWNER/REPO|@HOST) ]]
}

# require NAME WHERE PATTERN EXPECTED
require() {
  local name="$1" where="$2" pattern="$3" expected="$4"
  local value="${!name:-}"
  if [[ -z "${value}" ]]; then
    problem "${name}" "kosong. Isi di ${where}."
  elif is_placeholder "${value}"; then
    problem "${name}" "masih teks contoh. Ganti di ${where}."
  elif [[ ! "${value}" =~ ${pattern} ]]; then
    problem "${name}" "bentuknya salah. Harus ${expected}."
  else
    return 0
  fi
  return 1
}

variable='GitHub > Settings > Secrets and variables > Actions > Variables'
secret='GitHub > Settings > Secrets and variables > Actions > Secrets'

require GCP_PROJECT_ID "${variable}" '^[a-z][a-z0-9-]{4,28}[a-z0-9]$' \
  'ID project Google Cloud, bukan nama atau nomornya' || true
require GCP_WORKLOAD_IDENTITY_PROVIDER "${variable}" \
  '^projects/[0-9]+/locations/global/workloadIdentityPools/[a-z0-9-]+/providers/[a-z0-9-]+$' \
  'projects/NOMOR/locations/global/workloadIdentityPools/POOL/providers/PROVIDER' || true
require GCP_DEPLOY_SERVICE_ACCOUNT "${variable}" '^[a-z0-9-]+@[a-z0-9.-]+\.gserviceaccount\.com$' \
  'alamat email service account' || true

# Every origin on its own, because one bad entry stops the API from starting.
origin='https://[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+(:[0-9]+)?'
require WEB_ORIGINS "${variable}" "^${origin}(, *${origin})*\$" \
  'https://domain tanpa garis miring di ujung, dipisah koma kalau lebih dari satu' || true

if require DIRECT_DATABASE_URL "${secret}" '^postgres(ql)?://[^:@/]+:[^@/]+@[^/]+/.+' \
  'connection string Postgres lengkap'; then
  # Prisma holds a session lock while it migrates, and a pooled connection may
  # hand the next statement to another session.
  if [[ "${DIRECT_DATABASE_URL}" == *-pooler.* ]]; then
    problem DIRECT_DATABASE_URL 'memakai host -pooler. Pakai connection string direct dari Neon.'
  fi
fi

if ((${#problems[@]} > 0)); then
  for line in "${problems[@]}"; do
    echo "::error title=Konfigurasi deploy belum siap::${line}"
  done
  echo "Deploy dihentikan sebelum apa pun dibangun atau diubah. Panduan: docs/DEPLOY_RUNBOOK.md" >&2
  exit 1
fi
echo 'Konfigurasi deploy lengkap.'
