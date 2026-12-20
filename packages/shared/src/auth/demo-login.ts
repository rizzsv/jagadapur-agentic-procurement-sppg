/**
 * The demo login contract (ADR-006, BACKEND.md §4).
 *
 * This is deliberately not production authentication and the documents say so
 * out loud: there is no password, and asking for a role hands you that role's
 * seeded account. It exists so a judge can open the panel and so Jonathan can
 * build T-41 against a real token instead of a stub. SECURITY.md records it as
 * a stated limitation rather than an oversight.
 *
 * The schemas live here because the web app is written by somebody else: a
 * contract that lives only in the API is a contract the front end has to guess
 * at. Both sides validate against these, so a renamed field fails a test rather
 * than a demo.
 */

import { z } from 'zod';

import { UserRoleSchema } from '../enums.js';

/**
 * Asking for a role is the whole request.
 *
 * `strictObject`, so a client that sends `{ role, sppgId }` is refused rather
 * than quietly ignored: the kitchen comes from the seeded account, never from
 * the caller, and a request that believes otherwise should hear about it.
 */
export const DemoLoginRequestSchema = z.strictObject({
  role: UserRoleSchema,
});
export type DemoLoginRequest = z.infer<typeof DemoLoginRequestSchema>;

/** The signed-in user, as every authenticated response reports them. */
export const AuthUserSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  role: UserRoleSchema,
  sppgId: z.string().min(1),
});
export type AuthUser = z.infer<typeof AuthUserSchema>;

export const DemoLoginResponseSchema = z.strictObject({
  accessToken: z.string().min(1),
  /**
   * When the token stops working, so the panel can show it and refresh before
   * a demo dies mid-sentence. Absolute rather than "expiresIn seconds": a
   * relative figure is only true at the instant it was computed, and the panel
   * that stores it may be read minutes later.
   */
  expiresAt: z.iso.datetime(),
  user: AuthUserSchema,
});
export type DemoLoginResponse = z.infer<typeof DemoLoginResponseSchema>;

/**
 * `GET /me`.
 *
 * The same user object plus the kitchen's name, which the panel puts in the
 * header and would otherwise have to fetch separately on first paint.
 */
export const MeResponseSchema = z.strictObject({
  user: AuthUserSchema,
  sppgName: z.string().min(1),
});
export type MeResponse = z.infer<typeof MeResponseSchema>;
