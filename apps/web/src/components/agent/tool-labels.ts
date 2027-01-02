const TOOL_LABELS: Readonly<Record<string, string>> = {
  get_menu_plan: 'Membaca rencana menu',
  compute_requirements: 'Menghitung kebutuhan bahan',
  get_inventory: 'Mengecek stok dapur',
  search_catalog: 'Mencari katalog bahan',
  get_reference_price: 'Mengecek harga acuan',
  list_suppliers: 'Memilih pemasok lokal',
  request_quotes: 'Meminta penawaran harga',
  collect_quotes: 'Mengumpulkan penawaran',
  allocate_suppliers: 'Membagi pesanan ke pemasok',
  check_compliance: 'Memeriksa kepatuhan aturan',
  create_po_drafts: 'Menyiapkan draf pesanan',
  request_approval: 'Mengajukan persetujuan',
  send_purchase_orders: 'Mengirim pesanan ke pemasok',
  propose_return: 'Mengajukan retur barang',
  match_invoice: 'Mencocokkan nota dan barang',
  schedule_payment: 'Menjadwalkan pembayaran',
  draft_period_report: 'Menyusun laporan periode',
};

const GATE_TITLES: Readonly<Record<string, string>> = {
  G1: 'Kirim Pesanan',
  G2: 'Pengecualian Aturan',
  G3: 'Retur & Selisih',
  G4: 'Pencairan Pembayaran',
  G5: 'Kunci Laporan',
};

const AUDIT_ACTION_LABELS: Readonly<Record<string, string>> = {
  AGENT_PLAN_CREATED: 'Rencana belanja disusun',
  AGENT_TOOL_CALLED: 'Asisten menjalankan langkah',
  APPROVAL_REQUESTED: 'Persetujuan diajukan',
  APPROVAL_DECIDED: 'Keputusan persetujuan dicatat',
  APPROVAL_CONSUMED: 'Persetujuan digunakan',
  APPROVAL_EXPIRED: 'Persetujuan kedaluwarsa',
  PO_DRAFT_CREATED: 'Draf pesanan disiapkan',
  PO_SENT: 'Pesanan dikirim ke pemasok',
  RFQ_REQUESTED: 'Permintaan penawaran dikirim',
  QUOTE_COLLECTED: 'Penawaran harga dicatat',
  RECEIPT_RECORDED: 'Penerimaan barang dicatat',
  INVOICE_MATCHED: 'Nota dan barang dicocokkan',
  RETURN_PROPOSED: 'Usulan retur diajukan',
  PAYMENT_SCHEDULED: 'Pembayaran dijadwalkan',
  PERIOD_LOCKED: 'Laporan periode dikunci',
  RUN_STARTED: 'Asisten mulai bekerja',
  RUN_COMPLETED: 'Asisten selesai bekerja',
  RUN_FAILED: 'Proses asisten terhenti',
  RUN_STOPPED: 'Proses asisten dihentikan',
};

function humanizeCode(code: string): string {
  const words = code
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
  if (!words) return code;
  return words.charAt(0).toUpperCase() + words.slice(1).toLowerCase();
}

export function formatToolLabel(toolName: string): string {
  return TOOL_LABELS[toolName] ?? humanizeCode(toolName);
}

export function formatGateTitle(gate: string): string {
  return GATE_TITLES[gate] ?? `Persetujuan ${gate}`;
}

export function formatAuditActionLabel(action: string): string {
  return AUDIT_ACTION_LABELS[action] ?? humanizeCode(action);
}
