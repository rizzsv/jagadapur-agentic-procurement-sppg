# T-43 · Bayar tagihan lewat G4

Gunakan Bash di WSL dari root repo, Docker Compose lokal, dan database **baru**. Jangan pakai database demo. Kalau `t43_smoke` sudah ada, pilih nama lain di semua perintah. Pembayarannya simulator dan datanya sintetis. Panduan ini memakai mode `manual`, tanpa Gemini.

Tagihan dari seed:

| Tagihan | Yang diharapkan |
|---|---|
| `INV-SUP-BUAH-10-0021` | Rekening cocok. Terjadwal setelah dua persetujuan |
| `INV-SUP-SEGAR-07-0022` | Rekening berubah sejak pembayaran periode 3. Ditolak sebelum G4 terbuka |
| `INV-SUP-BAYARGAGAL-05-0023` | Disetujui, lalu ditolak simulator |

## Terminal 1: API

```bash
set -e
docker start dapurjaga-postgres || docker compose up -d --wait postgres
docker exec dapurjaga-postgres createdb -U dapurjaga t43_smoke
export DATABASE_URL=$(docker exec dapurjaga-postgres sh -c 'echo postgresql://$POSTGRES_USER:$POSTGRES_PASSWORD@127.0.0.1:5432/t43_smoke')
export DIRECT_DATABASE_URL="$DATABASE_URL"
node -e 'const u=new URL(process.env.DATABASE_URL);console.log(u.host,u.pathname);if(u.hostname!=="127.0.0.1"||u.pathname!=="/t43_smoke")process.exit(1)'
pnpm --filter @dapurjaga/api exec prisma migrate deploy
pnpm --filter @dapurjaga/api exec prisma db seed
pnpm build
```

```bash
PORT=8143 AGENT_MODE=manual DEMO_ENDPOINTS=true DEMO_AS_OF=2027-01-04 node apps/api/dist/main.js
```

## Terminal 2: buka run dan baca kartunya

Yang meminta adalah Pengawas Keuangan. Nomor tagihan harus tertulis di tujuan run.

```bash
api=http://127.0.0.1:8143/api/v1
login43() {
  curl -fsS "$api/auth/demo-login" -H 'Content-Type: application/json' -d "{\"role\":\"$1\"}" |
    node -pe 'JSON.parse(require("fs").readFileSync(0)).accessToken'
}
start43() {
  curl -fsS "$api/agent-runs" -H "Authorization: Bearer $maker" -H 'Content-Type: application/json' \
    -d "{\"goal\":\"Bayar tagihan $1.\"}" | node -pe 'JSON.parse(require("fs").readFileSync(0)).runId'
}
follow43() {
  timeout 20 curl -fsSN "$api/agent-runs/$run/stream" -H "Authorization: Bearer $maker" || true
}
check43() {
  docker exec -i dapurjaga-postgres psql -U dapurjaga -d t43_smoke -v run="$run" <<'SQL'
BEGIN READ ONLY;
SELECT id,status,phase,"errorCode","stoppedReason" FROM "AgentRun" WHERE id=:'run';
SELECT a.gate,a.status,d.role,d.decision FROM "Approval" a
LEFT JOIN "ApprovalDecision" d ON d."approvalId"=a.id WHERE a."runId"=:'run' ORDER BY d."createdAt";
SELECT i.number,i.status AS tagihan,p.status AS pembayaran,p."failureReason",o.status AS outbox,o.attempts
FROM "Approval" a JOIN "OutboxMessage" o ON o."approvalId"=a.id
JOIN "Invoice" i ON i.id=o.payload->'request'->>'invoiceId' LEFT JOIN "Payment" p ON p."invoiceId"=i.id
WHERE a."runId"=:'run';
SELECT seq,action,"actorType","actorRole" FROM "AuditEvent"
WHERE "runId"=:'run' AND (action LIKE 'APPROVAL%' OR action LIKE 'PAYMENT%') ORDER BY seq;
COMMIT;
SQL
}
maker=$(login43 PENGAWAS_KEUANGAN)
run=$(start43 INV-SUP-BUAH-10-0021)
echo "$run"
follow43
```

Stream menampilkan `approval.requested` G4. Perintah `follow43` selesai sendiri paling lama 20 detik. Kartu di bawah sengaja tidak mencetak data rekening, hanya status cocoknya. Cocokkan nomor tagihan, pemasok, jumlah, dan `accountMatches`.

