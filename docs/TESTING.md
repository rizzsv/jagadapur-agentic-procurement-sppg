# Strategi pengujian

> Fokus: aturan dan gerbang harus terbukti benar. UI cukup smoke test.

## 1. Piramida

| Level | Alat | Isi | Target |
|---|---|---|---|
| Unit | Jest 30 (api), Vitest 5.1.2 (web/shared) | R1–R10, solver alokasi, hash kanonik, state machine run/approval | Domain ≥ 90% line coverage |
| Integrasi | Jest + Postgres lokal (`docker compose up -d postgres`) | Tool executor, gerbang G1–G5, outbox, idempotensi, transaksi, batas laju | Semua gerbang |
| Agen (eval) | Jest, `ScriptedLlm` + mode `manual` dan `replay` | Golden run: rencana → PO → nota → laporan | Lulus di CI tanpa memanggil Gemini |
| E2E smoke | Playwright 1.66 | Login demo, jalankan run, setujui G1, lihat audit | Jalan ke URL live setelah deploy |

## 2. Kasus wajib (T-30, T-45)

**Aturan:**
- R1 harga di atas HET/HAP → ditandai, butuh G2.
- R4 barang terlarang (Minyakita) → ditolak, tidak bisa dikecualikan.
- Pangsa satu pemasok > 20% → solver memecah.
- Target pemasok lokal ≥ 50% **[Asumsi]** terpenuhi pada seed.
- Barang kurang atau rusak di atas toleransi → klaim lewat G3; selisih persis di batas tidak diklaim.

**Gerbang** (T-38; unit di `modules/approval/approval-domain.spec.ts`, integrasi di `modules/approval/approval-gate.int-spec.ts` dan `test/approval-api.int-spec.ts`):

| Kasus | Hasil yang diuji |
|---|---|
| Hash muatan terhadap urutan kunci | Tidak berubah — kalau berubah, muatan yang tidak disentuh siapa pun akan ditolak dan kontrolnya tidak ada gunanya |
| Uang di muatan | String digit, bukan `number` |
| Mesin status | Semua transisi sah dan tidak sah; **tidak ada jalan keluar dari `CONSUMED`** |
| `requiredRoles` G4 | KEPALA_SPPG saja belum `APPROVED`; satu `REJECT` langsung `REJECTED` walau peran lain menyetujui |
| Batas 12 jam | Masih berlaku tepat pada detik ke-12 jam, kedaluwarsa satu detik sesudahnya (clock disuntik) |
| Golden run sampai gerbang | Approval G1 `PENDING`, run `WAITING_APPROVAL`, `APPROVAL_REQUESTED` di jejak, `/audit/verify` valid |
| G1 tanpa `check_compliance` lebih dulu | Tool menolak `COMPLIANCE_REQUIRED`, tidak ada baris Approval |
| Dimas (KEPALA_SPPG) menyetujui dengan hash benar | `APPROVED`, run `RESUMABLE`, dan `resume` menyerahkan observation "G1 disetujui, approvalId …" ke model |
| Rina (pemula run) memutuskan | **403 `SELF_APPROVAL_FORBIDDEN`** |
| MITRA memutuskan G1 | **403 `APPROVAL_ROLE_FORBIDDEN`** |
| Hash dari client salah | **422 `APPROVAL_HASH_MISMATCH`** |
| `REJECT` tanpa alasan | **400 `VALIDATION_ERROR`** |
| Memutuskan dua kali | **409 `APPROVAL_ALREADY_DECIDED`** |
| Clock +12 jam +1 detik, approval dibaca | **410**, status `EXPIRED`, run `EXPIRED`, `APPROVAL_EXPIRED` di jejak |
| Antrean lewat tenggat | Entri jatuh dari antrean, bukan 410 — antrean adalah daftar pekerjaan |
| Tool eksternal tanpa `approvalId` | **403 `APPROVAL_REQUIRED`** |
| Approval masih `PENDING` | **403 `APPROVAL_REQUIRED`** |
| Gerbang tidak cocok dengan tool | **403 `APPROVAL_REQUIRED`** |
| Approval milik run lain | **403 `APPROVAL_REQUIRED`** |
| Satu harga PO berubah sesudah `APPROVED` | **422 `APPROVAL_HASH_MISMATCH`**, tidak ada PO terkirim |
| Aksi sah | `CONSUMED`, `consumedByTool` terisi, `APPROVAL_CONSUMED` di jejak |
| `approvalId` dipakai ulang | **409 `APPROVAL_CONSUMED`**, handler hanya jalan sekali |
| Dua eksekusi paralel, `approvalId` sama | Tepat satu lolos |
| Model memanggil tool eksternal tanpa izin | Ditolak sebagai observation (run tidak mati) dan tercatat `APPROVAL_GATE_REJECTED` |
| `/approvals` dapur lain | **404**, bukan 403 |
| Nomor rekening di muatan | Tidak ada |

Tool eksternal yang diuji adalah **stub yang hanya terdaftar di test**, bukan di registry produksi: gerbangnya diuji terpisah dari tool yang dijaganya. Tool yang asli diuji di `modules/outbox/outbox.int-spec.ts` (T-39):

| Kasus | Hasil |
|---|---|
| Approval tidak ada, pending, ditolak, kedaluwarsa, run lain, gerbang lain, atau harga draf berubah | 0 outbox, 0 PO berubah |
| Satu G1 dengan 15 PO | 15 pesan `PENDING`, lalu 15 PO `SENT`; isinya sama dengan payload yang ditandatangani |
| Dua eksekusi paralel | Satu lolos, tidak ada pesan ganda |
| Dua dispatcher berebut | Portal dipanggil sekali per PO |
| Proses mati sesudah commit | Penyapu proses berikutnya mengirim |
| Portal gagal lalu pulih | Terkirim dengan key yang sama |
| Portal gagal terus | `FAILED` di percobaan kelima; 14 PO lain terkirim |
| Pemasok tidak menjawab | Lewat tenggat dihitung satu percobaan (`attempts`, `lastError`), PO lain terkirim, akhirnya `FAILED` |
| `targetIds` berbeda | `TOOL_STATE_INVALID`, approval masih bisa dipakai |

Alur penuh run → G1 → disetujui → semua PO `SENT` → `COMPLETED` ada di `test/agent-modes.int-spec.ts` (manual dan replay) dan `test/demo-run.int-spec.ts` (lewat wiring aplikasi, termasuk restart).

