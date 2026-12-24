import { formatWibDate } from '@dapurjaga/shared';
import { AlertTriangle, Ban, ShieldCheck } from 'lucide-react';
import Link from 'next/link';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
      <span className="inline-flex items-center gap-1 text-xs text-warn">
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
        Bisa G2 (tertulis)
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
    <span className="inline-flex items-center gap-1 text-xs text-pass">
      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
      Ketat di kode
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
    <Card className="bg-surface">
      <CardHeader className="flex-row items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="text-base">Matriks Aturan Kepatuhan (R1–R10)</CardTitle>
          <CardDescription>
            {rules ? (
              <>
                Parameter aturan aktif versi{' '}
                <span className="tabular font-medium">{String(rules.version)}</span>, berlaku sejak{' '}
                <span className="tabular font-medium">{formatWibDate(rules.effectiveFrom)}</span>
                .{' '}
              </>
            ) : null}
            <strong>R4 tidak dapat dikecualikan</strong> di gerbang mana pun.
          </CardDescription>
        </div>
        {rules ? (
          <Badge variant="neutral" className="tabular shrink-0">
            Versi {String(rules.version)}
          </Badge>
        ) : null}
      </CardHeader>
      <CardContent className="divide-y divide-border">
        {!isAuthenticated ? (
          <div className="py-4 text-sm text-muted-foreground">
            Masuk terlebih dahulu untuk memuat parameter aturan aktif dari database.{' '}
            <Link href="/login" className="font-semibold text-primary hover:underline">
              Masuk Demo →
            </Link>
          </div>
        ) : error ? (
          <div
            role="alert"
            className="rounded-xl border border-fail/30 bg-fail-surface px-4 py-3 text-xs text-fail"
          >
            {error}
          </div>
        ) : loading && !rules ? (
          <div role="status" aria-label="Memuat parameter aturan aktif" className="space-y-2 py-2">
            <div className="h-10 animate-pulse rounded-xl bg-muted/60" />
            <div className="h-10 animate-pulse rounded-xl bg-muted/60" />
            <div className="h-10 animate-pulse rounded-xl bg-muted/60" />
          </div>
        ) : (
          items.map((rule) => (
            <div
              key={rule.code}
              className="flex flex-col justify-between gap-2 py-3 sm:flex-row sm:items-center"
            >
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <Badge
                    variant={rule.exemptible ? 'neutral' : 'fail'}
                    className="px-2 py-0.5 text-xs"
                  >
                    {rule.code}
                  </Badge>
                  <span className="text-sm font-medium text-foreground">{rule.title}</span>
                </div>
                <p className="text-xs text-muted-foreground">{rule.policy}</p>
              </div>
              <div className="shrink-0">
                <RulePolicyBadge rule={rule} />
              </div>
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}
