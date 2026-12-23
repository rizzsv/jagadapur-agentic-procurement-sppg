'use client';

import { formatRupiah } from '@dapurjaga/shared';
import { AlertTriangle, CheckCircle2, PackageCheck, Scale } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

interface ThreeWayRow {
  readonly id: string;
  readonly poNumber: string;
  readonly supplier: string;
  readonly commodity: string;
  readonly poQtyKg: number;
  readonly receivedQtyKg: number;
  readonly invoiceAmountRupiah: string;
  readonly poAmountRupiah: string;
  readonly status: 'MATCHED' | 'DISCREPANCY';
  readonly note: string;
}

const SYNTHETIC_RECEIVING_ROWS: readonly ThreeWayRow[] = [
  {
    id: 'gr-01',
    poNumber: 'PO-2027-001',
    supplier: 'UD Sumber Pangan Bogor',
    commodity: 'Beras Medium Zona 1',
    poQtyKg: 225,
    receivedQtyKg: 225,
    poAmountRupiah: '2812500',
    invoiceAmountRupiah: '2812500',
    status: 'MATCHED',
    note: 'Cocok 3 arah (PO = Terima = Invoice). Siap masuk antrean bayar G4.',
  },
  {
    id: 'gr-02',
    poNumber: 'PO-2027-004',
    supplier: 'CV Ternak Mandiri Ciawi',
    commodity: 'Daging Ayam Ras Segar',
    poQtyKg: 210,
    receivedQtyKg: 202,
    poAmountRupiah: '7350000',
    invoiceAmountRupiah: '7350000',
    status: 'DISCREPANCY',
    note: 'Kurang 8 kg (3,8% > toleransi R7 2%). Pembayaran ditahan; usulkan potong tagihan di G3.',
  },
  {
    id: 'gr-03',
    poNumber: 'PO-2027-009',
    supplier: 'Koperasi Tani Sukamakmur',
    commodity: 'Telur Ayam Ras',
    poQtyKg: 150,
    receivedQtyKg: 150,
    poAmountRupiah: '4200000',
    invoiceAmountRupiah: '4200000',
    status: 'MATCHED',
    note: 'Cocok 3 arah. Rekening pemasok terverifikasi.',
  },
];

export default function ReceiptsPage() {
  const [filter, setFilter] = useState<'ALL' | 'DISCREPANCY'>('ALL');
  const rows =
    filter === 'DISCREPANCY'
      ? SYNTHETIC_RECEIVING_ROWS.filter((r) => r.status === 'DISCREPANCY')
      : SYNTHETIC_RECEIVING_ROWS;

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
            Cocok Tiga Dokumen · Toleransi R7 (2%)
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-foreground">
            Penerimaan Barang &amp; 3-Way Matching
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Membandingkan PO, bukti terima dapur, dan tagihan pemasok agar petugas hanya mengurus
            selisih.
          </p>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => {
              setFilter('ALL');
            }}
            className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-medium ${
              filter === 'ALL'
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border bg-surface text-muted-foreground hover:bg-muted'
            }`}
          >
            Semua ({SYNTHETIC_RECEIVING_ROWS.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setFilter('DISCREPANCY');
            }}
            className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-medium ${
              filter === 'DISCREPANCY'
                ? 'border-fail bg-fail text-primary-foreground'
                : 'border-border bg-surface text-muted-foreground hover:bg-muted'
            }`}
          >
            Selisih Saja (1)
          </button>
        </div>
      </div>

      <Card className="bg-surface">
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle className="text-base">Daftar Penerimaan Sintetis (Skenario Demo)</CardTitle>
            <CardDescription>
              Menampilkan skenario gangguan ayam kurang 8 kg yang memicu gerbang G3 sebelum
              pembayaran G4.
            </CardDescription>
          </div>
          <PackageCheck className="h-5 w-5 text-primary" aria-hidden="true" />
        </CardHeader>
        <CardContent className="divide-y divide-border">
          {rows.map((row) => (
            <div key={row.id} className="space-y-2 py-4 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {row.status === 'MATCHED' ? (
                    <CheckCircle2 className="h-4 w-4 text-pass" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-fail" aria-hidden="true" />
                  )}
                  <span className="font-mono text-xs font-semibold text-foreground">
                    {row.poNumber}
                  </span>
                  <span className="text-sm font-medium text-foreground">{row.supplier}</span>
                </div>
                <Badge variant={row.status === 'MATCHED' ? 'pass' : 'fail'}>
                  {row.status === 'MATCHED' ? 'Cocok 3 Arah' : 'Selisih > 2% (Picu G3)'}
                </Badge>
              </div>

              <div className="grid gap-2 rounded-xl border border-border bg-muted/30 p-3 text-xs sm:grid-cols-3">
                <div>
                  <p className="text-muted-foreground">Komoditas &amp; PO</p>
                  <p className="tabular mt-0.5 font-medium text-foreground">
                    {row.commodity} · {row.poQtyKg} kg
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Diterima Dapur</p>
                  <p
                    className={`tabular mt-0.5 font-medium ${
                      row.receivedQtyKg < row.poQtyKg ? 'text-fail' : 'text-pass'
                    }`}
                  >
                    {row.receivedQtyKg} kg
                    {row.receivedQtyKg < row.poQtyKg
                      ? ` (kurang ${String(row.poQtyKg - row.receivedQtyKg)} kg)`
                      : ' (lengkap)'}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Tagihan vs PO</p>
                  <p className="tabular mt-0.5 font-medium text-foreground">
                    {formatRupiah(row.invoiceAmountRupiah)} / {formatRupiah(row.poAmountRupiah)}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <Scale className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                  {row.note}
                </span>
                {row.status === 'DISCREPANCY' ? (
                  <Link href="/approvals" className="font-medium text-primary hover:underline">
                    Tinjau Gerbang G3 →
                  </Link>
                ) : null}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