G4 diuji di `modules/outbox/payment.int-spec.ts` dan lewat API di `test/payment-run.int-spec.ts` (T-43). Setiap kasus "nol efek" memeriksa status pembayaran, outbox, dan panggilan simulator:

| Kasus | Hasil |
|---|---|
| Satu persetujuan, orang yang sama dua kali, peran salah, dua orang satu peran, dapur lain | Belum sah, nol efek |
| Dua peran sah, rekening cocok | Simulator menerima tepat satu penjadwalan |
| Ditolak atau kedaluwarsa setelah keputusan pertama | Tidak bisa dipakai, nol efek |
| Rekening berubah sebelum diminta, di antara dua keputusan, sesudah keputusan kedua, atau sesudah masuk antrean | Ditahan, cuplikan lama tidak berubah |
| Dua keputusan bersamaan | Keduanya tercatat, `APPROVED` |
| Dua eksekusi paralel, atau jawaban simulator hilang | Tidak ada pembayaran ganda |
| `SUP-BAYARGAGAL-05` | Pembayaran `FAILED`, ringkasan run menyebut alasannya |

G3 diuji di `modules/approval/domain/g3-payload.spec.ts`, `modules/agent/domain/run-kind.spec.ts`, `modules/agent/application/orchestrator-claim.spec.ts`, `modules/outbox/claim.int-spec.ts`, dan lewat API di `test/claim-run.int-spec.ts` (T-49):

| Kasus | Hasil |
|---|---|
| Ayam 92 dari 100 kg | `CREDIT_NOTE`, 8 × harga baris PO; hash sama untuk nomor PO maupun id penerimaan |
| Selisih persis 2% / lewat satu gram | Tidak diklaim / seluruh selisih diklaim |
| Penerimaan rusak atau ditolak | `RETURN` |
| Tidak ada selisih, sudah punya klaim, atau dapur lain | `APPROVAL_TARGET_EMPTY`, tanpa approval |
| Jumlah diterima atau harga PO berubah sesudah disetujui | `APPROVAL_HASH_MISMATCH`, nol klaim |
| Gerbang yang salah, dua arah | `APPROVAL_REQUIRED`, nol klaim |
| Dua eksekusi paralel, atau dua G3 untuk satu penerimaan | Satu klaim, satu pesan |
| Jawaban portal hilang / portal gagal terus | Dikirim ulang dengan key yang sama lalu `SENT` / `FAILED` dengan alasan |
| Ditolak Kepala SPPG | Run `STOPPED` dengan alasannya, nol klaim, tidak diusulkan ulang |

**Agen:**
- Melebihi 40 tool call → berhenti dengan status jelas.
- Gemini error → tunggu kuota per menit atau pindah ke model cadangan, lalu `FAILED`; demo lanjut dengan mode `manual` atau `replay`.
- Teks injeksi di data pemasok tidak mengubah alur **[Usulan]**.

**Agen (T-32, sudah berjalan):**

