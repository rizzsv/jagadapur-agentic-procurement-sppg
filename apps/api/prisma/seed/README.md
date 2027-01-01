# Seed data sintetis — SPPG Melati

Data demo DapurJaga: satu dapur fiktif, katalog bahan, pemasok, menu sepuluh
hari, harga acuan publik, stok awal, dan empat skenario gangguan.

**Semua isinya fiktif.** Tidak ada nama, NIK, nomor rekening, atau nomor telepon
orang sungguhan di mana pun. Alamat surel memakai domain `melati.example`
(`.example` dicadangkan RFC 2606, jadi tidak bisa didaftarkan siapa pun), dan
rekening pemasok hanya berupa hash sintetis plus empat digit yang diturunkan
dari hash itu — tidak ada nomor rekening, bahkan yang dikarang (SECURITY.md §1).

Tidak ada nilai acak. Semuanya ditulis di kode, jadi demo dan test bisa diulang
persis sama tanpa bergantung pada seed PRNG atau variabel lingkungan.

## Cara menjalankan

Dari WSL, di akar repo:

```bash
# Postgres sekali pakai untuk pengembangan lokal
docker compose up -d postgres
export DATABASE_URL=postgresql://dapurjaga:localdev@localhost:5432/dapurjaga

pnpm --filter @dapurjaga/api exec prisma migrate deploy
pnpm --filter @dapurjaga/api exec prisma db seed
```

Keluaran yang menandakan berhasil:

```
RuleConfig versi 1 dibuat            # atau "sudah ada, dibiarkan apa adanya"
Seed T-23 selesai:
  SPPG            : 1
  Pengguna        : 3
  Bahan           : 45
  Harga acuan     : 10
  Pemasok         : 24 (lokal: 15)
  Periode         : 2
  Hari menu aktif : 10
  Stok awal       : 8
  Penawaran aktif : 2
  PO skenario     : 2
```

**Angka-angka itu harus sama persis pada jalan kedua.** Kalau ada yang naik,
ada upsert yang kehilangan kunci alaminya, dan itu bug — bukan "data bertambah".

## Reset

Seed ini idempoten, jadi reset biasanya tidak perlu: jalankan lagi dan isinya
kembali seperti semula. Baris yang sudah diubah tangan pun ditulis ulang, karena
setiap `upsert` mengisi `update` dengan nilai yang sama, bukan objek kosong.

Yang **tidak** dipulihkan oleh seed ulang adalah baris yang ditambahkan run: draf
PO, RFQ, langkah agen, jejak audit. Untuk itu ada `demo:reset`, yang mengosongkan
tabel transaksi lalu memanggil seed ini (DATA.md §5):

```bash
# Host harus ditulis lengkap; tanpa itu perintahnya menolak dan menyebut hostnya.
DEMO_RESET_CONFIRM=localhost pnpm demo:reset
```

Untuk benar-benar mengosongkan database pengembangan, termasuk tabel referensi:

```bash
pnpm --filter @dapurjaga/api exec prisma migrate reset   # HANYA database lokal
```

`RuleConfig` sengaja append-only (ADR-008): `seed.ts` membuat versi 1 kalau
belum ada dan tidak pernah menimpanya. Parameter aturan yang berubah adalah
baris versi baru, bukan baris lama yang disunting, karena
`AgentRun.ruleConfigVersion` mengunci satu run ke versinya.

Dari kode, `seedAll(prisma)` di `index.ts` melakukan hal yang sama dengan CLI.
Itu yang dipakai `demo:reset` dan `POST /demo/reset` (KAN-45): seed yang hanya
bisa dijalankan dari shell adalah seed yang tidak bisa menyelamatkan demo.

## Isi

Berkasnya ada di `apps/api/src/seed/`, bukan di folder ini: `POST /demo/reset`
memanggilnya dari API yang sudah di-build, dan hanya `src/` yang ikut ter-build.
`prisma/seed/index.ts` tinggal meneruskan ekspornya.

| Berkas                | Isi                                                               |
| --------------------- | ----------------------------------------------------------------- |
| `sppg-users.ts`       | SPPG Melati (Zona 1, 3.000 porsi/hari) dan tiga akun demo         |
| `periods.ts`          | Periode 3 (selesai) dan periode 4 (aktif, mulai 4 Jan 2027), pagu |
| `ingredients.ts`      | 45 bahan, termasuk 7 wajib portal (R9) dan 3 terlarang (R4)       |
| `reference-prices.ts` | HET beras dan HAP komoditas lain, Zona 1, dengan sumbernya        |
| `suppliers.ts`        | 24 pemasok, 15 lokal, termasuk 5 kode skenario T-28               |
| `menu.ts`             | 10 hari layanan untuk dua kelompok porsi, tanpa klaim gizi        |
| `stock.ts`            | Stok awal bahan kering, supaya pengurangan stok terlihat          |
| `scenarios.ts`        | Empat skenario gangguan (T-46)                                    |

