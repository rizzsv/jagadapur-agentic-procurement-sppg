import { AlertTriangle, Ban, ShieldCheck } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

interface ComplianceRuleItem {
  readonly code: string;
  readonly title: string;
  readonly policy: string;
  readonly exemptible: boolean;
}

const COMPLIANCE_RULES: readonly ComplianceRuleItem[] = [
  {
    code: 'R1',
    title: 'Harga ≤ HET / HAP',
    policy: 'Diblokir otomatis; pengecualian hanya lewat G2 dengan alasan tertulis.',
    exemptible: true,
  },
  {
    code: 'R2',
    title: 'Sebaran Pemasok (≥15 pemasok, pangsa ≤20%)',
    policy: 'Agen menyebar ulang pesanan; pengecualian wajib lewat G2.',
    exemptible: true,
  },
  {
    code: 'R3',
    title: 'Prioritas Pemasok Lokal',
    policy: 'Memberi peringatan dan mengusulkan alternatif pemasok lokal.',
    exemptible: true,
  },
  {
    code: 'R4',
    title: 'Larangan Barang Bersubsidi (Minyakita, LPG 3 kg, Beras SPHP)',
    policy: 'Ditolak keras. Tidak dapat dikecualikan di gerbang mana pun.',
    exemptible: false,
  },
  {
    code: 'R5',
    title: 'Batas Biaya Bahan per Porsi (Rp8.000 / Rp10.000)',
    policy: 'Agen mengusulkan substitusi bahan agar masuk pagu kelompok porsi.',
    exemptible: false,
  },
  {
    code: 'R7',
    title: 'Biaya Riil Nota & Toleransi Selisih 2%',
    policy: 'Selisih di atas 2% menahan pembayaran dan memicu gerbang G3.',
    exemptible: false,
  },
  {
    code: 'R9',
    title: '7 Komoditas Wajib Kanal Pengadaan',
    policy: 'Beras, minyak goreng, ayam, telur, sapi, ikan, susu ditandai kanal wajib.',
    exemptible: true,
  },
  {
    code: 'R10',
    title: 'Batas Maksimal 3.000 Porsi/Hari',
    policy: 'Input menu di atas kapasitas harian ditolak.',
    exemptible: false,
  },
];

function RulePolicyBadge({ rule }: { readonly rule: ComplianceRuleItem }) {
  if (rule.exemptible) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-warn">
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
        Bisa G2 (tertulis)
      </span>
    );
  }
  if (rule.code === 'R4') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-fail">
        <Ban className="h-3.5 w-3.5" aria-hidden="true" />
        Tidak bisa dikecualikan
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs text-pass">
      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
      Ketat di kode
    </span>
  );
}

export function ComplianceRulesCard() {
  return (
    <Card className="bg-surface">
      <CardHeader>
        <CardTitle className="text-base">Matriks Aturan Kepatuhan (R1–R10)</CardTitle>
        <CardDescription>
          Perhatikan bahwa <strong>R4 tidak dapat dikecualikan</strong> di gerbang mana pun.
        </CardDescription>
      </CardHeader>
      <CardContent className="divide-y divide-border">
        {COMPLIANCE_RULES.map((rule) => (
          <div
            key={rule.code}
            className="flex flex-col justify-between gap-2 py-3 sm:flex-row sm:items-center"
          >
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <Badge
                  variant={rule.exemptible ? 'neutral' : 'fail'}
                  className="px-2 py-0.5 text-xs"
                >
                  {rule.code}
                </Badge>
                <span className="text-sm font-medium text-foreground">{rule.title}</span>
              </div>
              <p className="text-xs text-muted-foreground">{rule.policy}</p>
            </div>
            <div className="shrink-0">
              <RulePolicyBadge rule={rule} />
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
