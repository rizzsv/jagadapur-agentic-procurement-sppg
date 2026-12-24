'use client';

import {
  formatRupiah,
  formatWibDate,
  type NextServiceDate,
  type StartAgentRunRequest,
  type UserRole,
} from '@dapurjaga/shared';
import { ArrowRight, Cpu, Loader2, Play } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { MissionOptions } from '@/features/dashboard/mission-options';

const AGENT_STAGES: readonly {
  readonly step: string;
  readonly title: string;
  readonly note: string;
}[] = [
  { step: '1', title: 'Baca Data Dapur', note: 'Menu, porsi & stok' },
  { step: '2', title: 'Susun Draf PO', note: 'RFQ, pemasok & aturan' },
  { step: '3', title: 'Izin Manusia', note: 'Tinjau sebelum kirim' },
  { step: '4', title: 'Kirim / Revisi', note: 'Eksekusi atau perbaiki' },
];

export interface AssistantCommandBoxProps {
  readonly role: UserRole;
  readonly nextServiceDate: NextServiceDate | null;
  readonly draftedRupiah: string;
  readonly periodStartDate: string;
  readonly periodEndDate: string;
  readonly submitting: boolean;
  readonly onLaunch: (input: StartAgentRunRequest) => Promise<void>;
}

function buildOperationalGoal(serviceDate: string, constraint: string): string {
  const base =
    serviceDate.length > 0
      ? `Siapkan rencana belanja, penawaran pemasok, dan draf pesanan untuk layanan ${formatWibDate(serviceDate)}.`
      : 'Siapkan rencana belanja, penawaran pemasok, dan draf pesanan untuk periode aktif.';
  const cleanConstraint = constraint.trim();
  return cleanConstraint.length === 0
    ? base
    : `${base} Arahan khusus: ${cleanConstraint}`.slice(0, 500);
}

export function AssistantCommandBox({
  role,
  nextServiceDate,
  draftedRupiah,
  periodStartDate,
  periodEndDate,
  submitting,
  onLaunch,
}: AssistantCommandBoxProps) {
  const [serviceDate, setServiceDate] = useState(nextServiceDate?.serviceDate ?? '');
  const [constraint, setConstraint] = useState('');

  if (role !== 'PENGAWAS_KEUANGAN') {
    return (
      <section
        aria-label="Misi Belanja Otomatis"
        className="apple-platter flex flex-col justify-between gap-3 px-6 py-4.5 sm:flex-row sm:items-center"
      >
        <p className="text-sm text-muted-foreground">
          Hanya Pengawas Keuangan yang dapat menugaskan agen belanja. Anda tetap dapat meninjau
          persetujuan dan riwayat.
        </p>
        <Link
          href="/approvals"
          className="inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-primary hover:underline"
        >
          Tinjau Persetujuan
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </section>
    );
  }

  const trimmedDate = serviceDate.trim();
  const hasDraft = draftedRupiah !== '0';

  async function handleDispatch(): Promise<void> {
    if (submitting) return;
    await onLaunch({
      goal: buildOperationalGoal(trimmedDate, constraint),
      ...(trimmedDate.length > 0 ? { serviceDates: [trimmedDate] } : {}),
    });
  }

  return (
    <section aria-label="Misi Belanja Otomatis" className="apple-platter space-y-5 p-6 sm:p-7">
      <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-[-0.01em] text-primary">
              <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
              Misi Belanja Otomatis
            </span>
            <Badge
              variant={hasDraft ? 'warn' : 'pass'}
              className="tabular border-none px-2.5 py-0.5 text-[11px]"
            >
              {hasDraft ? `Draf berjalan ${formatRupiah(draftedRupiah)}` : 'Siap ditugaskan'}
            </Badge>
          </div>
          <h2 className="tabular text-[20px] leading-snug font-bold tracking-[-0.025em] text-foreground">
            {nextServiceDate
              ? `Belanja ${formatWibDate(nextServiceDate.serviceDate)} · ${nextServiceDate.portionsTotal.toLocaleString('id-ID')} porsi · Pagu ${formatRupiah(nextServiceDate.budgetRupiah)}`
              : `Belanja Periode ${formatWibDate(periodStartDate)} – ${formatWibDate(periodEndDate)}`}
          </h2>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Agen membaca menu dan stok dapur, meminta penawaran pemasok, memverifikasi aturan, lalu
            berhenti meminta izin manusia sebelum mengirim PO.
          </p>
        </div>

        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleDispatch()}
          className="inline-flex h-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full bg-primary px-5 text-[13.5px] font-semibold text-primary-foreground shadow-sm transition-all duration-150 hover:bg-primary/92 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-55"
        >
          {submitting ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
          )}
          {submitting ? 'Menugaskan Agen…' : 'Tugaskan Agen Siapkan Belanja'}
        </button>
      </div>

      <ol aria-label="Siklus Kerja Agen" className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {AGENT_STAGES.map((stage) => (
          <li key={stage.step} className="rounded-2xl bg-grouped/60 px-3.5 py-3">
            <p className="text-xs font-semibold tracking-[-0.01em] text-foreground">
              {stage.step}. {stage.title}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">{stage.note}</p>
          </li>
        ))}
      </ol>

      <MissionOptions
        serviceDate={serviceDate}
        constraint={constraint}
        periodStartDate={periodStartDate}
        periodEndDate={periodEndDate}
        submitting={submitting}
        onServiceDateChange={setServiceDate}
        onConstraintChange={setConstraint}
        onSubmit={() => void handleDispatch()}
      />
    </section>
  );
}