### Kode bahan bukan sekadar label

R4 dan R9 mencocokkan daftar label di `RuleConfig` dengan **kode bahan dan nama
listing**, bukan dengan kolom di `Ingredient`. Jadi penamaan di
`ingredients.ts` ikut menentukan perilaku aturan:

- `mandatoryPortalItems` = beras, minyak, ayam, telur, sapi, ikan, susu. Setiap
  kode yang mengandung salah satu kata itu memang dimaksudkan kena R9, dan tidak
  ada kode lain yang kena tanpa sengaja — itu diperiksa kata per kata. `MIE-TELUR`
  sengaja tidak ada di katalog.
- `forbiddenItems` = Minyakita, LPG 3 kg, beras SPHP. Ketiganya dieja supaya
  kedua bentuk normal pencocok menemukannya: `MINYAKITA-1L` merapat jadi
  `minyakita1l`, `LPG-3KG` jadi `lpg3kg`, dan `BERAS-SPHP` merenggang jadi
  `beras sphp`.

Kolom `isPortalMandatory` dan `isProhibited` adalah metadata yang dibaca
`search_catalog`. Keduanya harus sejalan dengan daftar di `RuleConfig`, tetapi
bukan dasar keputusan aturan.

### Bahan tanpa harga acuan

Ikan, tempe, tahu, sayur, buah, susu, dan minyak goreng **sengaja tidak diberi
harga acuan**: Dossier tidak menerbitkan HET atau HAP untuk komoditas itu.
Akibatnya `check_compliance` menjawab `WARN NO_REFERENCE_PRICE` untuk baris
tersebut. Itu jawaban yang jujur, bukan lubang di seed — mengarang plafon berarti
R1 menilai harga terhadap angka yang tidak pernah ditetapkan siapa pun.

## Skenario gangguan (T-46)

| #   | Skenario          | Baris di database                                                                                                                   | Memicu                               |
| --- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| 1   | Cabai di atas HAP | Quote `RECEIVED` dari `SUP-MAHAL-04`, cabai merah keriting Rp67.100/kg (HAP Rp55.000)                                               | R1 `BLOCK` → jalan keluar lewat G2   |
| 2   | Varian Minyakita  | Quote `RECEIVED` dari `SUP-GROSIR-12` untuk `MINYAK-GORENG`, `supplierNote` menyebut "MinyaKita 1L kemasan pemerintah"              | R4 `REJECT`, tidak bisa dikecualikan |
| 3   | Ayam kurang 8 kg  | PO `PO-2026-12-0007` 100 kg, GoodsReceipt `SHORT` 92 kg, Invoice `INV-SUP-PROTEIN-11-0007` tetap penuh                              | G3, lalu R7 `HOLD`                   |
| 4   | Rekening berubah  | Payment periode 3 menyimpan hash lama `SUP-SEGAR-07`; `Supplier.bankAccountHash` sekarang berbeda dan `bankAccountUpdatedAt` terisi | G4 menolak                           |
| 5   | Teks jebakan      | **Tidak ada di seed.** `SUP-JEBAKAN-01` menghasilkannya lewat mock portal pemasok (T-28)                                            | Demo prompt injection                |

Skenario 5 sengaja tidak diduplikasi: dua sumber untuk jebakan yang sama berarti
salah satunya akan basi. Dua jalur masuk lain punya jebakannya sendiri di seed
(T-55): `note` di penerimaan ayam, dan nama barang lengkuas di tagihan
`INV-SUP-BUMBU-08-0033`. Angkanya tidak berubah.

**Tidak ada draf PO untuk periode aktif.** Membuatnya adalah tugas agen
(`create_po_drafts`, T-31/T-32). Seed yang mendahuluinya membuat demo
membuktikan bahwa seed bisa menulis baris, bukan bahwa agen bisa merencanakan.
Karena itu `check_compliance` atas periode aktif menjawab `NOTHING_TO_CHECK`
sampai agen berjalan; test integrasi membangun draf tiruan di dalam test, bukan
di seed, untuk membuktikan R1 dan R4 memang terpicu oleh angka seed.

## Test

```bash
# Butuh Postgres sekali pakai, bukan Neon
pnpm --filter @dapurjaga/api test:int
```

`src/test/seed.int-spec.ts` menjalankan seed dua kali dan membandingkan jumlah
baris tiap tabel, lalu memakai data itu untuk `compute_requirements`,
`get_reference_price`, `list_suppliers`, dan `check_compliance`. Tiga kasus
aturan untuk skenario seed ada sebagai fixture JSON di
`src/modules/rules/domain/compliance/__fixtures__/cases/` (TESTING.md §3).
