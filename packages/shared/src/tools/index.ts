/**
 * The read tools of T-27 and T-29 (AI_AGENT.md §3, tools 1-6, 8 and 10).
 *
 * Schemas and descriptions live here, in shared, so the API and any later
 * client derive the same contract. Phases and handlers live in
 * `apps/api/src/modules/tools`: this package says what a tool is, the API says
 * when it may run and what it does.
 */

export * from './allocate-suppliers.js';
export * from './check-compliance.js';
export * from './collect-quotes.js';
export * from './common.js';
export * from './compute-requirements.js';
export * from './create-po-drafts.js';
export * from './draft-period-report.js';
export * from './get-inventory.js';
export * from './get-menu-plan.js';
export * from './get-reference-price.js';
export * from './list-suppliers.js';
export * from './lock-period.js';
export * from './match-invoice.js';
export * from './propose-return.js';
export * from './request-approval.js';
export * from './request-quotes.js';
export * from './schedule-payment.js';
export * from './search-catalog.js';
export * from './send-purchase-orders.js';
export * from './tool-declaration.js';

import { allocateSuppliersTool } from './allocate-suppliers.js';
import { checkComplianceTool } from './check-compliance.js';
import { collectQuotesTool } from './collect-quotes.js';
import { computeRequirementsTool } from './compute-requirements.js';
import { createPoDraftsTool } from './create-po-drafts.js';
import { draftPeriodReportTool } from './draft-period-report.js';
import { getInventoryTool } from './get-inventory.js';
import { getMenuPlanTool } from './get-menu-plan.js';
import { getReferencePriceTool } from './get-reference-price.js';
import { listSuppliersTool } from './list-suppliers.js';
import { lockPeriodTool } from './lock-period.js';
import { matchInvoiceTool } from './match-invoice.js';
import { proposeReturnTool } from './propose-return.js';
import { requestApprovalTool } from './request-approval.js';
import { requestQuotesTool } from './request-quotes.js';
import { schedulePaymentTool } from './schedule-payment.js';
import { searchCatalogTool } from './search-catalog.js';
import { sendPurchaseOrdersTool } from './send-purchase-orders.js';
import type { ToolSchemaDefinition } from './tool-declaration.js';

/**
 * Every read tool, in the order of AI_AGENT.md §3. A list rather than a map:
 * the order is what the model sees, and it reads as a workflow.
 *
 * `check_compliance` (T-29) is a read tool: it evaluates rules over data it
 * reads and writes nothing, so it opens no gate.
 */
export const READ_TOOL_SCHEMAS: readonly ToolSchemaDefinition[] = [
  getMenuPlanTool,
  computeRequirementsTool,
  getInventoryTool,
  searchCatalogTool,
  getReferencePriceTool,
  listSuppliersTool,
  collectQuotesTool,
  checkComplianceTool,
];

/**
 * Every tool declared so far, in the order of AI_AGENT.md §3. Two of them are
 * not read tools and so are listed here rather than folded into
 * `READ_TOOL_SCHEMAS`: `request_quotes` (T-28) sends an RFQ, and
 * `allocate_suppliers` (T-31) writes the draft purchase orders it plans.
 */
export const TOOL_SCHEMAS: readonly ToolSchemaDefinition[] = [
  getMenuPlanTool,
  computeRequirementsTool,
  getInventoryTool,
  searchCatalogTool,
  getReferencePriceTool,
  listSuppliersTool,
  requestQuotesTool,
  collectQuotesTool,
  allocateSuppliersTool,
  checkComplianceTool,
  requestApprovalTool,
  createPoDraftsTool,
  sendPurchaseOrdersTool,
  proposeReturnTool,
  matchInvoiceTool,
  schedulePaymentTool,
  draftPeriodReportTool,
  lockPeriodTool,
];
