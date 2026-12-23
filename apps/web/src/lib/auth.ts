'use client';

import {
  DemoLoginResponseSchema,
  type AuthUser,
  type DemoLoginResponse,
  type UserRole,
} from '@dapurjaga/shared';

const STORAGE_KEY = 'dapurjaga.session.v1';

export interface DemoSession {
  readonly accessToken: string;
  readonly expiresAt: string;
  readonly user: AuthUser;
}

let memorySession: DemoSession | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function isSessionExpired(session: DemoSession, now = new Date()): boolean {
  const expiresAt = Date.parse(session.expiresAt);
  return Number.isNaN(expiresAt) || expiresAt <= now.getTime();
}

export function getSession(): DemoSession | null {
  if (memorySession !== null) {
    if (isSessionExpired(memorySession)) {
      clearSession();
      return null;
    }
    return memorySession;
  }

  if (typeof window === 'undefined') {
    return null;
  }

  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = DemoLoginResponseSchema.safeParse(JSON.parse(raw));
    if (!parsed.success || isSessionExpired(parsed.data)) {
      window.sessionStorage.removeItem(STORAGE_KEY);
      return null;
    }
    memorySession = parsed.data;
    return memorySession;
  } catch {
    return null;
  }
}

export function setSession(session: DemoLoginResponse): void {
  memorySession = session;
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    } catch {
      // sessionStorage may be blocked in restricted browser contexts; memory copy still holds.
    }
  }
  notify();
}

export function clearSession(): void {
  memorySession = null;
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage cleanup errors.
    }
  }
  notify();
}

export function subscribeSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const ROLE_LABELS: Readonly<Record<UserRole, string>> = {
  PENGAWAS_KEUANGAN: 'Pengawas Keuangan',
  KEPALA_SPPG: 'Kepala SPPG',
  MITRA: 'Perwakilan Mitra',
};

export const DEMO_PERSONAS: readonly {
  readonly role: UserRole;
  readonly name: string;
  readonly title: string;
  readonly summary: string;
  readonly landingPath: string;
}[] = [
  {
    role: 'PENGAWAS_KEUANGAN',
    name: 'Rina',
    title: 'Pengawas Keuangan SPPG',
    summary: 'Menjalankan agen belanja 10 hari, memantau kepatuhan R1–R10, dan menyiapkan draf PO.',
    landingPath: '/dashboard',
  },
  {
    role: 'KEPALA_SPPG',
    name: 'Dimas',
    title: 'Kepala SPPG',
    summary: 'Meninjau kartu persetujuan G1–G5 dari HP, menyetujui atau menolak dengan alasan.',
    landingPath: '/approvals',
  },
  {
    role: 'MITRA',
    name: 'Perwakilan Yayasan Mitra',
    title: 'Penyetuju Kedua (G4)',
    summary: 'Menyetujui pencairan pembayaran pemasok bersama Kepala SPPG dan memantau audit.',
    landingPath: '/approvals',
  },
];
