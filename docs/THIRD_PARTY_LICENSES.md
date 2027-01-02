# Library pihak ketiga dan lisensinya

> Dihasilkan oleh `scripts/list-licenses.mjs`. Jangan diubah dengan tangan.
> Dependency terakhir berubah 2026-12-20, commit `12fabe1` (perubahan terakhir `pnpm-lock.yaml`).

Cara membuat ulang, dari root repo:

```bash
pnpm install --frozen-lockfile
pnpm licenses:list
```

Isinya dependency **langsung** dari keempat `package.json` workspace, tanpa dependency transitif dan tanpa paket internal `workspace:*`. Versi dan lisensi dibaca dari `package.json` paket yang terpasang. Lisensi yang tidak terbaca ditulis `TIDAK_TERBACA`, tidak ditebak. Layanan, image Docker, dan kode yang disalin (shadcn/ui) ada di [README bagian 9](../README.md#9-lisensi-dan-atribusi-license--acknowledgments).

## Root monorepo

### Runtime

Tidak ada.

### Development

| Paket | Versi | Lisensi | Sumber |
| --- | --- | --- | --- |
| `@eslint/js` | 10.0.1 | MIT | https://github.com/eslint/eslint |
| `@types/node` | 24.10.3 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `eslint` | 10.17.0 | MIT | https://github.com/eslint/eslint |
| `eslint-config-prettier` | 10.2.0 | MIT | https://github.com/prettier/eslint-config-prettier |
| `eslint-plugin-import-x` | 4.20.3 | MIT | https://github.com/un-ts/eslint-plugin-import-x |
| `globals` | 17.15.0 | MIT | https://github.com/sindresorhus/globals |
| `prettier` | 3.10.3 | MIT | https://github.com/prettier/prettier |
| `typescript` | 6.0.3 | Apache-2.0 | https://github.com/microsoft/TypeScript |
| `typescript-eslint` | 8.76.0 | MIT | https://github.com/typescript-eslint/typescript-eslint |

## Backend (`apps/api`)

### Runtime

| Paket | Versi | Lisensi | Sumber |
| --- | --- | --- | --- |
| `@google/genai` | 3.11.1 | Apache-2.0 | https://github.com/googleapis/js-genai |
| `@nestjs/common` | 12.7.2 | MIT | https://github.com/nestjs/nest |
| `@nestjs/core` | 12.7.2 | MIT | https://github.com/nestjs/nest |
| `@nestjs/platform-express` | 12.7.2 | MIT | https://github.com/nestjs/nest |
| `@prisma/adapter-pg` | 7.10.1 | Apache-2.0 | https://github.com/prisma/orm |
| `@prisma/client` | 7.10.1 | Apache-2.0 | https://github.com/prisma/orm |
| `@prisma/client-runtime-utils` | 7.10.1 | Apache-2.0 | https://github.com/prisma/orm |
| `helmet` | 9.0.0 | MIT | https://github.com/helmetjs/helmet |
| `nestjs-pino` | 5.3.2 | MIT | https://github.com/iamolegga/nestjs-pino |
| `pg` | 8.23.1 | MIT | https://github.com/brianc/node-postgres |
| `pino` | 10.4.0 | MIT | https://github.com/pinojs/pino |
| `pino-http` | 11.0.0 | MIT | https://github.com/pinojs/pino-http |
| `reflect-metadata` | 0.2.2 | Apache-2.0 | https://github.com/rbuckton/reflect-metadata |
| `rxjs` | 7.8.2 | Apache-2.0 | https://github.com/reactivex/rxjs |
| `zod` | 4.6.7 | MIT | https://github.com/colinhacks/zod |

### Development

| Paket | Versi | Lisensi | Sumber |
| --- | --- | --- | --- |
| `@jest/globals` | 30.5.2 | MIT | https://github.com/jestjs/jest |
| `@nestjs/cli` | 12.0.15 | MIT | https://github.com/nestjs/nest-cli |
| `@nestjs/schematics` | 12.0.17 | MIT | https://github.com/nestjs/schematics |
| `@nestjs/testing` | 12.7.2 | MIT | https://github.com/nestjs/nest |
| `@types/express` | 5.0.5 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/jest` | 30.0.0 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/node` | 24.10.3 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/pg` | 8.15.6 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `jest` | 30.5.2 | MIT | https://github.com/jestjs/jest |
| `pino-pretty` | 13.2.0 | MIT | https://github.com/pinojs/pino-pretty |
| `prisma` | 7.10.1 | Apache-2.0 | https://github.com/prisma/orm |
| `ts-jest` | 29.4.15 | MIT | https://github.com/kulshekhar/ts-jest |
| `tsx` | 4.23.16 | MIT | https://github.com/privatenumber/tsx |
| `typescript` | 6.0.3 | Apache-2.0 | https://github.com/microsoft/TypeScript |

## Frontend (`apps/web`)

### Runtime

| Paket | Versi | Lisensi | Sumber |
| --- | --- | --- | --- |
| `class-variance-authority` | 0.7.1 | Apache-2.0 | https://github.com/joe-bell/cva |
| `clsx` | 2.1.1 | MIT | https://github.com/lukeed/clsx |
| `lucide-react` | 1.93.0 | ISC | https://github.com/lucide-icons/lucide |
| `next` | 16.5.2 | MIT | https://github.com/vercel/next.js |
| `react` | 19.3.1 | MIT | https://github.com/react/react |
| `react-dom` | 19.3.1 | MIT | https://github.com/react/react |
| `tailwind-merge` | 3.7.3 | MIT | https://github.com/dcastil/tailwind-merge |
| `zod` | 4.6.7 | MIT | https://github.com/colinhacks/zod |

### Development

| Paket | Versi | Lisensi | Sumber |
| --- | --- | --- | --- |
| `@tailwindcss/postcss` | 4.3.5 | MIT | https://github.com/tailwindlabs/tailwindcss |
| `@types/node` | 24.10.3 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/react` | 19.3.4 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/react-dom` | 19.3.0 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `tailwindcss` | 4.3.5 | MIT | https://github.com/tailwindlabs/tailwindcss |
| `typescript` | 6.0.3 | Apache-2.0 | https://github.com/microsoft/TypeScript |
| `vitest` | 5.1.2 | MIT | https://github.com/vitest-dev/vitest |

## Paket bersama (`packages/shared`)

### Runtime

| Paket | Versi | Lisensi | Sumber |
| --- | --- | --- | --- |
| `zod` | 4.6.7 | MIT | https://github.com/colinhacks/zod |

### Development

| Paket | Versi | Lisensi | Sumber |
| --- | --- | --- | --- |
| `typescript` | 6.0.3 | Apache-2.0 | https://github.com/microsoft/TypeScript |
| `vitest` | 5.1.2 | MIT | https://github.com/vitest-dev/vitest |

## Ringkasan per lisensi

Satu paket dihitung sekali walau dipakai beberapa workspace. Paket yang menjadi dependency runtime di salah satu workspace dihitung sebagai runtime.

| Lisensi | Runtime | Hanya development | Jumlah |
| --- | --- | --- | --- |
| Apache-2.0 | 7 | 2 | 9 |
| ISC | 1 | 0 | 1 |
| MIT | 14 | 24 | 38 |
| **Total** | 22 | 26 | 48 |

## Perlu perhatian

Lisensi selain MIT, ISC, Apache-2.0, BSD-2-Clause, BSD-3-Clause, 0BSD, BlueOak-1.0.0, MPL-2.0, Python-2.0, atau yang tidak terbaca.

Tidak ada. Semua dependency langsung memakai lisensi di daftar yang lazim, dan semuanya terbaca.

## Untuk pitch deck

| Kegunaan | Library | Lisensi |
| --- | --- | --- |
| Framework web | `next` 16.5.2 | MIT |
| Pustaka antarmuka | `react` 19.3.1 | MIT |
| Styling | `tailwindcss` 4.3.5 | MIT |
| Ikon | `lucide-react` 1.93.0 | ISC |
| Framework backend | `@nestjs/core` 12.7.2 | MIT |
| Aliran event SSE | `rxjs` 7.8.2 | Apache-2.0 |
| ORM | `@prisma/client` 7.10.1 | Apache-2.0 |
| Driver PostgreSQL | `pg` 8.23.1 | MIT |
| SDK Gemini untuk agen | `@google/genai` 3.11.1 | Apache-2.0 |
| Validasi data dan argumen tool | `zod` 4.6.7 | MIT |
| Header keamanan HTTP | `helmet` 9.0.0 | MIT |
| Bahasa dan pemeriksa tipe | `typescript` 6.0.3 | Apache-2.0 |
