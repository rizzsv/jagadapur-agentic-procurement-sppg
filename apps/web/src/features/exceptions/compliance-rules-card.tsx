import { formatWibDate } from '@dapurjaga/shared';
import { AlertTriangle, Ban, ShieldCheck } from 'lucide-react';
import Link from 'next/link';

import { Badge } from '@/components/ui/badge';
import {
  buildComplianceRuleItems,
  type ComplianceRuleItem,
} from '@/features/exceptions/rule-items';
import type { ActiveRuleConfig } from '@/lib/api';

interface ComplianceRulesCardProps {
  readonly rules: ActiveRuleConfig | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly isAuthenticated: boolean;
}

function RulePolicyBadge({ rule }: { readonly rule: ComplianceRuleItem }) {
  if (rule.exemptible) {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-warn">
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
        Bisa dikecualikan tertulis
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
    <span className="inline-flex items-center gap-1 text-xs font-medium text-pass">
      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
      Berlaku otomatis
    </span>
  );
}

export function ComplianceRulesCard({
  rules,
  loading,
  error,
  isAuthenticated,
}: ComplianceRulesCardProps) {
  const items = rules ? buildComplianceRuleItems(rules) : [];

  return (
    <section aria-labelledby="rules-heading" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2
            id="rules-heading"
            className="text-[15px] font-semibold tracking-[-0.015em] text-foreground"
          >
            Daftar Aturan Belanja Aktif
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {rules ? (
              <>
                Berlaku sejak{' '}
                <span className="tabular font-medium text-foreground">
                  {formatWibDate(rules.effectiveFrom)}
                </span>{' '}
                ·{' '}
              </>
            ) : null}
            Larangan barang bersubsidi tidak dapat dikecualikan dalam kondisi apa pun.
          </p>
        </div>
        {rules ? (
          <Badge variant="neutral" className="tabular border-none px-2.5 py-0.5 text-xs">
            Versi {String(rules.version)}
          </Badge>
        ) : null}
      </div>

      {!isAuthenticated ? (
        <div className="rounded-2xl border border-dashed border-border px-5 py-6 text-sm text-muted-foreground">
          Masuk terlebih dahulu untuk melihat parameter aturan belanja aktif.{' '}
          <Link href="/login" className="font-semibold text-primary hover:underline">
            Masuk Demo →
          </Link>
        </div>
      ) : error ? (
        <div
          role="alert"
          className="rounded-2xl border border-fail/25 bg-fail-surface px-4 py-3 text-xs text-fail"
        >
          {error}
        </div>
      ) : loading && !rules ? (
        <div role="status" aria-label="Memuat parameter aturan aktif" className="space-y-2">
          <div className="h-14 animate-pulse rounded-2xl bg-grouped" />
          <div className="h-14 animate-pulse rounded-2xl bg-grouped" />
          <div className="h-14 animate-pulse rounded-2xl bg-grouped" />
        </div>
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
          {items.map((rule) => (
            <div
              key={rule.code}
              className="flex flex-col justify-between gap-2 px-5 py-3.5 sm:flex-row sm:items-center"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-foreground">{rule.title}</span>
                  <Badge
                    variant={rule.code === 'R4' ? 'fail' : 'neutral'}
                    className="border-none px-2 py-0.5 font-mono text-[11px]"
                  >
                    {rule.code}
                  </Badge>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">{rule.policy}</p>
              </div>
              <div className="shrink-0">
                <RulePolicyBadge rule={rule} />
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
