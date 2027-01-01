# T-51 · Kunci periode 3 lewat G5

Gunakan Bash di WSL dari root repo dan database **baru**, jangan database demo. Semua datanya sintetis. Panduan ini memakai mode `manual`, tanpa Gemini, dan melanjutkan perintah bantu dari [SMOKE_G4.md](SMOKE_G4.md).

## Siapkan

1. Ikuti "Terminal 1" di SMOKE_G4.md sampai `pnpm build`. Ganti `t43_smoke` kalau nama itu sudah dipakai.
2. Jalankan API dengan batas run yang lebih longgar. Alur ini butuh lima run, sedangkan bawaannya empat run per 6 jam untuk satu alamat:

```bash
PORT=8143 AGENT_MODE=manual DEMO_ENDPOINTS=true DEMO_AS_OF=2027-01-04 \
  AGENT_MAX_NEW_RUNS_PER_IP=50 AGENT_MAX_NEW_RUNS=50 node apps/api/dist/main.js
```

3. Di Terminal 2, tempel fungsi `login43`, `start43`, `follow43`, `card43`, `decide43`, dan `goal43` dari SMOKE_G4.md, lalu:

```bash
maker=$(login43 PENGAWAS_KEUANGAN)
periode3=$(docker exec dapurjaga-postgres psql -U dapurjaga -d t43_smoke -Atc 'SELECT id FROM "Period" WHERE sequence=3')
laporan() {
  curl -fsS "$api/reports/$periode3" -H "Authorization: Bearer $maker" | node -pe '
const r=JSON.parse(require("fs").readFileSync(0))
JSON.stringify({pagu:r.paguRupiah,realisasi:r.realisasiRupiah,sisa:r.carryOutRupiah,pengecualian:r.exceptions.length,terbuka:r.openItems,hash:r.reportHash,lockedAt:r.lockedAt,lockedBy:r.lockedBy},null,2)'
}
```

## Belum bisa dikunci

```bash
laporan
run=$(goal43 'Tutup periode 3')
follow43
```

Harapkan laporan draf dengan satu pekerjaan terbuka, yaitu `INV-SUP-PROTEIN-11-0007` belum dicocokkan. Run berhenti dengan `PERIOD_NOT_CLOSABLE` dan tidak ada approval.

## Bereskan, lalu kunci

Jalankan bagian ayam di SMOKE_G4.md: klaim G3, cocokkan, bayar Rp3.680.000 lewat G4. Setelah itu:

```bash
run=$(goal43 'Tutup periode 3')
follow43
read -rp 'approvalId G5 ' g4
decide43 KEPALA_SPPG
follow43
laporan
```

Harapkan kartu G5 dengan realisasi Rp4.380.000 dan sisa dana Rp271.620.000. Sesudah disetujui, `lockedAt` dan `lockedBy` terisi dan `hash` sama dengan `payload.report.reportHash` di kartu.

## Sesudah terkunci

```bash
curl -sS -w '\n%{http_code}\n' "$api/agent-runs" -H "Authorization: Bearer $maker" \
  -H 'Content-Type: application/json' -d '{"goal":"Tutup periode 3"}'
```

Harapkan 409 `PERIOD_LOCKED`. Jalur write lain diuji di `apps/api/src/test/period-lock.int-spec.ts`. `demo:reset` membuka periode 3 lagi.

Status saat PR T-51 dibuka: langkah manual ini **belum dijalankan**; alur yang sama lolos di `apps/api/src/test/period-close.int-spec.ts`.
