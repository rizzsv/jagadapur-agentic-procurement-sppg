'use client';

import { AlertTriangle, FlaskConical } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { probeApprovalDecisionRaw } from '@/lib/api';

interface JuryProbePanelProps {
  readonly approvalId: string;
  readonly payloadHash: string;
  readonly accessToken: string | null;
}

interface ProbeResult {
  readonly label: string;
  readonly status: number;
  readonly code: string;
  readonly message: string;
}

/**
 * T-45 Jury Integrity Probe, hidden by default and gated to demo mode
 * via `?demo=1` query param or explicit user opt-in (no extra NEXT_PUBLIC_* env var).
 */
export function JuryProbePanel({ approvalId, payloadHash, accessToken }: JuryProbePanelProps) {
  const [demoEnabled, setDemoEnabled] = useState(false);
  const [probeResult, setProbeResult] = useState<ProbeResult | null>(null);
  const [probing, setProbing] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('demo') === '1') {
      setDemoEnabled(true);
    }
  }, []);

  async function runJuryProbe(kind: 'tampered_hash' | 'no_token'): Promise<void> {
    setProbing(true);
    setProbeResult(null);
    try {
      const tamperedHash = payloadHash.startsWith('0')
        ? `f${payloadHash.slice(1)}`
        : `0${payloadHash.slice(1)}`;
      const res = await probeApprovalDecisionRaw({
        approvalId,
        token: kind === 'no_token' ? null : accessToken,
        decision: 'APPROVE',
        payloadHash: kind === 'tampered_hash' ? tamperedHash : payloadHash,
      });
      setProbeResult({
        label:
          kind === 'tampered_hash'
            ? 'Percobaan menyetujui data yang isi dokumennya diubah'
            : 'Percobaan menyetujui tanpa sesi masuk',
        ...res,
      });
    } finally {
      setProbing(false);
    }
  }

  if (!demoEnabled) {
    return (
      <div className="flex justify-center pt-1">
        <button
          type="button"
          onClick={() => {
            setDemoEnabled(true);
          }}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-[11.5px] font-medium text-subtle transition-colors hover:bg-grouped hover:text-foreground"
        >
          <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
          Mode Uji Keamanan (Demo)
        </button>
      </div>
    );
  }

  return (
    <section
      aria-label="Mode Uji Keamanan Demo"
      className="space-y-3 rounded-2xl border border-border bg-surface p-4 text-xs"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold text-foreground">
          <FlaskConical className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <span>Uji Keamanan Persetujuan (Demo)</span>
        </div>
        <button
          type="button"
          onClick={() => {
            setDemoEnabled(false);
            setProbeResult(null);
          }}
          className="cursor-pointer text-[11px] font-medium text-muted-foreground hover:text-foreground"
        >
          Tutup
        </button>
      </div>

      <div className="flex items-center gap-2 rounded-xl bg-warn-surface/70 px-3 py-2 text-[11.5px] font-medium text-warn">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Khusus demonstrasi penolakan otomatis di server</span>
      </div>

      <p className="leading-relaxed text-muted-foreground">
        Buktikan bahwa server menolak persetujuan jika isi dokumen berubah atau dikirim tanpa masuk
        akun.
      </p>

      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={probing}
          onClick={() => {
            void runJuryProbe('tampered_hash');
          }}
        >
          Uji Data Diubah (422)
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={probing}
          onClick={() => {
            void runJuryProbe('no_token');
          }}
        >
          Uji Tanpa Login (401)
        </Button>
      </div>

      {probeResult ? (
        <div className="rounded-xl border border-fail/25 bg-fail-surface p-3 text-fail">
          <p className="font-mono text-[11.5px] font-semibold">
            HTTP {probeResult.status} · {probeResult.code}
          </p>
          <p className="mt-1 text-foreground">{probeResult.label}</p>
          <p className="mt-0.5 text-muted-foreground">{probeResult.message}</p>
        </div>
      ) : null}
    </section>
  );
}
