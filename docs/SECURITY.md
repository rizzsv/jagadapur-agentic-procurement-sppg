# Keamanan

> Prinsip: agen boleh salah, sistem tidak boleh. Setiap aksi uang lewat gerbang manusia yang diverifikasi server.

## 1. Ancaman dan kontrol

| Ancaman | Kontrol | Bukti saat demo |
|---|---|---|
| Agen mengirim PO tanpa persetujuan | Tool `send_purchase_orders` wajib `approvalId` valid; executor cek hash, status, kedaluwarsa | Tombol "Uji juri": PO tanpa approval → 403 |
| Isi PO diubah setelah disetujui | Hash SHA-256 payload kanonik; beda 1 rupiah = ditolak | Ubah qty di DB → kirim gagal |
| Approval dipakai dua kali | Status `CONSUMED`, idempotency key `${approvalId}:${tool}` | Retry tidak menggandakan PO |
| Pembuat menyetujui sendiri | maker ≠ checker di server | Login Rina tidak bisa setujui G1 miliknya |
| Rekening pemasok diganti (penipuan) | G4 selalu tolak pembayaran jika rekening berubah; butuh verifikasi manual di luar sistem | Skenario gangguan #4 |
| Prompt injection lewat data pemasok/nota | Data luar dibungkus sebagai data, bukan instruksi; aturan R1–R10 di kode, bukan di prompt; tool tulis hanya lewat gerbang | Skenario gangguan #5 **[Usulan]** |
| Barang terlarang (R4) | Validasi deterministik, tidak bisa dikecualikan | Minyakita ditolak |
| Kebocoran rahasia | Secret Manager, `.env` di-ignore, secret scan di CI | Repo publik bersih |
| Penyalahgunaan endpoint publik | Rate limit, CORS allowlist, ukuran body dibatasi | – |
| Biaya LLM meledak | Batas 40 tool call, 5 mnt/run, rate limit run, budget alert | – |
| Audit dihapus/diubah | `AuditEvent` append-only, tanpa endpoint ubah/hapus | Halaman audit per run |

## 2. Autentikasi dan otorisasi

- Akun demo hasil seed (Rina, Dimas, Mitra), login lewat `POST /auth/demo-login`.
- JWT HS256, umur pendek (mis. 8 jam), dikirim lewat header `Authorization: Bearer`. Tidak pakai cookie → tidak perlu CSRF token.
- Otorisasi per role di guard NestJS **dan** di service (defense in depth).
- Kredensial demo boleh ditulis di README (wajib guidebook) karena **hanya** membuka data sintetis.

## 3. Aturan wajib

1. Tidak ada secret, token, nomor HP, atau data pribadi asli di repo, issue, log, atau screenshot.
2. Semua input divalidasi Zod di batas sistem (HTTP, tool argument, output LLM).
3. Output LLM tidak pernah langsung dieksekusi: selalu lewat tool executor + rule engine.
4. Query lewat Prisma; raw SQL hanya dengan parameter (`$queryRaw` tagged template).
5. `helmet`, CORS hanya domain frontend, body limit (mis. 1 MB).
6. Error ke klien tanpa stack trace; detail hanya di log server dengan `traceId`.
7. Log tidak memuat JWT, API key, rekening lengkap, atau isi prompt penuh berisi data sensitif.
8. Dependency dipin + lockfile; cek `pnpm audit` sebelum freeze.
9. Endpoint `/demo/*` dan `/mock/*` hanya aktif jika `DEMO_MODE=true`.

## 4. Respons insiden (masa lomba)

| Kejadian | Langkah |
|---|---|
| Secret bocor ke repo | Rotasi secret di Secret Manager **dulu**, baru bersihkan riwayat; redeploy |
| API key Gemini disalahgunakan | Cabut key, buat baru, isi ulang (boleh setelah freeze) |
| Data demo dirusak pengunjung | `demo:reset` |
