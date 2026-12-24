'use client';

import type { StartAgentRunRequest, UserRole } from '@dapurjaga/shared';
import { ArrowRight, ArrowUp, Calendar, Loader2, Sparkles, X } from 'lucide-react';
import Link from 'next/link';
import { useId, useRef, useState } from 'react';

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
        className="apple-platter flex flex-col justify-between gap-3 px-6 py-4.5 sm:flex-row sm:items-center"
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
        className="apple-glass rounded-[26px] p-5 transition-all duration-200 focus-within:ring-2 focus-within:ring-primary/20 sm:p-6"
      >
        <label
          htmlFor={inputId}
          className="mb-2.5 flex items-center gap-1.5 text-[11.5px] font-medium tracking-[-0.01em] text-muted-foreground"
        >
          <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          Asisten Belanja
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
          className="w-full bg-transparent py-1 text-[15px] leading-relaxed font-medium tracking-[-0.015em] text-foreground placeholder:font-normal placeholder:text-subtle focus:outline-none focus-visible:outline-none disabled:opacity-60"
        />

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3.5">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-grouped/85 py-1 pr-2 pl-3 transition-colors hover:bg-grouped">
            <Calendar className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <label htmlFor={dateId} className="sr-only">
              Tanggal layanan
            </label>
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
              className="tabular cursor-pointer bg-transparent text-xs font-medium text-foreground focus:outline-none disabled:opacity-60"
            />
            {serviceDate.length > 0 && !submitting ? (
              <button
                type="button"
                onClick={() => {
                  setServiceDate('');
                }}
                aria-label="Hapus tanggal layanan"
                className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-subtle transition-colors hover:bg-foreground/[0.08] hover:text-foreground"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <div className="flex items-center gap-3">
            {trimmedCommand.length > 0 && trimmedCommand.length < MIN_COMMAND_LENGTH ? (
              <span className="text-xs text-subtle">Minimal 3 karakter</span>
            ) : null}
            <button
              type="submit"
              disabled={!canSubmit}
              aria-label={submitting ? 'Menjalankan asisten belanja' : 'Jalankan Asisten Belanja'}
              title={submitting ? 'Menjalankan asisten…' : 'Jalankan Asisten Belanja'}
              className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-all duration-200 ${
                canSubmit
                  ? 'cursor-pointer bg-primary text-primary-foreground shadow-sm hover:scale-105 hover:bg-primary/95 active:scale-95'
                  : 'cursor-not-allowed bg-grouped text-subtle'
              }`}
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <ArrowUp className="h-4.5 w-4.5 stroke-[2.25]" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </form>

      <div className="flex flex-wrap items-center gap-2 px-1">
        {SUGGESTIONS.map((suggestion) => (
          <button
            key={suggestion}
            type="button"
            disabled={submitting}
            onClick={() => {
              handleSelectSuggestion(suggestion);
            }}
            className="cursor-pointer rounded-full bg-surface/80 px-3.5 py-1.5 text-xs font-medium text-muted-foreground shadow-xs backdrop-blur-md transition-all duration-150 hover:-translate-y-px hover:bg-surface hover:text-foreground hover:shadow-sm disabled:pointer-events-none disabled:opacity-45"
          >
            {suggestion}
          </button>
        ))}
      </div>
    </section>
  );
}
