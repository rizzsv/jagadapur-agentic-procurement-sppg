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
      title: 'Harga Tidak Melebihi Harga Acuan (HET / HAP)',
      policy: 'Pesanan di atas harga acuan ditahan otomatis; pengecualian wajib alasan tertulis.',
      exemptible: true,
    },
    {
      code: 'R2',
      title: `Sebaran Pemasok (min. ${NUM.format(params.minSuppliers)} pemasok, maks. ${PCT.format(params.maxSupplierShare)} per pemasok)`,
      policy: 'Asisten membagi pesanan ke beberapa pemasok agar tidak bergantung pada satu pihak.',
      exemptible: true,
    },
    {
      code: 'R3',
      title: `Prioritas Pemasok Lokal (target ≥ ${PCT.format(params.localSupplierTarget)})`,
      policy: 'Memberi peringatan dan mencarikan alternatif pemasok lokal jika porsi kurang.',
      exemptible: true,
    },
    {
      code: 'R4',
      title: `Larangan Barang Bersubsidi (${params.forbiddenItems.join(', ')})`,
      policy: 'Selalu ditolak otomatis dan tidak dapat dikecualikan dalam kondisi apa pun.',
      exemptible: false,
    },
    {
      code: 'R5',
      title: `Batas Biaya Bahan per Porsi (${budgetA} / ${budgetB})`,
      policy: 'Asisten menyesuaikan pilihan bahan agar tetap masuk batas anggaran kelompok porsi.',
      exemptible: false,
    },
    {
      code: 'R6',
      title: `Batas Biaya Operasional per Porsi (≤ ${formatRupiah(params.maxOperationalPerPortion)})`,
      policy: 'Biaya operasional di luar bahan pokok dibatasi sesuai ketentuan periode aktif.',
      exemptible: false,
    },
    {
      code: 'R7',
      title: `Kesesuaian Nota & Toleransi Selisih (${tolerance})`,
      policy: `Selisih tagihan di atas ${tolerance} menahan pembayaran untuk pengajuan retur.`,
      exemptible: false,
    },
    {
      code: 'R8',
      title: 'Sisa Dana Bahan Dibawa ke Periode Berikutnya',
      policy:
        'Sisa anggaran bahan di akhir periode otomatis dicatat sebagai saldo bawaan saat laporan dikunci.',
      exemptible: false,
    },
    {
      code: 'R9',
      title: `${NUM.format(params.mandatoryPortalItems.length)} Komoditas Wajib Kanal Pengadaan`,
      policy: `${params.mandatoryPortalItems.join(', ')} wajib dipesan melalui kanal pengadaan resmi.`,
      exemptible: true,
    },
    {
      code: 'R10',
      title: `Batas Maksimal ${NUM.format(params.maxPortionsPerDay)} Porsi per Hari`,
      policy: 'Rencana menu yang melebihi kapasitas produksi harian ditolak otomatis.',
      exemptible: false,
    },
  ];
}
