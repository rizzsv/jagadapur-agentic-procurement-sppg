import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  buildFunctionDeclaration,
  TOOL_SCHEMAS,
  type AgentPhase,
  type ToolFunctionDeclaration,
} from '@dapurjaga/shared';

import type { ToolContext } from './domain/context.js';
import {
  APPROVAL_GATE,
  runFromRegistry,
  type ApprovalGatePort,
  type ToolOutcome,
  type ToolRegistryEntry,
} from './tool-registry.js';

/** Anything that contributes tools: one service per group of handlers. */
export interface ToolRegistrySource {
  getRegistry(): readonly ToolRegistryEntry[];
}

/** The services the registry is composed from, in no particular order. */
export const TOOL_REGISTRY_SOURCES = Symbol('TOOL_REGISTRY_SOURCES');

/** Where a tool sits in the declared order; unknown names sort to the end. */
function declaredIndex(name: string): number {
  const index = TOOL_SCHEMAS.findIndex((schema) => schema.name === name);
  return index < 0 ? TOOL_SCHEMAS.length : index;
}

/**
 * The single registry the orchestrator and the executor look a tool up in
 * (BACKEND.md §5, step 1).
 *
 * Composed rather than written out: each service knows its own handlers, and a
 * hand-maintained master list would be one more place to forget a tool. The
 * services arrive as one list rather than one constructor parameter each, so
 * that adding a group of handlers is a change to the module and not to this
 * class.
 */
@Injectable()
export class ToolRegistryService {
  public constructor(
    @Inject(TOOL_REGISTRY_SOURCES) private readonly sources: readonly ToolRegistrySource[],
    // `@Optional()` so a unit test can build a registry of read tools without
    // standing up the approval module. Absent, `runFromRegistry` refuses every
    // `external` tool rather than running it: a missing gate means "no approval
    // can be verified", not "none is needed" (T-38, ARCHITECTURE.md §1.2).
    @Optional() @Inject(APPROVAL_GATE) private readonly gate: ApprovalGatePort | null = null,
  ) {}

  /**
   * Every tool declared so far, in the order of AI_AGENT.md §3.
   *
   * Sorted by where the tool sits in `TOOL_SCHEMAS` rather than by which
   * service contributed it: that order is what the model sees and it reads as a
   * workflow, so it belongs to the contract in `packages/shared` and not to the
   * accident of how the handlers are grouped across services here. Adding a
   * tool is then one edit in the shared list, not two that can disagree.
   */
  public getRegistry(): readonly ToolRegistryEntry[] {
    return this.sources
      .flatMap((source) => source.getRegistry())
      .sort((left, right) => declaredIndex(left.name) - declaredIndex(right.name));
  }

  /**
   * Declarations for one phase, or for every tool when no phase is given. A
   * tool outside the phase is not declared at all, rather than declared and
   * refused (AI_AGENT.md §3).
   */
  public getDeclarations(phase?: AgentPhase): ToolFunctionDeclaration[] {
    return this.getRegistry()
      .filter((entry) => phase === undefined || entry.phases.includes(phase))
      .map((entry) =>
        buildFunctionDeclaration({
          name: entry.name,
          description: entry.description,
          argsSchema: entry.argsSchema,
        }),
      );
  }

  /** Runs a tool by name. Model mistakes come back as results, not throws. */
  public async runTool(name: string, rawArgs: unknown, ctx: ToolContext): Promise<ToolOutcome> {
    return runFromRegistry(this.getRegistry(), name, { rawArgs, ctx, gate: this.gate });
  }
}
