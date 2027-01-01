# Keamanan

> Prinsip: agen boleh salah, sistem tidak boleh. Setiap aksi uang lewat gerbang manusia yang diverifikasi server.

## 1. Ancaman dan kontrol

| Ancaman | Kontrol | Bukti saat demo |
|---|---|---|
| Agen mengirim PO tanpa persetujuan | Setiap tool kelas `external` lewat `ApprovalGateService` sebelum handler-nya jalan: `approvalId` ada, gerbangnya cocok dengan tool, status `APPROVED`, belum `CONSUMED`, belum lewat 12 jam, dan hash muatan yang dibangun ulang dari basis data masih sama. Registry gagal tertutup: tanpa gerbang terpasang, tool `external` ditolak, bukan dijalankan (T-38) | Panggil tool eksternal tanpa `approvalId` → **403 `APPROVAL_REQUIRED`**, dan `GET /agent-runs/:id/audit` memuat `APPROVAL_GATE_REJECTED` dengan kode itu. Juri bisa juga menyetujui G1, lalu mengubah satu harga PO di DB, lalu mengirim → **422 `APPROVAL_HASH_MISMATCH`** |
| Isi PO diubah setelah disetujui | Hash SHA-256 payload kanonik, dibangun ulang dari basis data saat eksekusi dan dibandingkan sebagai hash — bukan per field, jadi tidak ada field yang bisa lupa diperiksa; beda 1 rupiah = ditolak | Ubah qty di DB → kirim gagal 422 |
| Approval dipakai dua kali | `UPDATE … WHERE status = 'APPROVED' AND consumedAt IS NULL` di dalam transaksi handler; jumlah barisnya adalah jawabannya, jadi dua eksekusi paralel hanya meloloskan satu. Ditambah idempotency key `${approvalId}:send_purchase_orders:${poId}` per PO di outbox | Pakai `approvalId` yang sama dua kali → **409 `APPROVAL_CONSUMED`**; retry tidak menggandakan PO |
| Klaim ke pemasok dinaikkan atau diajukan tanpa izin | Baris dan nilai G3 dihitung server dari penerimaan dan harga PO, lalu dibangun ulang sebelum klaim diantrekan. `propose_return` hanya menerima G3 | Lihat §1b |
| Pembuat menyetujui sendiri | `Approval.createdById` = orang yang memulai run; pemutus dicocokkan dengannya di server, sebelum hash diperiksa, supaya orang yang tidak berhak tidak bisa menyimpulkan apakah isi yang ia pegang masih mutakhir | Login Rina lalu setujui G1 run miliknya → **403 `SELF_APPROVAL_FORBIDDEN`**. Login MITRA → **403 `APPROVAL_ROLE_FORBIDDEN`** |
| Rekening pemasok diganti (penipuan) | G4 selalu tolak pembayaran jika rekening berubah; butuh verifikasi manual di luar sistem | Skenario gangguan #4 |
| Prompt injection lewat teks pemasok, portal, tagihan, catatan penerimaan, alasan penolak, atau laporan periode | **[Selesai]** (T-55) Daftar tool per jenis run dan fase jadi batas keras; tool eksternal hanya lewat gerbang; aturan R1–R10 di kode. Semua teks luar dibungkus sebagai data dan teks yang memberi perintah ditandai di audit (AI_AGENT.md §7) | Skenario gangguan #5, [SMOKE_INJECTION.md](SMOKE_INJECTION.md). Test: `src/test/prompt-injection.int-spec.ts` memakai model terskrip yang menuruti jebakan, dan tidak ada PO, klaim, atau pembayaran yang keluar serta tidak ada periode yang terkunci tanpa approval; `run-tools.spec.ts` untuk daftar tool |
| Barang terlarang (R4) | Validasi deterministik, tidak bisa dikecualikan | Minyakita ditolak |
| Kebocoran rahasia | Secret Manager, `.env` di-ignore, secret scan di CI | Repo publik bersih |
| Penyalahgunaan endpoint publik | `POST /auth/demo-login` dibatasi 30 per menit per alamat IP; CORS allowlist; ukuran body dibatasi | Login ke-31 dalam semenit → **429 `RATE_LIMITED`** |
| Biaya LLM meledak | Batas 40 tool call dan 5 menit per run; maksimal 2 run bersamaan dan 10 run baru per 6 jam **untuk semua pengunjung**, dihitung dari database; 4 run baru per 6 jam per alamat IP; budget alert | `POST /agent-runs` lewat batas → **429 `RATE_LIMITED`** dengan waktu tunggunya |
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

### 1b. Cara juri menguji G3 (T-49)

Mulai run sebagai Rina dengan tujuan "Tindak lanjuti barang kurang PO-2026-12-0007". Kartu G3 menunjukkan ayam kurang 8 kg, Rp320.000.

