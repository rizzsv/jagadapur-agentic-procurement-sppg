/**
 * The two reads authentication needs.
 *
 * Both are by role or by id and both are scoped to an active user: a demo login
 * must not hand out a token for an account somebody deactivated, and `GET /me`
 * must stop answering for one too, otherwise deactivating an account would do
 * nothing until its token expired twelve hours later.
 */

import { Injectable } from '@nestjs/common';
import type { UserRole } from '@dapurjaga/shared';

import { PrismaService } from '../../prisma/prisma.service.js';

export interface AuthUserRow {
  id: string;
  name: string;
  role: UserRole;
  sppgId: string;
  sppgName: string;
}

@Injectable()
export class AuthRepository {
  public constructor(private readonly prisma: PrismaService) {}

  /**
   * The seeded account for a role.
   *
   * Oldest first, so the account a login returns does not depend on row order
   * and a second account added later cannot silently take over the demo.
   */
  public async findActiveUserByRole(role: UserRole): Promise<AuthUserRow | null> {
    const user = await this.prisma.user.findFirst({
      where: { role, isActive: true },
      orderBy: { createdAt: 'asc' },
      select: { id: true, name: true, role: true, sppg: { select: { id: true, name: true } } },
    });
    return user === null ? null : toRow(user);
  }

  public async findActiveUserById(id: string): Promise<AuthUserRow | null> {
    const user = await this.prisma.user.findFirst({
      where: { id, isActive: true },
      select: { id: true, name: true, role: true, sppg: { select: { id: true, name: true } } },
    });
    return user === null ? null : toRow(user);
  }
}

function toRow(user: {
  id: string;
  name: string;
  role: UserRole;
  sppg: { id: string; name: string };
}): AuthUserRow {
  return {
    id: user.id,
    name: user.name,
    role: user.role,
    sppgId: user.sppg.id,
    sppgName: user.sppg.name,
  };
}
