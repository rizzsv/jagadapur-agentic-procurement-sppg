import {
  CheckSquare,
  FileBarChart2,
  History,
  LayoutDashboard,
  PackageCheck,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type * as React from 'react';

export interface NavItem {
  readonly href: string;
  readonly matchPrefix: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly group: 'operasional' | 'kendali';
  readonly icon: React.ComponentType<{ readonly className?: string }>;
  readonly mobile?: boolean;
}

export const NAV_ITEMS: readonly NavItem[] = [
  {
    href: '/dashboard',
    matchPrefix: '/dashboard',
    label: 'Ringkasan',
    shortLabel: 'Ringkasan',
    group: 'operasional',
    icon: LayoutDashboard,
    mobile: true,
  },
  {
    href: '/runs/demo',
    matchPrefix: '/runs',
    label: 'Asisten Belanja',
    shortLabel: 'Asisten',
    group: 'operasional',
    icon: Sparkles,
    mobile: true,
  },
  {
    href: '/approvals',
    matchPrefix: '/approvals',
    label: 'Persetujuan',
    shortLabel: 'Setujui',
    group: 'operasional',
    icon: CheckSquare,
    mobile: true,
  },
  {
    href: '/receipts',
    matchPrefix: '/receipts',
    label: 'Penerimaan',
    shortLabel: 'Terima',
    group: 'kendali',
    icon: PackageCheck,
  },
  {
    href: '/exceptions',
    matchPrefix: '/exceptions',
    label: 'Aturan Belanja',
    shortLabel: 'Aturan',
    group: 'kendali',
    icon: ShieldAlert,
  },
  {
    href: '/reports/active',
    matchPrefix: '/reports',
    label: 'Laporan',
    shortLabel: 'Laporan',
    group: 'kendali',
    icon: FileBarChart2,
  },
  {
    href: '/audit/latest',
    matchPrefix: '/audit',
    label: 'Riwayat',
    shortLabel: 'Riwayat',
    group: 'kendali',
    icon: History,
    mobile: true,
  },
];

export const OPERATIONAL_NAV_ITEMS: readonly NavItem[] = NAV_ITEMS.filter(
  (item) => item.group === 'operasional',
);

export const CONTROL_NAV_ITEMS: readonly NavItem[] = NAV_ITEMS.filter(
  (item) => item.group === 'kendali',
);

export const MOBILE_NAV_ITEMS: readonly NavItem[] = NAV_ITEMS.filter(
  (item) => item.mobile === true,
);