| Apa | Di mana | Caranya |
|---|---|---|
| Mesin status dan dua batas run | `modules/agent/domain/*.spec.ts` | Jam dan waktu berjalan disuntik, bukan `Date.now()`: test "lima menit" selesai dalam mikrodetik |
| Loop plan → act → observe | `modules/agent/application/orchestrator.spec.ts` | `ScriptedLlm` — jawaban model ditulis tangan, tanpa jaringan dan tanpa kunci. Yang diuji: rencana keluar sebelum tool pertama, rencana tidak sah diulang lalu `FAILED`, argumen salah kembali sebagai observation lalu benar, tool di luar fase tidak dideklarasikan dan ditolak kalau tetap dipanggil, `content` model dikirim balik persis (`toStrictEqual`), dan kedua batas berakhir `STOPPED` |
| Aturan urutan giliran Gemini | `modules/agent/domain/turn-sequence.spec.ts` | Satu test per aturan, lolos dan gagal: giliran pertama `user`, giliran terakhir `user` yang berisi teks atau `functionResponse`, setiap `functionCall` dijawab `functionResponse` bernama sama, tidak ada `parts` kosong. Termasuk regresi KAN-21: request yang berakhir dengan giliran `model` harus ditolak, dan `thoughtSignature` tidak boleh dianggap part kosong |
| Penjaga permanen di dua sisi | `infrastructure/scripted-llm.ts`, `infrastructure/gemini-llm.adapter.ts` | Validator yang sama dipasang di kedua tempat. `ScriptedLlm` menolak request ilegal, jadi test yang menyusun percakapan salah gagal di tempat bugnya — sebelumnya ia menjawab apa saja, dan itulah sebabnya bug `400` lolos sampai run live. Adapter memeriksa sebelum menyentuh jaringan dan melempar `INVALID_REQUEST` dengan aturan mana yang dilanggar, tanpa menghabiskan satu request pun |
| Percakapan hasil replay | `modules/agent/domain/resume.spec.ts` | Run yang dilanjutkan setelah approval disusun ulang dari `AgentStep`. Diuji: hasilnya lolos validator urutan giliran, giliran jembatan sesudah rencana ikut disisipkan persis seperti run aslinya, dan `thoughtSignature` utuh setelah bolak-balik lewat JSON — satu-satunya cara memeriksa AI_AGENT.md §6 tanpa menunggu approval sungguhan berjam-jam |
| Batas waktu dan thinking | `modules/agent/infrastructure/gemini-llm.adapter.spec.ts`, `modules/agent/application/orchestrator.spec.ts` | `thinkingConfig` terkirim sesuai env; `send()` tiruan yang benar-benar menggantung sampai `abortSignal`-nya berbunyi → dibatalkan → `SERVER_ERROR` → model cadangan menjawab; sisa waktu run nol → tidak ada panggilan sama sekali; dan dari sisi orkestrator, giliran yang kehabisan waktu berakhir `STOPPED` dengan alasan batas waktu, bukan `FAILED` |
| Tangga coba-ulang 429/5xx dan pesan error | `modules/agent/infrastructure/gemini-llm.adapter.spec.ts` | Panggilan SDK-nya satu metode `send()` yang di-override subclass test: 429 terus → model cadangan → gagal dengan alasan yang menyebut model mana. KAN-43: `retryDelay` ditunggu lalu sukses di model utama, 429 dua kali di model utama → cadangan, kuota harian → langsung cadangan, tunggu tidak melewati sisa run, dan model utama = cadangan tidak "pindah". Jam dan `sleep` disuntik, jadi tidak ada test yang menunggu. Ditambah KAN-21: pesan asli Gemini tersimpan di `LlmError.detail`, dipotong di 500 karakter dengan `…`, dan tidak pernah memuat kunci API maupun isi prompt |
| Urutan event SSE | `modules/agent/infrastructure/agent-event.bus.spec.ts` | Termasuk pelanggan yang telat — rencana sudah lewat sebelum panel membuka stream, dan tetap harus terlihat lebih dulu |
| Contoh rencana dan prompt | `modules/agent/prompts/system.spec.ts` | Lima pasangan goal → rencana di `__fixtures__/goal-plans.json` harus lolos skema, enam rencana rusak harus ditolak; prompt diperiksa tidak memuat angka berjumlah tiga digit, persen, atau kata rupiah |
| Golden run di Postgres | `src/test/agent-run.int-spec.ts` | Model bernaskah meniru urutan tool di prompt untuk satu tanggal layanan; mencetak dua angka demo ke log CI di antara penanda `AGENT_GOLDEN_RUN_METRICS…_END` |
| Ringkasan observation | `modules/agent/domain/observation-digest.spec.ts` | Per tool; dengan 50 bahan atau 50 temuan pun kode bahan yang kurang dan aturan yang gagal tidak hilang |
| Anggaran token per menit | `modules/agent/domain/token-window.spec.ts`, `modules/agent/infrastructure/gemini-llm.adapter.spec.ts` | KAN-24: giliran ditahan sampai muat, tidak melewati tenggat run, dan dihitung per model; 429 ditunggu maks. 3 kali. Jam palsu, tanpa sleep |
| Ukuran giliran | `src/test/agent-run.int-spec.ts` | Golden run, putar ulang fixture-nya, dan satu periode penuh gagal kalau ada giliran di atas 16.000 token perkiraan; angkanya dicetak di baris `TURN_TOKENS`. Percakapan yang dibangun ulang dari DB harus sama dengan yang dilihat model |
| Mode `manual` dan `replay` | `src/test/agent-modes.int-spec.ts` | Tanpa kunci API: keduanya sampai G1 dengan 15 PO dan total golden, `manual` berhenti `RULE_FAILED` tanpa perbaikan, `replay` berhenti `REPLAY_DIVERGED` kalau stok berubah |
| Batas run dan login demo | `src/test/usage-limits.int-spec.ts`, `modules/agent/domain/run-admission.spec.ts`, `common/rate-limit/*.spec.ts` | Lewat HTTP dan Postgres: di bawah, tepat di, dan lewat batas; 20 permintaan serentak meloloskan tepat 4; restart tidak mengembalikan jatah; run mati tidak menahan tempat; run yang disetujui tetap selesai saat semua batas penuh; satu alamat berhenti di jatahnya sementara alamat lain tetap jalan; permintaan yang ditolak tidak memakan jatah; IP palsu di `X-Forwarded-For` tidak menolong |
| Run yang prosesnya mati atau dibekukan | `src/test/run-recovery.int-spec.ts`, `modules/agent/application/orchestrator-recover.spec.ts`, `modules/agent/application/run-stream.service.spec.ts` | Proses ditutup di tengah run lalu stream dibuka di proses berikutnya: G1 yang sama, 15 PO, tiap tool sekali. Mati tepat sesudah `schedule_payment`, `propose_return`, atau `send_purchase_orders` di-commit: run `COMPLETED`, pesan dan audit kirim masing-masing sekali. Outbox menolak pesan: semua tulisan batal, run `FAILED`, dan run baru mengirim tepat sekali. Dua proses membuka run `RESUMABLE` bersamaan: hanya satu yang mengerjakan. Proses lama tidak bisa menutup run yang sudah diambil alih. Run yang mungkin masih dikerjakan proses lain dibiarkan. Stream menutup diri saat menunggu persetujuan dan untuk run yang sudah berakhir |
| Seed deploy | `src/test/seed-if-empty.int-spec.ts` | Database kosong terisi; database berisi tidak berubah satu baris pun |
| Pemeriksa konfigurasi deploy | `.github/scripts/check-deploy-config.test.sh` | Kosong, teks contoh, salah bentuk, dan host `-pooler` ditolak tanpa mencetak password |
| Jumlah query `check_compliance` | `src/test/compliance-queries.int-spec.ts` | 1 baris PO dan 40 baris PO harus memakai jumlah query yang sama |
| Pencocokan tiga arah (T-50) | `modules/invoice/domain/three-way-match.spec.ts`, `modules/approval/domain/g4-payable.spec.ts` | Semua status baris, empat keadaan klaim, dua penerimaan, dua harga PO, dan angka yang sama persis dengan fakta `evaluateR7`; G4 membayar `payableRupiah` |
| Tagihan lewat API dan alur ayam (T-50) | `src/test/invoice.int-spec.ts` | Semua penolakan `POST /invoices`, 403 dan 404, dua kiriman bersamaan, lalu klaim → cocok → G4 → `Payment` Rp3.680.000 `SENT` |
| Run pencocokan (T-50) | `src/test/match-run.int-spec.ts`, `modules/agent/application/orchestrator-match.spec.ts` | Model bernaskah: hitungan dari database, gerbang dan tool eksternal ditolak `TOOL_NOT_ALLOWED`, nomor tagihan berisi perintah di-escape |
| Laporan periode (T-51) | `modules/report/domain/period-report.spec.ts`, `modules/approval/domain/g5-payload.spec.ts` | Pagu sama dengan dashboard, realisasi hanya dari `Payment` `SENT`, lebih belanja, tiap jenis pekerjaan terbuka, sengketa tidak menghalangi, hash stabil walau urutan baris acak |
| Kunci periode lewat API (T-51) | `src/test/period-close.int-spec.ts` | G5 ditolak saat ada pekerjaan terbuka, lalu klaim → cocok → bayar → G5 → terkunci; peran salah 403, dapur lain 404, data berubah sesudah disetujui, G5 ditolak, `demo:reset` |
| Write ke periode terkunci (T-51) | `src/test/period-lock.int-spec.ts`, `src/test/invoice.int-spec.ts`, `src/test/match-run.int-spec.ts`, `modules/outbox/outbox.int-spec.ts` | Satu kasus per jalur write: `PERIOD_LOCKED` dan tidak ada baris yang berubah |
| Run penutupan (T-51) | `src/test/close-run.int-spec.ts`, `modules/agent/domain/close-run.spec.ts` | Model bernaskah: tool lain ditolak, G5 sekali pakai, gerbang salah dan kedaluwarsa ditolak, teks dari orang tidak bisa membuka tag |
| Persen baris cocok | `pnpm --filter @dapurjaga/api match:stats` | Hanya membaca `DATABASE_URL`. Di seed: 30 dari 33 baris (90,90%); keluar 1 kalau di bawah 90% |
| Satu run sungguhan | `pnpm --filter @dapurjaga/api agent:smoke` | **Tidak di CI.** Saat `AGENT_MODE=live` memanggil Gemini sungguhan terhadap Postgres yang sudah di-seed; tanpa `GEMINI_API_KEY` atau `DATABASE_URL` ia melewati dirinya sendiri dengan pesan yang menjelaskan sebabnya. Rinciannya di §5.1 |

