/**
 * Fakes shared by the mock services' own tests.
 *
 * The mocks are built on a fixed seed, so the only thing a test has to supply
 * is the catalogue and the supplier list they derive from. No database, and no
 * dependency on the synthetic seed (T-23), which is someone else's work and
 * must not be a dependency of these.
 */

import type { MockClockPort } from './domain/ports.js';
import { MockRuntime } from './mock-runtime.js';
import { MockStateStore } from './mock-state.store.js';
import type { MockIngredientRow, MockRepository, MockSupplierRow } from './mock.repository.js';

export interface MockWorld {
  suppliers: MockSupplierRow[];
  ingredients: MockIngredientRow[];
}

export function supplier(code: string, overrides: Partial<MockSupplierRow> = {}): MockSupplierRow {
  return {
    id: `id-${code}`,
    code,
    name: `Pemasok ${code}`,
    isLocal: true,
    sppgId: 'sppg-melati',
    priceZone: 1,
    ...overrides,
  };
}

export function ingredient(
  code: string,
  overrides: Partial<MockIngredientRow> = {},
): MockIngredientRow {
  return {
    id: `ing-${code}`,
    code,
    name: `Bahan ${code}`,
    unit: 'KG',
    isPortalMandatory: false,
    isProhibited: false,
    ...overrides,
  };
}

export function fakeMockRepository(world: MockWorld): MockRepository {
  return {
    findActiveSuppliers: () => Promise.resolve(world.suppliers),
    findActiveSupplierById: (supplierId: string) =>
      Promise.resolve(world.suppliers.find((row) => row.id === supplierId) ?? null),
    findIngredientByCode: (code: string) =>
      Promise.resolve(world.ingredients.find((row) => row.code === code) ?? null),
    findIngredients: (codes?: readonly string[]) =>
      Promise.resolve(
        codes === undefined
          ? world.ingredients
          : world.ingredients.filter((row) => codes.includes(row.code)),
      ),
  } as unknown as MockRepository;
}

/** A clock pinned to one instant, so a timestamped answer can be asserted. */
export function fixedClock(at: string): MockClockPort {
  return { now: () => new Date(at) };
}

export function fakeRuntime(at: string): MockRuntime {
  return new MockRuntime(new MockStateStore(), fixedClock(at));
}
