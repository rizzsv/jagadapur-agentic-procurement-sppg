## Apa

<!-- Satu paragraf: apa yang berubah. -->

## Kenapa

<!-- Task Jira: KAN-xx. Tambahkan RIZ-xxx kalau ada issue Linear-nya. -->

Refs: KAN-

## Cara uji

<!--
Perintah yang bisa dijalankan reviewer, dan apa yang harus dia lihat.
Contoh:
  pnpm install --frozen-lockfile
  pnpm --filter @dapurjaga/api run dev
  curl -s localhost:8080/api/v1/health
-->

## Screenshot

<!-- Wajib kalau ada perubahan UI. Hapus bagian ini kalau tidak ada. -->

## Checklist

- [ ] `pnpm lint` hijau
- [ ] `pnpm typecheck` hijau
- [ ] `pnpm test` hijau
- [ ] `pnpm build` hijau
- [ ] Tidak ada secret, API key, connection string asli, atau data pribadi di diff ini
- [ ] Ada test untuk logika baru
- [ ] Migrasi Prisma disertakan kalau skema berubah
- [ ] Docs diperbarui kalau kontrak API atau keputusan arsitektur berubah
