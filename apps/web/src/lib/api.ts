import {
  AgentRunDetailSchema,
  AgentStepListSchema,
  ApprovalDecisionRequestSchema,
  ApprovalDecisionResponseSchema,
  ApprovalDetailSchema,
  ApprovalListSchema,
  AuditEventListSchema,
  AuditVerificationSchema,
  DemoLoginRequestSchema,
  DemoLoginResponseSchema,
  ErrorEnvelopeSchema,
  HealthResponseSchema,
  MeResponseSchema,
  PeriodDashboardSchema,
  StartAgentRunRequestSchema,
  StartAgentRunResponseSchema,
  type AgentRunDetail,
  type AgentStepList,
  type ApprovalDecisionRequest,
  type ApprovalDecisionResponse,
  type ApprovalDetail,
  type ApprovalList,
  type ApprovalStatus,
  type AuditEventList,
  type AuditVerification,
  type DemoLoginResponse,
  type HealthResponse,
  type MeResponse,
  type PeriodDashboard,
  type StartAgentRunRequest,
  type StartAgentRunResponse,
  type UserRole,
} from '@dapurjaga/shared';
import { z } from 'zod';

const RupiahDigitsSchema = z.string().regex(/^\d+$/);
const ShareDecimalSchema = z.number().min(0).max(1);
const NonEmptyItemListSchema = z.array(z.string().trim().min(1)).min(1);

export const ActiveRuleParamsSchema = z.strictObject({
  minSuppliers: z.number().int().min(1),
  maxSupplierShare: ShareDecimalSchema,
  localSupplierTarget: ShareDecimalSchema,
  invoiceTolerance: ShareDecimalSchema,
  maxPortionsPerDay: z.number().int().min(1),
  ingredientBudgetPerPortion: z.strictObject({
    kelompokA: RupiahDigitsSchema,
    kelompokB: RupiahDigitsSchema,
  }),
  maxOperationalPerPortion: RupiahDigitsSchema,
  forbiddenItems: NonEmptyItemListSchema,
  mandatoryPortalItems: NonEmptyItemListSchema,
});

export const ActiveRuleConfigSchema = z.strictObject({
  version: z.number().int().min(1),
  effectiveFrom: z.iso.datetime(),
  note: z.string().nullable(),
  params: ActiveRuleParamsSchema,
});

export type ActiveRuleParams = z.infer<typeof ActiveRuleParamsSchema>;
export type ActiveRuleConfig = z.infer<typeof ActiveRuleConfigSchema>;

/**
 * Typed API client.
 *
 * Every response is validated with the shared Zod schema before it is used
 * (FRONTEND.md §3.2), so a contract change surfaces here rather than as a blank
 * panel somewhere in the UI.
 */

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:8080';

export class ApiError extends Error {
  public readonly code: string;
  public readonly status: number;

  public constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

async function readError(response: Response): Promise<ApiError> {
  const body: unknown = await response.json().catch(() => null);
  const parsed = ErrorEnvelopeSchema.safeParse(body);
  if (parsed.success) {
    return new ApiError(parsed.data.error.code, parsed.data.error.message, response.status);
  }
  return new ApiError(
    'UNEXPECTED_ERROR',
    'Server mengembalikan respons yang tidak dikenali',
    response.status,
  );
}

interface RequestOptions<T> {
  readonly path: string;
  readonly schema: z.ZodType<T>;
  readonly method?: 'GET' | 'POST';
  readonly token?: string | null;
  readonly body?: unknown;
  readonly signal?: AbortSignal;
}

async function requestJson<T>({
  path,
  schema,
  method = 'GET',
  token,
  body,
  signal,
}: RequestOptions<T>): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    cache: 'no-store',
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    ...(signal ? { signal } : {}),
  });

  if (!response.ok) {
    throw await readError(response);
  }

  const raw: unknown = await response.json();
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new ApiError(
      'INVALID_RESPONSE',
      `Respons ${path} tidak sesuai kontrak yang disepakati`,
      response.status,
    );
  }
  return parsed.data;
}

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return requestJson({
    path: '/api/v1/health',
    schema: HealthResponseSchema,
    ...(signal ? { signal } : {}),
  });
}

export async function demoLogin(role: UserRole): Promise<DemoLoginResponse> {
  const payload = DemoLoginRequestSchema.parse({ role });
  return requestJson({
    path: '/api/v1/auth/demo-login',
    method: 'POST',
    body: payload,
    schema: DemoLoginResponseSchema,
  });
}

export async function fetchMe(token: string, signal?: AbortSignal): Promise<MeResponse> {
  return requestJson({
    path: '/api/v1/me',
    token,
    schema: MeResponseSchema,
    ...(signal ? { signal } : {}),
  });
}

export async function fetchActiveRules(
  token: string,
  signal?: AbortSignal,
): Promise<ActiveRuleConfig> {
  return requestJson({
    path: '/api/v1/rules/active',
    token,
    schema: ActiveRuleConfigSchema,
    ...(signal ? { signal } : {}),
  });
}

