/**
 * The read tools of T-27 (AI_AGENT.md §3, tools 1-6 and 8).
 *
 * Schemas and descriptions live here, in shared, so the API and any later
 * client derive the same contract. Phases and handlers live in
 * `apps/api/src/modules/tools`: this package says what a tool is, the API says
 * when it may run and what it does.
 */

export * from './collect-quotes.js';
export * from './common.js';
export * from './compute-requirements.js';
export * from './get-inventory.js';
export * from './get-menu-plan.js';
export * from './get-reference-price.js';
export * from './list-suppliers.js';
export * from './search-catalog.js';
export * from './tool-declaration.js';

import { collectQuotesTool } from './collect-quotes.js';
import { computeRequirementsTool } from './compute-requirements.js';
import { getInventoryTool } from './get-inventory.js';
import { getMenuPlanTool } from './get-menu-plan.js';
import { getReferencePriceTool } from './get-reference-price.js';
import { listSuppliersTool } from './list-suppliers.js';
import { searchCatalogTool } from './search-catalog.js';
import type { ToolSchemaDefinition } from './tool-declaration.js';

/**
 * Every read tool, in the order of AI_AGENT.md §3. A list rather than a map:
 * the order is what the model sees, and it reads as a workflow.
 */
export const READ_TOOL_SCHEMAS: readonly ToolSchemaDefinition[] = [
  getMenuPlanTool,
  computeRequirementsTool,
  getInventoryTool,
  searchCatalogTool,
  getReferencePriceTool,
  listSuppliersTool,
  collectQuotesTool,
];
