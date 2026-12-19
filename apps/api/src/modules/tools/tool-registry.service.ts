import { Injectable } from '@nestjs/common';
import {
  buildFunctionDeclaration,
  type AgentPhase,
  type ToolFunctionDeclaration,
} from '@dapurjaga/shared';

import type { ToolContext } from './domain/context.js';
import { ReadToolsService } from './read-tools.service.js';
import { SourcingToolsService } from './sourcing-tools.service.js';
import { runFromRegistry, type ToolOutcome, type ToolRegistryEntry } from './tool-registry.js';

/**
 * The single registry the orchestrator and the executor look a tool up in
 * (BACKEND.md §5, step 1).
 *
 * Composed rather than written out: the read tools know their own handlers and
 * so do the sourcing tools, and a hand-maintained master list would be a third
 * place to forget a tool. The order is the order of AI_AGENT.md §3, because
 * that order is what the model sees and it reads as a workflow.
 */
@Injectable()
export class ToolRegistryService {
  public constructor(
    private readonly readTools: ReadToolsService,
    private readonly sourcingTools: SourcingToolsService,
  ) {}

  /** Every tool declared so far, in declaration order. */
  public getRegistry(): readonly ToolRegistryEntry[] {
    const read = this.readTools.getRegistry();
    const sourcing = this.sourcingTools.getRegistry();

    // request_quotes sits between list_suppliers and collect_quotes: ask, then
    // collect. Splicing rather than appending keeps the declared order the
    // same as the documented one.
    const collectIndex = read.findIndex((entry) => entry.name === 'collect_quotes');
    if (collectIndex < 0) {
      return [...read, ...sourcing];
    }
    return [...read.slice(0, collectIndex), ...sourcing, ...read.slice(collectIndex)];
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
    return runFromRegistry(this.getRegistry(), name, { rawArgs, ctx });
  }
}
