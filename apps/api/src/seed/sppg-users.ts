/**
 * The kitchen and its demo accounts (T-23, DATA.md §4).
 *
 * Every value is invented. The e-mail domain is `melati.example`: `.example`
 * is reserved by RFC 2606 and can never be registered, so these addresses
 * cannot reach a real inbox even by accident (SECURITY.md §3.1).
 *
 * `User` has no password column on purpose (ADR-006): the demo signs in by
 * role, so seeding the three accounts is all the login mechanism needs.
 */

import type { Prisma, UserRole } from '../generated/prisma/client.js';

/** Natural key of the one kitchen in the data set. */
export const SPPG_CODE = 'SPPG-MELATI-01';

/** Zone 1 (Jawa) is what every `ReferencePrice` row below is priced for. */
export const SPPG_PRICE_ZONE = 1;

/** R10's ceiling, and the portions every service day is planned at. */
export const SPPG_MAX_PORTIONS_DAILY = 3000;

interface UserSeed {
  readonly email: string;
  readonly name: string;
  readonly role: UserRole;
}

export const USERS: readonly UserSeed[] = [
  { email: 'rina@melati.example', name: 'Rina Kusumaningrum', role: 'PENGAWAS_KEUANGAN' },
  { email: 'dimas@melati.example', name: 'Dimas Prabowo', role: 'KEPALA_SPPG' },
  { email: 'mitra@melati.example', name: 'Operator Mitra Demo', role: 'MITRA' },
];

export interface SeededOrganisation {
  readonly sppgId: string;
  /** Keyed by e-mail, the natural key of `User`. */
  readonly userIdByEmail: ReadonlyMap<string, string>;
}

export async function seedOrganisation(
  prisma: Prisma.TransactionClient,
): Promise<SeededOrganisation> {
  const sppgData = {
    name: 'SPPG Melati',
    district: 'Kabupaten Bogor',
    province: 'Jawa Barat',
    priceZone: SPPG_PRICE_ZONE,
    maxPortionsDaily: SPPG_MAX_PORTIONS_DAILY,
  };
  const sppg = await prisma.sppg.upsert({
    where: { code: SPPG_CODE },
    create: { code: SPPG_CODE, ...sppgData },
    update: sppgData,
    select: { id: true },
  });

  const userIdByEmail = new Map<string, string>();
  for (const user of USERS) {
    const data = { sppgId: sppg.id, name: user.name, role: user.role, isActive: true };
    const row = await prisma.user.upsert({
      where: { email: user.email },
      create: { email: user.email, ...data },
      update: data,
      select: { id: true },
    });
    userIdByEmail.set(user.email, row.id);
  }

  return { sppgId: sppg.id, userIdByEmail };
}
