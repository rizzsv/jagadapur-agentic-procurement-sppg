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
| Audit dihapus/diubah | `AuditEvent` append-only berantai hash per SPPG; repositori tanpa method ubah/hapus **dan** trigger Postgres yang menolak `UPDATE`/`DELETE`; tidak ada endpoint POST/PATCH/DELETE untuk audit (T-34) | Juri mengubah satu baris di DB, lalu `GET /audit/verify` → merah di nomor baris itu. Lihat §1a |

### 1a. Cara juri menguji jejak audit (T-34)

`GET /audit/verify` menghitung ulang seluruh rantai dapur aktif dari `seq = 1` dan menjawab:

```json
{
  "valid": true,
  "sppgId": "ckdapur…",
  "eventCount": 23,
  "lastSeq": 23,
  "lastHash": "9f2c…",
  "brokenAtSeq": null,
  "reason": null
}
```

**Langkah demo.** Jalankan satu run agen, pastikan `valid: true`, lalu coba rusak jejaknya:

1. **Lewat API.** Tidak ada jalannya. Tidak ada endpoint POST, PATCH atau DELETE untuk `AuditEvent` di mana pun di API — endpoint yang bisa menulis satu event dengan tangan adalah endpoint yang bisa memalsukannya.
2. **Lewat SQL biasa.** `UPDATE "AuditEvent" SET …` dan `DELETE FROM "AuditEvent"` ditolak trigger dengan pesan *"Tabel AuditEvent bersifat append-only"*. Hal yang sama berlaku untuk `AgentStep`.
3. **Lewat SQL dengan trigger dimatikan.** Yang ini berhasil mengubah barisnya — dan tidak menolong. `ALTER TABLE "AuditEvent" DISABLE TRIGGER "AuditEvent_append_only"`, ubah satu baris, nyalakan lagi, lalu panggil `GET /audit/verify`:

```json
{ "valid": false, "brokenAtSeq": 3, "lastSeq": 2, "reason": "Hash event 3 tidak cocok dengan isinya. Baris ini sudah diubah." }
```

Ubah `actorRole`-nya dari `PENGAWAS_KEUANGAN` jadi `KEPALA_SPPG`, atau isi `traceId` yang masih kosong, dan jawabannya sama lagi: setiap kolom selain `id` dan `createdAt` ada di dalam hash (DATA.md §1a). Ubah `afterHash`-nya saja alih-alih `data`-nya — digest yang menjamin sebuah `PurchaseOrder` — dan jawabannya sama: hash entitas ikut di-hash rantai (DATA.md §1a), jadi menyelaraskan digest dengan order yang sudah ditulis ulang justru yang memutus rantainya. Hapus satu baris alih-alih mengubahnya, dan jawabannya menyebut celah nomor urutnya. Perbaiki juga `hash` baris yang diubah, dan rantai tetap putus di baris **berikutnya**, karena baris berikutnya menyebut hash yang lama. Satu-satunya cara memalsukan jejak tanpa ketahuan adalah menulis ulang setiap event sesudahnya — dan `AGENT_RUN_STARTED` dari run berikutnya akan tetap tidak cocok.

Ketiga langkah ini ada sebagai test integrasi (`src/test/audit-chain.int-spec.ts`), jadi yang dijanjikan di sini diuji di CI, bukan cuma dijanjikan.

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
