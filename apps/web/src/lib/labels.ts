const PORTION_GROUP_LABELS: Readonly<Record<string, string>> = {
  kelompokA: 'Kelompok A',
  kelompokB: 'Kelompok B',
};

const APPROVAL_STATUS_LABELS: Readonly<Record<string, string>> = {
  PENDING: 'Menunggu',
  APPROVED: 'Disetujui',
  CONSUMED: 'Terpakai',
  REJECTED: 'Ditolak',
  EXPIRED: 'Kedaluwarsa',
};

const RUN_STATUS_LABELS: Readonly<Record<string, string>> = {
  COMPLETED: 'Selesai',
  RUNNING: 'Sedang berjalan',
  WAITING_APPROVAL: 'Menunggu persetujuan',
  FAILED: 'Perlu perhatian',
  STOPPED: 'Dihentikan',
  RESUMABLE: 'Siap dilanjutkan',
  PENDING: 'Menunggu',
};

const PERIOD_STATUS_LABELS: Readonly<Record<string, string>> = {
  ACTIVE: 'Aktif',
  DRAFT: 'Draf',
  LOCKED: 'Terkunci',
  CLOSED: 'Ditutup',
};

const VERDICT_LABELS: Readonly<Record<string, string>> = {
  PASS: 'Lolos',
  PASS_WITH_WARNINGS: 'Lolos dengan catatan',
  NEEDS_EXCEPTION: 'Perlu persetujuan khusus',
  BLOCKED: 'Diblokir',
};

const GATE_LABELS: Readonly<Record<string, string>> = {
  G1: 'Kirim Pesanan',
  G2: 'Pengecualian Aturan',
  G3: 'Retur & Selisih',
  G4: 'Pencairan Pembayaran',
  G5: 'Kunci Laporan',
};

function toCleanTitle(value: string): string {
  const spaced = value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
  if (!spaced) return value;
  return spaced
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

export function formatPortionGroupLabel(code: string): string {
  return PORTION_GROUP_LABELS[code] ?? toCleanTitle(code);
}

export function formatApprovalStatusLabel(status: string): string {
  return APPROVAL_STATUS_LABELS[status] ?? toCleanTitle(status);
}

export function formatRunStatusLabel(status: string): string {
  return RUN_STATUS_LABELS[status] ?? toCleanTitle(status);
}

export function formatPeriodStatusLabel(status: string): string {
  return PERIOD_STATUS_LABELS[status] ?? toCleanTitle(status);
}

export function formatVerdictLabel(verdict: string): string {
  return VERDICT_LABELS[verdict] ?? toCleanTitle(verdict);
}

export function formatGateLabel(gate: string): string {
  return GATE_LABELS[gate] ?? gate;
}