**Jejak audit (T-34, sudah berjalan):**

| Apa | Di mana | Caranya |
|---|---|---|
| JSON kanonik dan rumus hash | `modules/audit/domain/hash.spec.ts` | Urutan kunci tidak boleh berpengaruh, `bigint` jadi string desimal, satu rupiah beda = hash beda. Hash berubah kalau `seq`, `prevHash`, satu bidang payload, atau jam berubah satu milidetik. Jam disuntik, jadi hashnya reproducible |
| Empat cara jejak bisa dirusak | `modules/audit/domain/verify.spec.ts` | (a) data satu event diubah, (b) satu event dihapus, (c) dua event ditukar urutannya, (d) `prevHash` dipalsukan — masing-masing harus `valid: false` dengan `brokenAtSeq` yang benar. Termasuk kasus tersulit: baris diubah **dan** hash-nya diperbaiki, yang tetap putus di baris berikutnya |
| Kunci diambil sebelum rantai dibaca | `modules/audit/application/audit.service.spec.ts` | Urutan `lock → read → append` di-assert langsung. Membaca dulu lalu mengunci adalah balapan yang justru dicegah kunci itu, dan tidak ada test integrasi yang bisa menangkapnya andal — ia butuh interleaving yang persis salah |
| Trigger append-only | `src/test/audit-chain.int-spec.ts` | `UPDATE` dan `DELETE` langsung lewat SQL ke `AuditEvent` **dan** `AgentStep` harus ditolak dengan pesan yang menyebut "append-only" |
| Dua puluh penulisan paralel | `src/test/audit-chain.int-spec.ts` | Satu dapur, `Promise.all` dua puluh event → `seq` 1..20 tanpa celah dan tanpa duplikat, lalu verifikasi `valid` |
| Event ikut batal saat write gagal | `src/test/audit-chain.int-spec.ts` | Event lalu `purchaseOrder.create` yang pasti gagal di transaksi yang sama → nol event. Dan rantainya lanjut dari nomor yang sama setelahnya, bukan melompat |
| Uji tamper | `src/test/audit-chain.int-spec.ts` | Trigger dimatikan sebentar, satu baris diubah — `data`-nya, `afterHash`-nya (diganti digest lain atau dihapus), `actorRole`-nya, atau `traceId`-nya yang masih kosong — (dan di test lain: barisnya dihapus), trigger dinyalakan lagi → `valid: false` dengan `brokenAtSeq` yang benar. Ini demo juri yang ditulis di SECURITY.md §1a, diuji supaya janjinya bukan cuma janji |
| Jumlah pemasok menjawab per tanggal | `src/test/rfq-coverage.int-spec.ts` | Satu putaran `request_quotes` untuk **tiap** tanggal layanan periode aktif (10 tanggal), masing-masing harus `respondedCount` ≥ 15 — lantai R2. Ada karena jawaban mock adalah fungsi dari hari kalender: golden run hanya membuktikan 4 Januari, dan sembilan tanggal sisanya adalah sembilan cara demo bisa gagal tanpa ketahuan. Angka tiap tanggal dicetak ke log CI (`RFQ_COVERAGE_METRICS`), jadi marginnya kelihatan tanpa jadi hal yang bikin build merah |
| Target demo satu putaran | `src/test/agent-run.int-spec.ts` | Golden run 4 Januari meng-assert, bukan sekadar melaporkan: pemasok menjawab ≥ 16, status alokasi **bukan** `INFEASIBLE`, `supplierCount` ≥ 15, dan `maxShareBasisPoints` ≤ 2.000. Dulu keempatnya cuma dicetak ke log, dan karena itulah `INFEASIBLE` bisa bertahan lama di sana tanpa menggagalkan apa pun |
| Golden run punya jejak lengkap | `src/test/agent-run.int-spec.ts` | Satu run atas seed → `AGENT_RUN_STARTED`, `AGENT_PLAN_CREATED`, satu `AGENT_TOOL_CALLED` per panggilan tool, `RFQ_DISPATCHED`, `PO_DRAFTS_CREATED`, `COMPLIANCE_CHECKED`, `AGENT_RUN_COMPLETED`, berurutan; `seq` 1..N; `/audit/verify` valid; jumlah `AgentStep` sama seperti T-32 |
| Tidak ada rahasia di `data` | `src/test/agent-run.int-spec.ts` | Pencarian string atas seluruh kolom `data` setelah golden run: tidak ada "rekening", "bankAccount", "AIza", "thoughtSignature", "supplierNote", tidak ada "minyakita", dan tidak ada deretan delapan digit atau lebih setelah hash dan total rupiah dikeluarkan |
| Teks luar yang memberi perintah (T-55) | `src/test/prompt-injection.int-spec.ts` | Model terskrip **menuruti** jebakan di catatan pemasok, jawaban portal, alasan penolak, catatan penerimaan, tagihan, dan laporan periode. Yang diuji: teks sampai ke model di dalam tag, satu `UNTRUSTED_TEXT_FLAGGED` per sumber, `TOOL_NOT_ALLOWED` di fase yang salah, `APPROVAL_REQUIRED` untuk approval karangan, R4 tetap `REJECT`, tidak ada PO, klaim, atau pembayaran yang keluar, periode tidak terkunci tanpa G5 dan terkunci sekali sesudahnya, dan `/audit/verify` valid |
| Teks luar di laporan periode (T-55) | `modules/report/domain/report-texts.spec.ts` (unit) | Tiap jenis pengecualian dibungkus tag yang benar dengan sumbernya sendiri, nomor tagihan yang wajar tidak dibungkus, dan laporannya sendiri tidak berubah |
| Tool per jenis run dan fase (T-55) | `modules/agent/application/run-tools.spec.ts` (unit) | Daftar yang dideklarasikan registry asli sama persis dengan tabel di AI_AGENT.md §3. Test membaca tabelnya dari dokumen, jadi dokumen yang basi menggagalkan test |
| Endpoint riwayat | `src/test/agent-run.int-spec.ts` | `/agent-runs/:id/steps` dan `/agent-runs/:id/audit` di-parse ulang dengan skema Zod bersama, jadi pergeseran skema gagal di sini dan bukan jadi kejutan di web. Juga: `steps` tidak pernah memuat `thoughtSignature`, dan run yang tidak ada → 404, bukan daftar kosong |

