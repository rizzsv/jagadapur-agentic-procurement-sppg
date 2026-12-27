#!/usr/bin/env bash
# Refuses a deploy whose configuration is missing or still example text, before
# anything is built, migrated or released (docs/DEPLOY_RUNBOOK.md).
#
# Reads the environment, lists every problem at once, and names variables only:
# a value is never printed, because one of them is a database password.
set -euo pipefail

problems=()
problem() { problems+=("$1: $2"); }

# Text a guide tells somebody to replace, in the forms this repo has used: words
# in capitals, or a value that begins with one. Whole words only, because a real
# name may contain them (dapur-pengganti, dapur-ganti-menu).
is_placeholder() {
  local capitals='(^|[^A-Za-z0-9])(PLACEHOLDER|GANTI|CHANGEME|EXAMPLE|USER|PASSWORD|HOST|PROJECT_ID|PROJECT_NUMBER|OWNER/REPO)([^A-Za-z0-9]|$)'
  [[ "$1" =~ [\<\>] || "$1" =~ ${capitals} || "${1,,}" =~ ^(placeholder|ganti|changeme)([^a-z0-9]|$) ]]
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

# optional_number NAME MIN MAX: the workflow has already filled in its default.
# The API refuses to start on a bad one, but only after the migrations have run.
optional_number() {
  local name="$1" min="$2" max="$3"
  local value="${!name:-}"
  if [[ -n "${value}" ]] && { [[ ! "${value}" =~ ^[1-9][0-9]{0,4}$ ]] || ((value < min || value > max)); }; then
    problem "${name}" "harus bilangan bulat ${min} sampai ${max}, atau hapus variable-nya untuk memakai default."
  fi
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

# The same bounds as apps/api/src/config/env.schema.ts.
optional_number AGENT_MAX_CONCURRENT_RUNS 1 20
optional_number AGENT_MAX_NEW_RUNS 1 500
optional_number AGENT_MAX_NEW_RUNS_PER_IP 1 500
optional_number AGENT_NEW_RUNS_WINDOW_MINUTES 1 1440
optional_number GEMINI_RPM_BUDGET 1 10000

# Anything but these two would quietly choose the free setting, or the paid one.
if [[ ! "${API_ALWAYS_ON:-false}" =~ ^(true|false)$ ]]; then
  problem API_ALWAYS_ON "harus true atau false, atau hapus variable-nya untuk memakai jatah gratis."
fi

if ((${#problems[@]} > 0)); then
  for line in "${problems[@]}"; do
    echo "::error title=Konfigurasi deploy belum siap::${line}"
  done
  echo "Deploy dihentikan sebelum apa pun dibangun atau diubah. Panduan: docs/DEPLOY_RUNBOOK.md" >&2
  exit 1
fi
echo 'Konfigurasi deploy lengkap.'
