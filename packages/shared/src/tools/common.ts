/**
 * Pieces every tool's arguments are built from (AI_AGENT.md §4).
 *
 * Arguments stay minimal and strictly typed: ids, codes, enums and dates. The
 * model never sends money, a price or a quantity — those come from tool results
 * and the rule engine, never from the model's own arithmetic (AI_AGENT.md §7).
 *
 * The run's context (`sppgId`, `periodId`, `asOf`, `ruleConfigVersion`) is never
 * an argument either: it comes from the run, so a model cannot read another
 * kitchen's data by asking nicely.
 */

import { z } from 'zod';

/** Most rows a read tool returns before it reports itself truncated. */
export const TOOL_ROW_LIMIT = 50;

/** Most service days one menu read covers: a period is ten days (DATA.md §4). */
export const MENU_DAY_LIMIT = 10;

/** A calendar date, `YYYY-MM-DD`, read as WIB and stored UTC (DATA.md §1). */
export const ServiceDateSchema = z.iso.date();

/** `Ingredient.code`, the handle the model uses for a commodity. */
export const IngredientCodeSchema = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .describe('Kode bahan, misalnya BERAS-PREMIUM.');