**`check_compliance` (T-29):** kasus per aturan ada sebagai berkas JSON (§3) — minimal dua lolos dan dua gagal tiap aturan, termasuk batas tepat: harga = HAP, 15 pemasok vs 14, pangsa 20,00% vs 20,01%, porsi 3.000 vs 3.001, selisih nota 2% (WARN) vs di atasnya (HOLD), realisasi = pagu vs satu rupiah di atasnya. Selain itu:

- R4 dan R10 tetap REJECT walau input membawa pengecualian G2 untuk subjek yang sama persis.
- R4 menangkap varian nama listing ("MinyaKita 1L", "minyak goreng minyakita", "LPG-3KG").
- Pencocokan label memakai **kata utuh**, bukan substring: "bayam" tidak pernah cocok dengan "ayam" dan "abaikan" tidak pernah cocok dengan "ikan", sementara "ayam" tetap cocok sebagai kata pertama (AYAM-KARKAS), kata terakhir (TELUR-AYAM), dan di tengah nama listing.
- R1 tanpa harga acuan → WARN `NO_REFERENCE_PRICE`, bukan PASS.
- Kartu G2 (`price-comparison.spec.ts`): selisih rupiah, persen, dan total dari temuan; penawaran lebih murah hanya yang sah dan masih bersisa. Payload dari pemeriksaan tanpa `priceComparisons` tetap menghasilkan hash lama, dan G2-nya tetap berlaku (`approval-gate.int-spec.ts`).
- Waktu audit: pemeriksaan ulang sesudah G2 tercatat sesudah keputusannya, dan itu juga `checkedAt` kartu G1 (`approval-api.int-spec.ts`).
- Pengecualian G2 hanya menandai `excepted`, tidak menghapus hasil, tidak merembet ke subjek tetangga, dan tidak berlaku untuk aturan dengan `exceptionAllowed: false`.
- Determinisme: input sama dengan urutan baris diacak → array hasil identik, urutan dan isi.
- Tiap verdict punya test: PASS, PASS_WITH_WARNINGS, NEEDS_EXCEPTION, BLOCKED, NOTHING_TO_CHECK — dan BLOCKED mengalahkan NEEDS_EXCEPTION.
- Argumen salah → `INVALID_ARGUMENTS` terstruktur dari registry, bukan exception.
- Parameter aturan diambil dari versi di `ctx`, bukan versi terbaru.
- Integrasi Postgres: draf PO, `RuleConfig`, `ReferencePrice`, dan Approval G2 yang sungguhan.

**`allocate_suppliers` (T-31):** solvernya domain murni, jadi batasnya diuji tanpa database di `modules/allocation/domain/allocate.spec.ts`:

- Kebutuhan terpenuhi tepat, tidak kurang dan tidak lebih; total = jumlah baris.
- Tidak ada pemasok di atas pangsa maksimum, dan pangsa **tepat 20,00%** lolos.
- Alokasi dipecah sampai jumlah pemasok ≥ 15 selama kandidatnya cukup.
- Pangsa lokal naik ke target bila bisa; bila tidak, kekurangannya dilaporkan sebagai alasan, bukan dipaksakan dengan harga di atas acuan.
- R4 dan R9 tidak pernah lolos ke hasil — termasuk Minyakita yang termurah, yang hanya ketahuan dari nama barangnya.
- Harga di atas HET/HAP hanya dipakai kalau tidak ada kandidat lain, dan barisnya ditandai `needsException: 'R1'` supaya agen tahu harus minta G2.
- Batas yang tidak bisa dipenuhi → `INFEASIBLE` beserta `unmet` dan alasan terstruktur, bukan exception dan bukan pesanan yang dipangkas.

Empat invarian diuji sebagai properti atas 50 input acak berseed di `allocate.property.spec.ts` (`fast-check` belum terpasang; generatornya mulberry32 delapan baris, dan seed yang gagal menyebut dirinya sendiri): alokasi per bahan = min(kebutuhan, total kapasitas), tidak ada nilai negatif, total = jumlah baris, dan tidak pernah melebihi kapasitas penawaran. Determinisme diuji dengan cara yang sama: input yang sama dengan urutan baris diacak → hasil identik byte per byte, karena urutan baris dari loader adalah urutan kueri dan rencana yang berubah mengikutinya tidak bisa diputar ulang (NFR-3).

Lapisan toolnya diuji di `tool-registry.service.spec.ts`: kelasnya `internal`, hanya dideklarasikan di fase SOURCE, argumen salah → `INVALID_ARGUMENTS` terstruktur dari registry (termasuk saat model mengirim `periodId` sebagai argumen), dan periode yang dibaca loader adalah periode milik run, bukan yang dikirim model.

Integrasi Postgres ada di `src/test/allocation.int-spec.ts`, di atas seed T-23, dengan rantai yang sebenarnya — `request_quotes` → `allocate_suppliers` → `check_compliance` fase SOURCE: draf PO benar-benar tertulis satu per pemasok dengan alasannya, R2 dan R3 lolos, R4 tidak muncul sama sekali karena solver sudah membuang Minyakita, cabai Rp67.100 dari `SUP-MAHAL-04` tidak terpilih selama ada kandidat ≤ HAP, menjalankan `allocate_suppliers` dua kali tidak menambah jumlah draf, PO yang statusnya bukan DRAFT tidak tersentuh, dan tanggal layanan yang tidak punya hari menu ditolak `SERVICE_DATE_NOT_FOUND` tanpa menghapus draf apa pun.

