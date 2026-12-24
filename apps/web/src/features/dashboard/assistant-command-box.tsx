'use client';

import type { StartAgentRunRequest, UserRole } from '@dapurjaga/shared';
import { ArrowRight, Calendar, Loader2, Sparkles, X } from 'lucide-react';
import Link from 'next/link';
import { useId, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';

const MIN_COMMAND_LENGTH = 3;
const MAX_COMMAND_LENGTH = 500;

const SUGGESTIONS: readonly string[] = [
  'Siapkan belanja layanan berikutnya',
  'Siapkan belanja dengan prioritas pemasok lokal',
  'Periksa stok dapur dan siapkan draf pesanan',
];

export interface AssistantCommandBoxProps {
  readonly role: UserRole;
  readonly nextServiceDate: string | null;
  readonly periodStartDate: string;
  readonly periodEndDate: string;
  readonly submitting: boolean;
  readonly onLaunch: (input: StartAgentRunRequest) => Promise<void>;
}

export function AssistantCommandBox({
  role,
  nextServiceDate,
  periodStartDate,
  periodEndDate,
  submitting,
  onLaunch,
}: AssistantCommandBoxProps) {
  const inputId = useId();
  const dateId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [command, setCommand] = useState('');
  const [serviceDate, setServiceDate] = useState(nextServiceDate ?? '');

  if (role !== 'PENGAWAS_KEUANGAN') {
    return (
      <section
        aria-label="Asisten Belanja"
        className="flex flex-col justify-between gap-3 rounded-2xl border border-border bg-grouped/80 px-4 py-3.5 sm:flex-row sm:items-center sm:px-5"
      >
        <p className="text-sm text-muted-foreground">
          Hanya Pengawas Keuangan yang dapat menjalankan asisten belanja. Anda tetap dapat meninjau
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

  const trimmedCommand = command.trim();
  const canSubmit = !submitting && trimmedCommand.length >= MIN_COMMAND_LENGTH;

  function handleSelectSuggestion(text: string): void {
    setCommand(text);
    inputRef.current?.focus();
  }

  async function handleLaunch(): Promise<void> {
    if (!canSubmit) return;
    const trimmedDate = serviceDate.trim();
    await onLaunch({
      goal: trimmedCommand,
      ...(trimmedDate.length > 0 ? { serviceDates: [trimmedDate] } : {}),
    });
  }

  return (
    <section aria-label="Asisten Belanja" className="space-y-3">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void handleLaunch();
        }}
        className="rounded-2xl border border-border bg-grouped/80 p-3.5 transition-all duration-150 focus-within:border-primary/40 focus-within:bg-surface focus-within:shadow-sm focus-within:ring-2 focus-within:ring-primary/15 sm:p-4"
      >
        <label
          htmlFor={inputId}
          className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
        >
          <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          Perintah untuk Asisten Belanja
        </label>

        <input
          ref={inputRef}
          id={inputId}
          type="text"
          value={command}
          maxLength={MAX_COMMAND_LENGTH}
          disabled={submitting}
          autoComplete="off"
          placeholder="Tulis perintah belanja, mis. Siapkan belanja bahan untuk besok..."
          onChange={(event) => {
            setCommand(event.target.value);
          }}
          className="w-full bg-transparent text-[15px] font-medium tracking-[-0.01em] text-foreground placeholder:font-normal placeholder:text-subtle focus:outline-none focus-visible:outline-none disabled:opacity-60"
        />

        <div className="mt-3.5 flex flex-col gap-3 border-t border-border pt-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor={dateId}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
            >
              <Calendar className="h-3.5 w-3.5 text-subtle" aria-hidden="true" />
              Tanggal layanan
            </label>
            <div className="inline-flex items-center gap-1">
              <input
                id={dateId}
                type="date"
                value={serviceDate}
                min={periodStartDate}
                max={periodEndDate}
                disabled={submitting}
                onChange={(event) => {
                  setServiceDate(event.target.value);
                }}
                className="tabular h-8 rounded-full border border-border bg-surface px-3 text-xs font-medium text-foreground transition-colors hover:border-border-strong focus:border-primary/40 disabled:opacity-60"
              />
              {serviceDate.length > 0 && !submitting ? (
                <button
                  type="button"
                  onClick={() => {
                    setServiceDate('');
                  }}
                  aria-label="Hapus tanggal layanan"
                  className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-subtle transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>

          <div className="flex items-center justify-end gap-3">
            {trimmedCommand.length > 0 && trimmedCommand.length < MIN_COMMAND_LENGTH ? (
              <span className="text-xs text-subtle">Minimal 3 karakter</span>
            ) : null}
            <Button type="submit" variant="primary" size="md" disabled={!canSubmit}>
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : null}
              {submitting ? 'Menjalankan…' : 'Jalankan Asisten'}
              {submitting ? null : <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />}
            </Button>
          </div>
        </div>
      </form>

      <div className="flex flex-wrap items-center gap-2">
        {SUGGESTIONS.map((suggestion) => (
          <button
            key={suggestion}
            type="button"
            disabled={submitting}
            onClick={() => {
              handleSelectSuggestion(suggestion);
            }}
            className="cursor-pointer rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-border-strong hover:bg-grouped hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
          >
            {suggestion}
          </button>
        ))}
      </div>
    </section>
  );
}
