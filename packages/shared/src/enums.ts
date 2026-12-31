/**
 * Shared enums as Zod schemas, so one definition serves runtime validation,
 * TypeScript types and (later) tool JSON schemas via `z.toJSONSchema`
 * (BACKEND.md §2.3). Values are UPPER_SNAKE to match the Prisma enums
 * (DATA.md §1).
 */

import { z } from 'zod';

export const UserRoleSchema = z.enum(['PENGAWAS_KEUANGAN', 'KEPALA_SPPG', 'MITRA']);
export type UserRole = z.infer<typeof UserRoleSchema>;

/** The five human gates of PRD.md §6. */
export const ApprovalGateSchema = z.enum(['G1', 'G2', 'G3', 'G4', 'G5']);
export type ApprovalGate = z.infer<typeof ApprovalGateSchema>;

export const ApprovalStatusSchema = z.enum([
  'PENDING',
  'APPROVED',
  'REJECTED',
  'EXPIRED',
  'CONSUMED',
]);
export type ApprovalStatus = z.infer<typeof ApprovalStatusSchema>;

export const AgentRunStatusSchema = z.enum([
  'PLANNING',
  'RUNNING',
  'WAITING_APPROVAL',
  'RESUMABLE',
  'COMPLETED',
  'FAILED',
  'STOPPED',
  'EXPIRED',
]);
export type AgentRunStatus = z.infer<typeof AgentRunStatusSchema>;

/** Phase decides which tools are declared to the model (AI_AGENT.md §3). */
export const AgentPhaseSchema = z.enum(['PLAN', 'SOURCE', 'EXECUTE', 'SETTLE', 'CLOSE']);
export type AgentPhase = z.infer<typeof AgentPhaseSchema>;

export const AgentModeSchema = z.enum(['live', 'replay', 'manual']);
export type AgentMode = z.infer<typeof AgentModeSchema>;

export const PurchaseOrderStatusSchema = z.enum([
  'DRAFT',
  'PENDING_APPROVAL',
  'APPROVED',
  'SENT',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'CLOSED_SHORT',
  'INVOICED',
  'MATCHED',
  'PAID',
  'CANCELLED',
]);
export type PurchaseOrderStatus = z.infer<typeof PurchaseOrderStatusSchema>;

export const PeriodStatusSchema = z.enum(['DRAFT', 'ACTIVE', 'LOCKED']);
export type PeriodStatus = z.infer<typeof PeriodStatusSchema>;

export const OutboxStatusSchema = z.enum(['PENDING', 'SENT', 'FAILED']);
export type OutboxStatus = z.infer<typeof OutboxStatusSchema>;

export const InvoiceStatusSchema = z.enum(['RECEIVED', 'MATCHED', 'DISPUTED', 'PAID']);
export type InvoiceStatus = z.infer<typeof InvoiceStatusSchema>;

export const PaymentStatusSchema = z.enum(['SCHEDULED', 'SENT', 'FAILED', 'CANCELLED']);
export type PaymentStatus = z.infer<typeof PaymentStatusSchema>;

export const QuoteStatusSchema = z.enum(['REQUESTED', 'RECEIVED', 'EXPIRED', 'REJECTED']);
export type QuoteStatus = z.infer<typeof QuoteStatusSchema>;

export const GoodsReceiptStatusSchema = z.enum(['COMPLETE', 'SHORT', 'DAMAGED', 'REJECTED']);
export type GoodsReceiptStatus = z.infer<typeof GoodsReceiptStatusSchema>;

/** What a supplier claim asks for (T-49): less to pay, or goods sent back. */
export const SupplierClaimKindSchema = z.enum(['CREDIT_NOTE', 'RETURN']);
export type SupplierClaimKind = z.infer<typeof SupplierClaimKindSchema>;

/** `SENT` means the supplier's portal accepted it, not that it was agreed. */
export const SupplierClaimStatusSchema = z.enum(['QUEUED', 'SENT', 'FAILED']);
export type SupplierClaimStatus = z.infer<typeof SupplierClaimStatusSchema>;

/** Why one delivered line is claimed: short, damaged or refused. */
export const SupplierClaimReasonSchema = z.enum(['KURANG', 'RUSAK', 'DITOLAK']);
export type SupplierClaimReason = z.infer<typeof SupplierClaimReasonSchema>;

/**
 * Units a commodity is counted in. Quantities carry their unit explicitly
 * (DATA.md §1): 70 of something is meaningless on its own.
 */
export const UnitSchema = z.enum(['KG', 'LITER', 'BUTIR', 'PCS']);
export type Unit = z.infer<typeof UnitSchema>;

/** Which reference ceiling a commodity is measured against (R1). */
export const ReferencePriceKindSchema = z.enum(['HET', 'HAP']);
export type ReferencePriceKind = z.infer<typeof ReferencePriceKindSchema>;