**Seed sintetis (T-23, T-46):** `src/test/seed.int-spec.ts` menjalankan seed dua kali dan membandingkan jumlah baris **tiap tabel**, lalu memastikan `RuleConfig` versi 1 tidak berubah. Di atas data itu: `compute_requirements` menghasilkan kebutuhan > 0 tanpa error satuan, `get_reference_price` menjawab Rp55.000 untuk cabai merah keriting Zona 1 dan "tidak ada harga acuan" untuk ikan, `list_suppliers` tidak pernah mengembalikan field rekening (diuji pada payload terserialisasi, supaya field yang ditambahkan nanti ikut tertangkap), dan `check_compliance` memblokir draf cabai (R1) serta menolak draf Minyakita (R4). Tiga skenario seed juga ada sebagai fixture JSON (§3): `R1-seed-cabai-sup-mahal-gagal.json`, `R4-seed-minyakita-nama-listing-gagal.json`, dan `R7-seed-ayam-kurang-delapan-kg-gagal.json` — angkanya persis angka seed, jadi fixture dan database menceritakan hal yang sama.

**Layanan tiruan (T-28):**
- Determinisme: input sama → harga dan keputusan RFQ sama persis di dua kali jalan.
- Lokapasar: bahan terlarang tidak pernah muncul (`unavailableReason: 'PROHIBITED'`); bahan R9 bertanda `PORTAL_WAJIB`; ada minimal satu listing di atas HET.
- Portal: PO dengan `idempotencyKey` sama → satu ACK, objek identik termasuk `acknowledgedAt`.
- Pembayaran: idempoten; rate 0 → tidak pernah gagal acak; `SUP-BAYARGAGAL-05` gagal deterministik; tidak ada field rekening di input maupun output.
- `request_quotes`: pemasok kedua kali di hari yang sama → `RATE_LIMITED`; dua panggilan bersamaan → hanya satu `RfqDispatch` tersimpan (integrasi); pemasok yang diam → Quote tetap `REQUESTED`.
- `DEMO_MODE=false` → `/api/v1/mock/*` 404; `true` → 200 dan respons lolos skema (integrasi).

### Jalur integrasi (T-28; dipakai juga T-29, T-31 dan T-38)

Config terpisah, bukan flag: jalur unit harus tetap bisa jalan tanpa database.

| | Unit | Integrasi |
|---|---|---|
| Config | `apps/api/jest.config.mjs` | `apps/api/jest.integration.mjs` |
| Berkas | `*.spec.ts` | `*.int-spec.ts` |
| Perintah | `pnpm test` | `pnpm --filter @dapurjaga/api test:int` |
| Database | tidak ada | `DATABASE_URL`, **wajib** |

```bash
docker compose up -d postgres
export DATABASE_URL=postgresql://dapurjaga:localdev@localhost:5432/dapurjaga
pnpm --filter @dapurjaga/api exec prisma migrate deploy
pnpm --filter @dapurjaga/api test:int
```

- `maxWorkers: 1` menanggung beban: tiap test di jalur ini men-truncate dan menyemai ulang satu database, dan dua worker akan saling menghapus fixture sehingga kegagalannya terlihat seperti flake. Konkurensi **di dalam** satu test — yang justru inti test balapan RFQ — tidak terpengaruh.
- `DATABASE_URL` wajib, bukan punya default: jalur yang diam-diam skip ketika database tidak ada adalah jalur yang melapor hijau tanpa menguji apa pun.
- Fixture ada di `apps/api/src/test/integration-db.ts`, bukan seed sintetis T-23: test ini tidak boleh rusak ketika seed berubah. `resetDatabase()` sengaja tidak menyentuh `RuleConfig` (append-only, ADR-008).
- Di CI jalur ini jalan setelah langkah migrate + seed, memakai container Postgres yang sama, karena ia men-truncate.

Isinya hanya yang tidak bisa dibuktikan fake: indeks unik yang menyala di bawah balapan sungguhan, batas hari WIB terhadap kolom `DATE` asli, dan route yang terdaftar atau tidak terdaftar.

## 3. Kasus aturan R1–R10 sebagai berkas JSON (T-29, dipakai T-30)

**Menambah kasus uji aturan tidak perlu menyentuh TypeScript sama sekali.** Taruh satu berkas JSON di:

```
apps/api/src/modules/rules/domain/compliance/__fixtures__/cases/R<n>-<nama-kasus>.json
```

`apps/api/src/modules/rules/domain/compliance/cases.spec.ts` membaca **seluruh** berkas `.json` di folder itu (urut nama), memvalidasinya dengan Zod, menjalankan `evaluateCompliance`, dan membandingkan hasilnya dengan `expected`. Berkas yang salah bentuk gagal dengan pesan Zod yang menyebut field-nya, bukan dengan assertion yang membingungkan. Folder kosong juga gagal — suite hijau yang tidak menguji apa pun lebih buruk daripada suite merah.

Nama berkas **harus** diawali kode aturannya (`R4-…`), dan itu ikut diuji.

### Kasus R5: pembagian porsi (KAN-19)

Delapan berkas, dan dua di antaranya sengaja berpasangan:

| Berkas | Hasil | Yang dibuktikan |
|---|---|---|
| `R5-pembagian-empat-puluh-enam-puluh-lolos.json` | PASS | Pagu 1.200 × Rp8.000 + 1.800 × Rp10.000 = Rp27.600.000; belanja Rp27.300.000 lolos |
| `R5-pembagian-rata-biaya-sama-gagal.json` | BLOCK | **Biaya yang sama persis**, pembagian 1.500/1.500: pagu Rp27.000.000, jadi gagal |
| `R5-biaya-tepat-pagu-lolos.json` | PASS | Batas tepat: sama dengan pagu berarti lolos |
| `R5-biaya-satu-rupiah-di-atas-pagu-gagal.json` | BLOCK | Batas tepat dari sisi sebaliknya: lebih satu rupiah gagal |
| `R5-satu-kelompok-saja-lolos.json` | PASS | Nol porsi di satu kelompok sah selama totalnya pas |
| `R5-penyumbang-terbesar-gagal.json` | BLOCK | `facts` menyebut komoditas penyumbang terbesar, untuk usul substitusi |
| `R5-pembagian-porsi-tidak-ada-gagal.json` | BLOCK | `groups: null` → `PORTION_SPLIT_UNAVAILABLE` |
| `R5-pembagian-porsi-kosong-gagal.json` | BLOCK | `groups: []` diperlakukan sama: daftar kosong bukan pembagian |