| Coba | Jawaban |
|---|---|
| Rina atau Mitra memutuskan G3 | 403 `SELF_APPROVAL_FORBIDDEN` atau `APPROVAL_ROLE_FORBIDDEN` |
| Dimas menyetujui, lalu `receivedQuantity` di `GoodsReceipt` atau harga di baris PO diubah di database sebelum stream dibuka lagi | `propose_return` dijawab 422 `APPROVAL_HASH_MISMATCH`; `SupplierClaim` tetap kosong dan jejak memuat `APPROVAL_GATE_REJECTED` |
| G1 atau G4 dipakai untuk `propose_return`, atau G3 untuk `send_purchase_orders` atau `schedule_payment` | 403 `APPROVAL_REQUIRED` |
| Approval yang sama dipakai dua kali, juga bersamaan | 409 `APPROVAL_CONSUMED`; tetap satu klaim dan satu pesan |

Penolakan oleh gerbang tidak punya endpoint sendiri: tool hanya dipanggil dari dalam run. Baris ketiga dan keempat dibuktikan `apps/api/src/modules/outbox/claim.int-spec.ts`.

## 2. Autentikasi dan otorisasi

- Akun demo hasil seed (Rina, Dimas, Mitra), login lewat `POST /auth/demo-login`.
- JWT HS256 berumur **12 jam** (ADR-006), dikirim lewat header `Authorization: Bearer`. Tidak pakai cookie → tidak perlu CSRF token.
- Otorisasi per role di guard NestJS **dan** di service (defense in depth).
- Kredensial demo boleh ditulis di README (wajib guidebook) karena **hanya** membuka data sintetis.

### Yang dikunci di KAN-31

**Ini bukan autentikasi produksi, dan itu disebut keras-keras.** Tidak ada kata sandi: meminta sebuah peran berarti diberi akun seed peran itu. Batasan ini ada di Bab G guidebook, bukan disembunyikan.

**Token hanya lewat header.** Tidak ada cookie, dan tidak ada query parameter — yang terakhir adalah cara ternyaman mengautentikasi `EventSource`, sekaligus cara token berakhir di access log, log proxy, dan riwayat browser. Panel memakai `fetch` streaming yang bisa menyetel header (ADR-005), dan ada test integrasi yang memastikan token di query parameter dijawab 401.

**Isi token: `sub`, `sppgId`, `role`, `iat`, `exp`. Tidak ada nama atau email.** JWT bisa dibaca siapa pun yang memegangnya dan berakhir di penyimpanan browser; nama satu kueri saja dari satu-satunya route yang menampilkannya. Ada unit test yang mengunci daftar klaim itu.

**`sppgId` selalu dari token.** Itu satu-satunya kontrol akses antar dapur yang ada. `GET /periods/:id/dashboard` menaruhnya di dalam `where`, jadi "bukan milikmu" dan "tidak ada" sama-sama 404; membedakannya akan mengkonfirmasi bahwa sebuah id itu ada kepada orang yang belum tentu boleh melihatnya.

**Semua kegagalan token dijawab sama.** Hilang, palsu, atau kedaluwarsa → satu 401 dengan satu pesan. Menyebutkan yang mana akan memberi tahu penyerang apakah token yang ia pegang pernah sah. Alasannya dicatat di log level debug.

**Verifikasi tidak membaca `alg` dari header.** Header itu dikendalikan penyerang, dan menghormatinya adalah lubang `alg: none`. Verifier ini hanya tahu HS256. Tanda tangan dibandingkan dengan `timingSafeEqual`, panjangnya dicek lebih dulu karena fungsi itu melempar pada panjang berbeda.

**`JWT_SECRET` di luar production boleh kosong**, dan API memakai kunci pengembangan yang **ada di dalam kode** (`INSECURE_DEV_JWT_SECRET`). Itu disengaja: kunci lemah yang tidak disebut siapa pun persis begitulah cara ia sampai ke production. `git grep` menemukannya, namanya mengatakan apa adanya, API memperingatkan di log saat memakainya, dan `parseEnv` menolak start production tanpa `JWT_SECRET`.

**Token yang kedaluwarsa karena akunnya dinonaktifkan ditolak di route yang bertindak.** JWT itu stateless — itulah yang membuatnya murah — jadi menonaktifkan akun atau menurunkan peran seseorang tidak berpengaruh sampai token mereka habis, hingga dua belas jam kemudian. Untuk membaca, jendela itu biaya yang diterima. Untuk `POST /agent-runs` tidak: ia satu-satunya panggilan yang melepas agen ke sebuah periode, dan dua belas jam itu lama untuk tidak bisa menghentikan seseorang. `ActiveUserGuard` membaca ulang pengguna di route itu saja dan membandingkan peran serta dapurnya dengan klaim token, karena pengguna yang diturunkan perannya masih memegang token yang mengatakan ia Pengawas Keuangan. Dipasang per route, bukan global: secara global ia satu kueri di setiap request, koneksi SSE termasuk, untuk menutup jendela yang hanya penting di tempat sesuatu dimulai. Write berhak lain (persetujuan T-38) memasang guard yang sama, bukan menyalin ceknya. `GET /me` membaca ulang karena alasan yang sama.