export async function fetchActiveDashboard(
  token: string,
  signal?: AbortSignal,
): Promise<PeriodDashboard> {
  return requestJson({
    path: '/api/v1/periods/active/dashboard',
    token,
    schema: PeriodDashboardSchema,
    ...(signal ? { signal } : {}),
  });
}

export async function fetchPeriodDashboard(
  token: string,
  periodId: string,
  signal?: AbortSignal,
): Promise<PeriodDashboard> {
  return requestJson({
    path: `/api/v1/periods/${encodeURIComponent(periodId)}/dashboard`,
    token,
    schema: PeriodDashboardSchema,
    ...(signal ? { signal } : {}),
  });
}

export async function startAgentRun(
  token: string,
  input: StartAgentRunRequest,
): Promise<StartAgentRunResponse> {
  const payload = StartAgentRunRequestSchema.parse(input);
  return requestJson({
    path: '/api/v1/agent-runs',
    method: 'POST',
    token,
    body: payload,
    schema: StartAgentRunResponseSchema,
  });
}

export async function fetchAgentRun(
  token: string,
  runId: string,
  signal?: AbortSignal,
): Promise<AgentRunDetail> {
  return requestJson({
    path: `/api/v1/agent-runs/${encodeURIComponent(runId)}`,
    token,
    schema: AgentRunDetailSchema,
    ...(signal ? { signal } : {}),
  });
}

export async function fetchAgentRunSteps(
  token: string,
  runId: string,
  signal?: AbortSignal,
): Promise<AgentStepList> {
  return requestJson({
    path: `/api/v1/agent-runs/${encodeURIComponent(runId)}/steps`,
    token,
    schema: AgentStepListSchema,
    ...(signal ? { signal } : {}),
  });
}

export async function fetchAgentRunAudit(
  token: string,
  runId: string,
  signal?: AbortSignal,
): Promise<AuditEventList> {
  return requestJson({
    path: `/api/v1/agent-runs/${encodeURIComponent(runId)}/audit`,
    token,
    schema: AuditEventListSchema,
    ...(signal ? { signal } : {}),
  });
}

export async function fetchAuditVerification(
  token: string,
  signal?: AbortSignal,
): Promise<AuditVerification> {
  return requestJson({
    path: '/api/v1/audit/verify',
    token,
    schema: AuditVerificationSchema,
    ...(signal ? { signal } : {}),
  });
}

export async function fetchApprovals(
  token: string,
  status: ApprovalStatus = 'PENDING',
  signal?: AbortSignal,
): Promise<ApprovalList> {
  return requestJson({
    path: `/api/v1/approvals?status=${encodeURIComponent(status)}`,
    token,
    schema: ApprovalListSchema,
    ...(signal ? { signal } : {}),
  });
}

export async function fetchApprovalDetail(
  token: string,
  approvalId: string,
  signal?: AbortSignal,
): Promise<ApprovalDetail> {
  return requestJson({
    path: `/api/v1/approvals/${encodeURIComponent(approvalId)}`,
    token,
    schema: ApprovalDetailSchema,
    ...(signal ? { signal } : {}),
  });
}

export async function decideApproval(
  token: string,
  approvalId: string,
  input: ApprovalDecisionRequest,
): Promise<ApprovalDecisionResponse> {
  const payload = ApprovalDecisionRequestSchema.parse(input);
  return requestJson({
    path: `/api/v1/approvals/${encodeURIComponent(approvalId)}/decision`,
    method: 'POST',
    token,
    body: payload,
    schema: ApprovalDecisionResponseSchema,
  });
}

/**
 * Raw decision call for the jury integrity test (T-45): sends an intentionally
 * altered `payloadHash` or missing token so the backend's 403/409/422 refusal
 * can be demonstrated live without client-side pre-blocking.
 */
export async function probeApprovalDecisionRaw(options: {
  readonly approvalId: string;
  readonly token?: string | null;
  readonly decision: 'APPROVE' | 'REJECT';
  readonly payloadHash: string;
  readonly reason?: string;
}): Promise<{ readonly status: number; readonly code: string; readonly message: string }> {
  const headers: Record<string, string> = {
    accept: 'application/json',
    'content-type': 'application/json',
  };
  if (options.token) {
    headers.authorization = `Bearer ${options.token}`;
  }

  const response = await fetch(
    `${API_BASE_URL}/api/v1/approvals/${encodeURIComponent(options.approvalId)}/decision`,
    {
      method: 'POST',
      cache: 'no-store',
      headers,
      body: JSON.stringify({
        decision: options.decision,
        payloadHash: options.payloadHash,
        ...(options.reason ? { reason: options.reason } : {}),
      }),
    },
  );

  const raw: unknown = await response.json().catch(() => null);
  const parsed = ErrorEnvelopeSchema.safeParse(raw);
  if (parsed.success) {
    return {
      status: response.status,
      code: parsed.data.error.code,
      message: parsed.data.error.message,
    };
  }
  return {
    status: response.status,
    code: response.ok ? 'OK' : 'HTTP_ERROR',
    message: response.ok ? 'Diterima' : `HTTP ${String(response.status)}`,
  };
}

export { API_BASE_URL };