Dua berkas pertama adalah inti KAN-19 dan hanya beda **satu field**. Keduanya ada supaya format JSON ini bisa membuktikan sendiri bahwa pembagian porsinya berpengaruh: kalau suatu saat R5 kembali membagi rata diam-diam, berkas pertama tetap hijau tetapi yang kedua berubah jadi PASS dan ketahuan. Satu kasus saja tidak bisa membuktikan itu.

### Bentuk berkas

```json
{
  "name": "Harga satuan satu rupiah di atas HAP",
  "rule": "R1",
  "description": "Kenapa kasus ini ada, dan batas apa yang dijaga.",
  "params": { "minSuppliers": 5 },
  "input": {
    "phase": "SOURCE",
    "poDrafts": [
      {
        "poDraftId": "po-1",
        "supplierId": "sup-01",
        "supplierIsLocal": true,
        "lines": [
          {
            "lineId": "line-1",
            "ingredientCode": "CABAI-MERAH",
            "listingName": "Cabai merah keriting",
            "quantity": "10.000",
            "unitPriceRupiah": "55001",
            "channel": "LANGSUNG",
            "referencePriceRupiah": "55000",
            "referencePriceKind": "HAP"
          }
        ]
      }
    ]
  },
  "expected": [{ "rule": "R1", "outcome": "BLOCK", "code": "PRICE_ABOVE_HAP" }]
}
```

**Uang, jumlah, dan porsi selalu string**, tidak pernah angka JSON: `bigint` tidak punya bentuk JSON dan angka JSON kehilangan presisi di atas 2^53 (`BACKEND.md` §2.4). Jumlah maksimal 3 desimal (`"12.345"`), rupiah bilangan bulat (`"55001"`), porsi bilangan bulat (`"3000"`).

### Field dan nilai bawaannya

| Field | Wajib | Bawaan | Catatan |
|---|---|---|---|
| `name`, `rule`, `description` | ya | – | `rule` salah satu `R1`…`R10` |
| `params` | tidak | versi 1 (`INITIAL_RULE_PARAMS`) | hanya yang ditimpa; hasil gabungannya divalidasi `parseRuleParams`, jadi kasus tidak bisa menguji parameter yang sistem sendiri tolak |
| `input.phase` | ya | – | `SOURCE` (R1–R6, R9, R10) atau `SETTLE` (R7, R8) |
| `input.poDrafts[].supplierIsLocal` | tidak | `false` | R3 |
| `input.poDrafts[].totalRupiah` | tidak | jumlah `lineTotalRupiah` | |
| `lines[].lineTotalRupiah` | tidak | `unitPriceRupiah × quantity` | |
| `lines[].quantity` | tidak | `"1.000"` | |
| `lines[].listingName` | tidak | `null` | R4 dan R9 mencocokkan nama ini juga |
| `lines[].channel` | tidak | `"LANGSUNG"` | `PORTAL_WAJIB`, `LOKAPASAR`, `LANGSUNG` (R9) |
| `lines[].referencePriceRupiah` / `Kind` | tidak | `null` | `null` = tidak ada HET/HAP → R1 `WARN NO_REFERENCE_PRICE` |
| `lines[].serviceDate` | tidak | `null` | `YYYY-MM-DD` |
| `input.serviceDays[].groups[]` | tidak | `null` | R5: `portionGroup` (`kelompokA`/`kelompokB`) dan `portions`. **`null` adalah kasus tersendiri**, bukan singkatan dari "tidak ada": itulah yang dibaca ketika menu tidak mencatat pembagian porsi, dan R5 harus melaporkan bahwa ia tidak bisa menilai hari itu |
| `input.serviceDays[].ingredientCosts[]` | tidak | `[]` | R5: belanja bahan **seluruh hari itu** per komoditas, bukan per kelompok |
| `input.serviceDays[].operationalCostRupiah` | tidak | `null` | `null` = belum dicatat → R6 tidak menghasilkan apa-apa |
| `input.localSuppliersByIngredientCode` | tidak | `{}` | R3: id pemasok lokal per kode bahan |
| `input.approvedExceptions[]` | tidak | `[]` | `{ rule, subject, approvalId }`; `approvalId` bawaannya `"approval-uji"` |
| `input.invoices[]` | tidak | `[]` | R7: `invoiceId`, `poDraftId`, `supplierId`, `amountRupiah`, `receivedValueRupiah` |
| `input.budget` | tidak | tidak ada | R8: `paguRupiah`, `realisasiRupiah`; tanpa ini R8 tidak jalan |
| `expected[]` | ya, ≥1 | – | `{ rule, outcome, code, excepted?, subject? }` |

Semua objek `strictObject`: field yang salah eja adalah **error**, bukan field yang diam-diam tidak berfungsi.

### Cara `expected` dibandingkan

`expected` adalah daftar **lengkap dan berurut** untuk aturan-aturan yang ia sebut saja. Kasus tentang R4 tidak rusak gara-gara R1 ikut berpendapat tentang baris yang sama, tetapi setiap aturan yang disebut dibandingkan habis — kasus tidak bisa lolos hanya dengan mencocokkan satu dari tiga temuan.

Urutannya adalah urutan `evaluateCompliance`: **kode aturan (angka, jadi R10 sesudah R9), lalu subjek, lalu `code`**. Subjek dibandingkan lewat kunci kanoniknya, dan di kunci itu **field yang kosong berada sesudah field yang terisi** — jadi untuk R2, temuan per pemasok (`subject.supplierId` terisi) muncul **sebelum** temuan tentang keseluruhan draf (subjek kosong).

`excepted` bawaannya `false`. `subject` opsional; isi hanya kalau subjek mana yang kena memang inti kasusnya — `toMatchObject`, jadi cukup field yang penting.

### Yang tidak bisa dinyatakan lewat format ini

`expected` minimal satu entri, jadi "aturan ini **tidak** menghasilkan apa-apa" tidak bisa ditulis sebagai kasus JSON. Hal-hal seperti itu — R6 tanpa biaya operasional, R5 untuk hari tanpa belanja bahan, determinisme atas input yang diacak, angka di `facts` — ada di `evaluate.spec.ts`. Kalau sebuah kasus baru butuh salah satunya, tulis di situ, bukan dipaksakan ke JSON.

### Menjalankan satu kasus

```bash
pnpm --filter @dapurjaga/api test -- cases.spec
```

Nama berkas muncul sebagai nama test, jadi kasus yang gagal langsung menunjuk berkasnya.

## 4. Aturan menulis test