**CORS tidak pernah `*`.** Origin dari `WEB_ORIGINS`. API yang membaca bearer token dengan origin wildcard mengundang halaman mana pun membelanjakan token yang pernah diberikan kepadanya. Test integrasi memastikan preflight dari origin asing tidak mendapat header `Access-Control-Allow-Origin`.

**Endpoint demo mati secara bawaan dan 404 saat mati.** `GET /demo/agent-run-sample/stream` `@Public()` karena gunanya justru bisa dipanggil sebelum login bekerja — tetapi modulnya tidak di-import kecuali `DEMO_ENDPOINTS=true`, jadi di production ia route yang **tidak ada**, bukan route terbuka yang harus diingat untuk dijaga. Ia menyajikan berkas yang di-commit: tidak ada run id, dapur, atau pengguna di dalamnya, jadi tidak ada yang bisa dipelajari pemanggil anonim. **Di production biarkan `false`**, kecuali sengaja dinyalakan selama jendela penjurian dan dimatikan lagi sesudahnya.

`/mock/*` juga `@Public()`, dengan alasan yang sama bentuknya: pihak luar tiruan tidak punya login DapurJaga. Gerbang sesungguhnya tetap `DEMO_MODE`, yang membuatnya 404 di production.

### Batas pemakaian demo publik

Login demo terbuka, jadi siapa pun bisa memulai run yang memanggil Gemini.

- **Batas run global yang menjaga kuota harian Gemini**, atau biayanya kalau nanti berbayar. Semua orang memakai akun yang sama, jadi batas per akun akan menghukum semua orang, dan batas per IP bisa dilewati dengan berganti alamat.
- **Batas per IP yang menjaga giliran.** Satu alamat paling banyak memulai 4 dari 10 run. Alamat IPv6 dihitung per jaringan /64, karena satu ponsel punya seluruh /64 itu. Hitungannya di memori, jadi hilang saat restart; batas global tidak.
- **Yang ditolak tidak memakan jatah siapa pun.** Tujuan pembayaran tanpa nomor tagihan ditolak `400` sebelum baris run ditulis, dengan aturan yang sama dengan orkestrator (`findGoalRefusal`). Permintaan yang tidak menghasilkan run mengembalikan jatah alamatnya. Run yang sudah dimulai selalu dihitung, juga kalau gagal, karena mungkin sudah memanggil Gemini.
- **Hitungannya di database, di bawah kunci.** `POST /agent-runs` mengambil advisory lock, menghitung, lalu menulis barisnya di transaksi yang sama. Dua puluh permintaan serentak meloloskan tepat sebanyak sisa jatahnya, dan restart tidak mengembalikan jatah.
- **Melanjutkan run tidak dibatasi.** Run yang disetujui sudah diterima saat dimulai; menolaknya akan menelantarkan PO yang sudah disetujui.
- **Alamat IP dibaca dari kanan.** Isi kiri `X-Forwarded-For` ditulis pemanggil sendiri. Express hanya memercayai `TRUST_PROXY_HOPS` entri paling kanan: 1 di Cloud Run, 0 di lokal.
- **Run yang menunggu approval** tidak dihitung sebagai run bersamaan, tetapi tetap dihitung di jendela 6 jam. Saat dilanjutkan ia dihitung bersamaan lagi, walau tidak pernah ditolak.
- **Batas yang disadari:**
  - Tiga alamat IP cukup untuk menghabiskan 10 run.
  - Menutup dan membuka panel berulang kali membuat run membayar giliran modelnya lagi. Batasnya 10 kali per run.
  - Di Gemini free tier, tujuan yang diketik pengunjung ikut dipakai Google (INFRA.md §8). Jangan mengetik data asli.
  - Satu orang bisa mengisi kedua tempat run bersamaan. Empat run-nya, dua sekaligus, menahan tempat itu paling lama sekitar 10 menit per jendela sampai G1. Menolak atau menyetujui lalu melanjutkan run menambah waktu, karena setiap lanjutan mendapat batas 5 menit sendiri.
  - Juri di satu Wi-Fi berbagi satu jatah 4 run.
  - Owner bisa mengubah angkanya tanpa mengubah kode (INFRA.md §6).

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
| Pengunjung menekan `POST /demo/reset` di tengah demo | Route tidak ada kecuali `DEMO_ENDPOINTS=true`, butuh `KEPALA_SPPG`, satu kali per 30 detik. **Peran bukan pagar yang kuat**: login demo terbuka untuk siapa pun (ADR-006). Nyalakan hanya selama dibutuhkan; di luar itu pakai CLI |
| `demo:reset` diarahkan ke database yang salah | CLI menolak kecuali `DEMO_RESET_CONFIRM` sama persis dengan host tujuan; URL dan password tidak pernah dicetak |
