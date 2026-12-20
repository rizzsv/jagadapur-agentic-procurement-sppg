/**
 * Who the request is, as every guard and controller downstream sees them.
 *
 * Only what the token carries. The name is not here: it is one database read
 * away for `GET /me`, the only route that shows it, and keeping it out means
 * nothing downstream can accidentally start trusting a display name.
 */

import type { UserRole } from '@dapurjaga/shared';

export interface AuthenticatedUser {
  readonly userId: string;
  readonly sppgId: string;
  readonly role: UserRole;
}