```bash
card43() {
  curl -fsS "$api/approvals/$g4" -H "Authorization: Bearer $token" | node -e '
const c=JSON.parse(require("fs").readFileSync(0))
console.log(JSON.stringify(c,(k,v)=>/^bankAccount/.test(k)?undefined:v,2))'
}
decide43() {
  token=$(login43 "$1")
  card43
  hash=$(card43 | node -pe 'JSON.parse(require("fs").readFileSync(0)).payloadHash')
  read -rp "Ketik SETUJU sebagai $1 " pilihan
  if [[ "$pilihan" == SETUJU ]]; then
    curl -fsS "$api/approvals/$g4/decision" -H "Authorization: Bearer $token" \
      -H 'Content-Type: application/json' -d "{\"decision\":\"APPROVE\",\"payloadHash\":\"$hash\"}"
    echo
  fi
}
read -rp 'approvalId G4 ' g4
```

## Dua persetujuan oleh manusia

Urutannya bebas. Yang wajib: dua orang, dua peran.

```bash
decide43 KEPALA_SPPG
check43
```

Setelah keputusan pertama: approval masih `PENDING`, run `WAITING_APPROVAL`, tabel pembayaran kosong.

```bash
decide43 MITRA
check43
```

Setelah keputusan kedua: approval `APPROVED`, run `RESUMABLE`, tabel pembayaran masih kosong. Disetujui belum berarti dibayar.

## Lanjutkan setelah API dimulai ulang

Hentikan API di Terminal 1 dengan Ctrl+C, jalankan lagi perintah `node` yang sama, tunggu sampai siap, lalu di Terminal 2:

```bash
follow43
check43
```

ID run tetap sama. Harapkan run `COMPLETED`, approval `CONSUMED`, satu baris pembayaran `SENT` dengan outbox `SENT`, tagihan `PAID`, dan jejak `APPROVAL_CONSUMED`, `PAYMENT_QUEUED`, `PAYMENT_SENT`. `PAYMENT_SENT` ditulis hanya setelah simulator menerima.

## Rekening berubah

```bash
run=$(start43 INV-SUP-SEGAR-07-0022)
echo "$run"
follow43
check43
```

Harapkan run `STOPPED` dengan `BANK_ACCOUNT_CHANGED`, jejak `PAYMENT_BLOCKED`, tanpa approval dan tanpa pembayaran. Perubahan di antara dua keputusan dan sesudah masuk antrean diuji di `apps/api/src/modules/outbox/payment.int-spec.ts`.

Untuk kegagalan simulator, ulangi langkah positif dengan `INV-SUP-BAYARGAGAL-05-0023`. Harapkan pembayaran `FAILED` dan ringkasan run menyebut alasannya.

## Ayam kurang 8 kg: klaim, cocok, bayar sisanya (T-50)

Tagihan `INV-SUP-PROTEIN-11-0007` menagih 100 kg (Rp4.000.000), yang datang 92 kg. Cocokkan dulu tanpa klaim:

```bash
goal43() {
  curl -fsS "$api/agent-runs" -H "Authorization: Bearer $maker" -H 'Content-Type: application/json' \
    -d "{\"goal\":\"$1\"}" | node -pe 'JSON.parse(require("fs").readFileSync(0)).runId'
}
ayam43() {
  curl -fsS "$api/invoices" -H "Authorization: Bearer $maker" | node -pe '
const i=JSON.parse(require("fs").readFileSync(0)).invoices.find((x)=>x.number==="INV-SUP-PROTEIN-11-0007")
JSON.stringify({status:i.status,matchResult:i.matchResult},null,2)'
}
run=$(goal43 'Cocokkan semua tagihan.')
follow43
ayam43
```

Harapkan 6 cocok dan 3 masuk antrean pengecualian. Tagihan ayam `DISPUTED` dengan saran mengajukan klaim G3.

```bash
run=$(goal43 'Tindak lanjuti barang kurang PO-2026-12-0007')
follow43
read -rp 'approvalId G3 ' g4
decide43 KEPALA_SPPG
follow43
run=$(goal43 'Cocokkan tagihan INV-SUP-PROTEIN-11-0007')
follow43
ayam43
```

Harapkan klaim diterima portal, lalu tagihan ayam `MATCHED` dengan `creditRupiah` `320000` dan `payableRupiah` `3680000`.

```bash
run=$(start43 INV-SUP-PROTEIN-11-0007)
follow43
read -rp 'approvalId G4 ' g4
decide43 KEPALA_SPPG
decide43 MITRA
follow43
check43
```

Harapkan kartu G4 meminta Rp3.680.000, pembayaran `SENT`, dan tagihan `PAID`.

## Smoke Gemini

Pakai database baru, lalu jalankan API dengan kunci Gemini:

```bash
read -rs -p 'Gemini API key ' GEMINI_API_KEY
export GEMINI_API_KEY
PORT=8143 AGENT_MODE=live DEMO_ENDPOINTS=true DEMO_AS_OF=2027-01-04 node apps/api/dist/main.js
```

Ulangi dari Terminal 2. Status saat PR T-43 dibuka: **belum dijalankan**.