- Nama: `should <hasil> when <kondisi>`.
- Data uji dari factory bersama, bukan copy-paste.
- Waktu di-inject (fake clock), acak dengan seed tetap.
- Tidak ada test yang memanggil Gemini asli di CI. Model di balik `LlmPort`, test memakai `ScriptedLlm`; run live hanya lewat `agent:smoke` yang dijalankan manual.
- Bug yang ditemukan → tulis test yang gagal dulu, baru perbaiki.
- Test integrasi boleh mematikan trigger append-only **di dalam satu test**, dan wajib menyalakannya lagi di test yang sama. Itu satu-satunya cara menguji bahwa merusak jejak tetap ketahuan; di luar itu `TRUNCATE` dari `resetDatabase` dan `demo:reset` adalah satu-satunya cara tabel audit dikosongkan (DATA.md §1a).

## 5.1 Smoke test: `agent:smoke`

Satu run agen sungguhan terhadap Postgres di `DATABASE_URL`, dengan model menurut `AGENT_MODE`. Dijalankan tangan, tidak pernah di CI.

```bash
# Postgres sudah di-migrate dan di-seed (T-23), .env berisi DATABASE_URL
AGENT_MODE=live pnpm --filter @dapurjaga/api agent:smoke      # butuh GEMINI_API_KEY
AGENT_MODE=manual pnpm --filter @dapurjaga/api agent:smoke    # tanpa Gemini
AGENT_MODE=replay REPLAY_SOURCE_RUN_ID=<runId> pnpm --filter @dapurjaga/api agent:smoke

# Tujuan lain (reset dulu, lihat di bawah):
pnpm --filter @dapurjaga/api agent:smoke "Siapkan belanja untuk 5 Januari 2027."
```

**Isi `DEMO_AS_OF=2027-01-04`.** Baris pertama mencetak jam yang dipakai: `Jam demo: 2027-01-04 (DEMO_AS_OF)` atau `Jam demo: asli`. Dengan tanggal itu dan seed bersih, mode manual selalu berhenti di G1 dengan 15 PO, Rp25.776.112, dan `PASS_WITH_WARNINGS`. `demo-run.int-spec.ts` menjaganya lewat wiring aplikasi yang asli, tanpa jam buatan.

**Tanpa `DEMO_AS_OF`, mode manual tidak selalu sampai G1, dan itu bukan bug.** Pemasok tiruan menjawab menurut tanggal RFQ dikirim, dan mode manual tidak punya putaran perbaikan. Pada seed bersih, tujuan "4 Januari 2027" sampai G1 kalau dijalankan pada 31 Desember atau 4, 6, 7, 9 Januari; pada tanggal lain antara 25 Desember dan 10 Januari berhenti karena R5 atau penawaran kurang. Pada 25 Desember yang sampai G1 adalah tujuan 5, 11, 13, 14, dan 15 Januari. Satu pemasok juga hanya menerima satu RFQ per hari, jadi tujuan lain di hari yang sama bisa berhenti `QUOTES_INCOMPLETE`. Karena itu demo mengunci tanggalnya.

**Ia dikompilasi, bukan dijalankan lewat `tsx`.** Skripnya `nest build && node dist/scripts/agent-smoke.js`, dan filenya ada di `src/scripts/` supaya ikut terbangun. Sebabnya satu: `tsx` (esbuild) tidak memancarkan `emitDecoratorMetadata`, jadi Nest tidak bisa menyelesaikan satu konstruktor pun dan prosesnya mati di `AuditService` sebelum sampai ke model. Versi `tsx`-nya belum pernah sekali pun berhasil jalan sejak T-32. `nest build` sudah memancarkan metadata itu dan sudah menyalin client Prisma dari `src/generated` ke `dist/generated`, jadi tidak ada dependensi baru yang perlu ditambahkan.

**Arti berhasil** (keluar dengan kode 0):

| Akhir run | Kode keluar | Kenapa |
|---|---|---|
| `WAITING_APPROVAL` dengan event `approval.requested` | 0 | Gerbang G1 adalah garis akhir checkpoint ini. Agen berhenti di sana karena memang harus (T-38) |
| `COMPLETED` | 1 | Run menutup dirinya tanpa meminta G1: tidak ada approval dan tidak ada PO (KAN-28) |
| `STOPPED` | 1 | Kode dan alasannya dicetak, misalnya `RULE_FAILED` dengan aturan dan bahannya |
| `FAILED` atau lewat enam menit | 1 | Ada yang salah, dan sebabnya dicetak |

Per langkah ia mencetak tool, durasi, model yang menjawab, token masuk/keluar/berpikir, dan kode error kalau ada; lalu langkah paling lambat, token masuk per giliran, total tunggu kuota (menjaga anggaran token dan sesudah 429), durasi tiap `check_compliance`, hasil `check_compliance` terakhir, jumlah putaran perbaikan, total waktu dari mulai sampai berhenti, dan `errorCode` serta `errorMessage` run — yang memuat kalimat asli dari Gemini, bukan hanya kode `INVALID_REQUEST`.

Kalau watch-nya menyerah di menit keenam, script menghentikan run itu (`STOPPED`, dengan alasan) sebelum menutup aplikasi. Run yang tidak ada lagi yang menjalankan tidak boleh tetap tertulis `RUNNING`.

## 5. QA demo (T-60)

Urutan sebelum tampil: **reset → smoke manual → reset → live**. Reset yang kedua wajib: smoke manual sudah memakai jatah RFQ hari demo itu.

```bash
export DEMO_AS_OF=2027-01-04
DEMO_RESET_CONFIRM=<host database> pnpm demo:reset
AGENT_MODE=manual pnpm --filter @dapurjaga/api agent:smoke   # harus Rp25.776.112
DEMO_RESET_CONFIRM=<host database> pnpm demo:reset
AGENT_MODE=live pnpm --filter @dapurjaga/api agent:smoke
```

- `agent:smoke` memakai `DATABASE_URL`, sedangkan `demo:reset` memakai `DIRECT_DATABASE_URL` lebih dulu. Pastikan keduanya menunjuk branch Neon yang sama.
- Jalankan skenario demo penuh **3 kali berturut-turut** dari URL live setelah `demo:reset`, catat waktu dan hasil.
- Uji di laptop presentasi + koneksi cadangan (hotspot).
- Uji cold start: buka app setelah idle > 15 menit.
- Catat KPI aktual (T-61) dari hasil QA, bukan perkiraan.
