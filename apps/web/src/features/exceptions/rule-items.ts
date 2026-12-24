import { formatRupiah } from '@dapurjaga/shared';

import type { ActiveRuleConfig } from '@/lib/api';

export interface ComplianceRuleItem {
  readonly code: string;
  readonly title: string;
  readonly policy: string;
  readonly exemptible: boolean;
}

const PCT = new Intl.NumberFormat('id-ID', { style: 'percent', maximumFractionDigits: 2 });
const NUM = new Intl.NumberFormat('id-ID');

export function buildComplianceRuleItems({
  params,
}: ActiveRuleConfig): readonly ComplianceRuleItem[] {
  const tolerance = PCT.format(params.invoiceTolerance);
  const budgetA = formatRupiah(params.ingredientBudgetPerPortion.kelompokA);
  const budgetB = formatRupiah(params.ingredientBudgetPerPortion.kelompokB);

  return [
    {
      code: 'R1',
      title: 'Harga ≤ HET / HAP',
      policy: 'Diblokir otomatis; pengecualian hanya lewat G2 dengan alasan tertulis.',
      exemptible: true,
    },
    {
      code: 'R2',
      title: `Sebaran Pemasok (≥${NUM.format(params.minSuppliers)} pemasok, pangsa ≤${PCT.format(params.maxSupplierShare)})`,
      policy: 'Agen menyebar ulang pesanan; pengecualian wajib lewat G2.',
      exemptible: true,
    },
    {
      code: 'R3',
      title: `Prioritas Pemasok Lokal (target ≥${PCT.format(params.localSupplierTarget)})`,
      policy: 'Memberi peringatan dan mengusulkan alternatif pemasok lokal.',
      exemptible: true,
    },
    {
      code: 'R4',
      title: `Larangan Barang Bersubsidi (${params.forbiddenItems.join(', ')})`,
      policy: 'Ditolak keras. Tidak dapat dikecualikan di gerbang mana pun.',
      exemptible: false,
    },
    {
      code: 'R5',
      title: `Batas Biaya Bahan per Porsi (${budgetA} / ${budgetB})`,
      policy: 'Agen mengusulkan substitusi bahan agar masuk pagu kelompok porsi.',
      exemptible: false,
    },
    {
      code: 'R6',
      title: `Batas Biaya Operasional per Porsi (≤${formatRupiah(params.maxOperationalPerPortion)})`,
      policy: 'Biaya operasional di luar bahan pokok dibatasi sesuai pagu aktif.',
      exemptible: false,
    },
    {
      code: 'R7',
      title: `Biaya Riil Nota & Toleransi Selisih (${tolerance})`,
      policy: `Selisih di atas ${tolerance} menahan pembayaran dan memicu gerbang G3.`,
      exemptible: false,
    },
    {
      code: 'R8',
      title: 'Sisa Dana Bahan Dibawa ke Periode Berikut',
      policy:
        'Sisa dana bahan akhir periode dicatat otomatis sebagai saldo bawaan ke periode berikutnya saat penutupan G5.',
      exemptible: false,
    },
    {
      code: 'R9',
      title: `${NUM.format(params.mandatoryPortalItems.length)} Komoditas Wajib Kanal Pengadaan`,
      policy: `${params.mandatoryPortalItems.join(', ')} ditandai wajib melalui kanal pengadaan.`,
      exemptible: true,
    },
    {
      code: 'R10',
      title: `Batas Maksimal ${NUM.format(params.maxPortionsPerDay)} Porsi/Hari`,
      policy: 'Input menu di atas kapasitas harian ditolak.',
      exemptible: false,
    },
  ];
}
