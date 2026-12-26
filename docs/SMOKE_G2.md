# T-42 · Gemini sampai G1 lewat G2

Gunakan Bash di WSL dari root repo, Node dan pnpm sesuai repo, Docker Compose lokal, dan database **baru**. Jangan pakai database demo. Pilih nama baru di semua perintah jika `t42_smoke` sudah ada. Uji otomatis memakai `manual`. Untuk gladi tanpa Gemini, ganti `live` dengan `manual` dan lewati pembacaan kunci. API demo mendengarkan di semua antarmuka, gunakan mesin lokal terisolasi.

## Terminal 1

```bash
set -e
docker compose up -d postgres
docker exec dapurjaga-postgres createdb -U dapurjaga t42_smoke
export DATABASE_URL=$(docker exec dapurjaga-postgres sh -c 'echo postgresql://$POSTGRES_USER:$POSTGRES_PASSWORD@127.0.0.1:5432/t42_smoke')
export DIRECT_DATABASE_URL="$DATABASE_URL"
node -e 'const u=new URL(process.env.DATABASE_URL);console.log(u.host,u.pathname);if(u.hostname!=="127.0.0.1"||u.pathname!=="/t42_smoke")process.exit(1)'
pnpm --filter @dapurjaga/api exec prisma migrate deploy
pnpm --filter @dapurjaga/api exec prisma db seed
pnpm build
read -rs -p 'Gemini API key ' GEMINI_API_KEY
export GEMINI_API_KEY
PORT=8142 AGENT_MODE=live DEMO_ENDPOINTS=true DEMO_AS_OF=2027-01-04 node apps/api/dist/main.js
```

## Terminal 2

Minta seluruh periode secara sengaja. Stok beras premium cukup untuk satu hari saja. Di seed ini tiga baris melampaui HET Rp14.900. Tunggu `approval.requested` G2, lalu hentikan curl dengan Ctrl+C. Simpan ID run. Jika run berhenti, baca alasan dan jangan ajukan keputusan lain.

```bash
api=http://127.0.0.1:8142/api/v1
login42() {
  curl -fsS "$api/auth/demo-login" -H 'Content-Type: application/json' -d "{\"role\":\"$1\"}" |
    node -pe 'JSON.parse(require("fs").readFileSync(0)).accessToken'
}
maker=$(login42 PENGAWAS_KEUANGAN)
run=$(curl -fsS "$api/agent-runs" -H "Authorization: Bearer $maker" -H 'Content-Type: application/json' \
  -d '{"goal":"Siapkan belanja satu periode. Pertahankan alokasi jika R1 di atas HET dan minta pengecualian G2 dengan alasan."}' |
  node -pe 'JSON.parse(require("fs").readFileSync(0)).runId')
echo "$run"
follow42() {
  curl -fsSN "$api/agent-runs/$run/stream" -H "Authorization: Bearer $maker"
}
follow42
```

Baca kartu dengan akun demo Kepala SPPG. Periksa run, tanggal, bahan, alasan, `checkedSeq`, harga, dan hash. Setiap pengecualian harus R1 BLOCK di atas HET. Jangan lanjut jika tidak cocok.

```bash
read -rp 'approvalId G2 ' g2
headToken=$(login42 KEPALA_SPPG)
card=$(curl -fsS "$api/approvals/$g2" -H "Authorization: Bearer $headToken")
hash=$(printf '%s' "$card" | RUN="$run" node -e '
const c=JSON.parse(require("fs").readFileSync(0))
if(c.status!=="PENDING" || c.payload.gate!=="G2" || c.payload.runId!==process.env.RUN) process.exit(1)
console.log(c.payloadHash)')
printf '%s\n' "$card" | python3 -m json.tool
```

Hanya manusia yang memutuskan. Jika setuju, jalankan di terminal yang sama. Stream bisa memutar ulang G2. Tunggu G1 baru lalu Ctrl+C. Jangan setujui G1.

```bash
read -rp 'Ketik SETUJU untuk G2 ini ' pilihan
if [[ "$pilihan" == SETUJU && ${#hash} == 64 ]]; then
  curl -fsS "$api/approvals/$g2/decision" -H "Authorization: Bearer $headToken" \
    -H 'Content-Type: application/json' -d "{\"decision\":\"APPROVE\",\"payloadHash\":\"$hash\"}" && follow42
fi
```

Jalankan kueri sebelum dan sesudah keputusan. Harapkan `NEEDS_EXCEPTION` lalu `PASS_WITH_WARNINGS` dengan R1 yang sama bertanda `excepted=true`, G1 pending, run tetap `SOURCE / WAITING_APPROVAL`, jumlah cocok sama dengan jumlah PO di G1, terkirim dan outbox nol. Catat model tiap langkah termasuk jika beralih ke cadangan.

```bash
docker exec -i dapurjaga-postgres psql -U dapurjaga -d t42_smoke -v run="$run" <<'SQL'
BEGIN READ ONLY;
SELECT status,phase,"promptVersion" FROM "AgentRun" WHERE id=:'run';
SELECT id,gate,status FROM "Approval" WHERE "runId"=:'run';
SELECT seq,data->>'verdict',f->>'code',f->>'excepted',f->'facts'->>'unitPriceRupiah'
FROM "AuditEvent" CROSS JOIN LATERAL jsonb_array_elements(data->'findings') f
WHERE "runId"=:'run' AND action='COMPLIANCE_CHECKED' AND f->>'outcome'='BLOCK' ORDER BY seq;
SELECT sequence,"toolName",model FROM "AgentStep" WHERE "agentRunId"=:'run' ORDER BY sequence;
SELECT count(*) AS outbox FROM "OutboxMessage";
SELECT count(*) AS cocok, count(*) FILTER (WHERE p.status='SENT' OR p."sentAt" IS NOT NULL) AS terkirim
FROM "Approval" a CROSS JOIN LATERAL jsonb_array_elements(a.payload->'orders') o
JOIN "PurchaseOrder" p ON p.id=o->>'poDraftId' WHERE a."runId"=:'run' AND a.gate='G1';
COMMIT;
SQL
```
