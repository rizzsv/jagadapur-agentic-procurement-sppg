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
            ? 'Kirim persetujuan dengan payloadHash yang diubah 1 karakter'
            : 'Kirim persetujuan tanpa token otorisasi',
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
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
          Aktifkan Mode Uji Juri (Demo)
        </button>
      </div>
    );
  }

  return (
    <section
      aria-label="Mode Uji Juri Demo"
      className="space-y-3 rounded-2xl border border-warn/35 bg-surface p-4 text-xs"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold text-foreground">
          <FlaskConical className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <span>Mode Uji Juri (T-45): Buktikan Penolakan Backend</span>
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

      <div className="flex items-center gap-2 rounded-xl bg-warn-surface px-3 py-2 text-[11.5px] font-medium text-warn">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Khusus mode demo pengujian integritas gerbang</span>
      </div>

      <p className="text-muted-foreground">
        Uji langsung bahwa backend menolak persetujuan jika hash diubah (<code>422</code>) atau
        tanpa token (<code>401</code>).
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
          Uji Hash Diubah (422)
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={probing}
          onClick={() => {
            void runJuryProbe('no_token');
          }}
        >
          Uji Tanpa Token (401)
        </Button>
      </div>

      {probeResult ? (
        <div className="rounded-xl bg-fail-surface p-3 text-fail">
          <p className="font-semibold">
            HTTP {probeResult.status} · {probeResult.code}
          </p>
          <p className="mt-0.5 text-foreground/90">{probeResult.label}</p>
          <p className="mt-1 text-foreground/80">{probeResult.message}</p>
        </div>
      ) : null}
    </section>
  );
}
