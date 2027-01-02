/**
 * `pnpm licenses:list`: writes docs/THIRD_PARTY_LICENSES.md (T-72).
 *
 * Direct dependencies only, and every licence is read from the package.json of
 * the package that is installed, never from memory. One that cannot be read is
 * reported as `TIDAK_TERBACA` instead of guessed.
 *
 * The date and commit in the output are those of the last lockfile change, not
 * of this run: the same dependencies always give the same file, so a diff means
 * that something really moved.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = join(ROOT, 'docs', 'THIRD_PARTY_LICENSES.md');
const UNREADABLE = 'TIDAK_TERBACA';

const WORKSPACES = [
  { dir: '.', title: 'Root monorepo' },
  { dir: 'apps/api', title: 'Backend (`apps/api`)' },
  { dir: 'apps/web', title: 'Frontend (`apps/web`)' },
  { dir: 'packages/shared', title: 'Paket bersama (`packages/shared`)' },
];

const GROUPS = [
  { field: 'dependencies', title: 'Runtime' },
  { field: 'devDependencies', title: 'Development' },
];

/** Licences that ask for no more than a notice in a project like this one. */
const USUAL_LICENSES = new Set([
  'MIT',
  'ISC',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'BlueOak-1.0.0',
  'MPL-2.0',
  'Python-2.0',
]);

/** What goes on the pitch deck slide, in the order it is explained. */
const DECK = [
  ['next', 'Framework web'],
  ['react', 'Pustaka antarmuka'],
  ['tailwindcss', 'Styling'],
  ['lucide-react', 'Ikon'],
  ['@nestjs/core', 'Framework backend'],
  ['rxjs', 'Aliran event SSE'],
  ['@prisma/client', 'ORM'],
  ['pg', 'Driver PostgreSQL'],
  ['@google/genai', 'SDK Gemini untuk agen'],
  ['zod', 'Validasi data dan argumen tool'],
  ['helmet', 'Header keamanan HTTP'],
  ['typescript', 'Bahasa dan pemeriksa tipe'],
];

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** Byte order, so that no machine's locale can reorder the file. */
function byText(a, b) {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

/** The installed package.json, or null when the package cannot be found. */
function readInstalled(workspaceDir, name) {
  const fallback = join(workspaceDir, 'node_modules', name, 'package.json');
  try {
    const require = createRequire(join(workspaceDir, 'package.json'));
    return readJson(require.resolve(`${name}/package.json`));
  } catch {
    // Expected: many packages do not export their package.json.
    return existsSync(fallback) ? readJson(fallback) : null;
  }
}

/** `license`, or the older `licenses`, as one piece of text. */
function readLicense(manifest) {
  const declared = manifest?.license ?? manifest?.licenses;
  const names = [declared]
    .flat()
    .map((entry) => (typeof entry === 'string' ? entry : entry?.type))
    .filter((entry) => typeof entry === 'string' && entry.trim() !== '');
  return names.length === 0 ? UNREADABLE : names.join(' OR ');
}

/** Where the package comes from, as a link a browser can open. */
function readSource(manifest) {
  const repository = manifest?.repository;
  const raw = (typeof repository === 'string' ? repository : repository?.url) ?? '';
  const url = raw
    .replace(/^git\+/u, '')
    .replace(/^git:\/\//u, 'https://')
    .replace(/^ssh:\/\/git@/u, 'https://')
    .replace(/^git@github\.com:/u, 'https://github.com/')
    .replace(/^(?:github:)?([\w.-]+\/[\w.-]+)$/u, 'https://github.com/$1')
    .replace(/\.git$/u, '');
  if (url.startsWith('http')) {
    return url;
  }
  return manifest?.homepage ?? '-';
}

function readGroup(workspaceDir, declared) {
  return Object.entries(declared ?? {})
    .filter(([, range]) => !range.startsWith('workspace:'))
    .map(([name]) => {
      const manifest = readInstalled(workspaceDir, name);
      return {
        name,
        version: manifest?.version ?? UNREADABLE,
        license: readLicense(manifest),
        source: readSource(manifest),
      };
    })
    .sort((a, b) => byText(a.name, b.name));
}

function readWorkspace({ dir, title }) {
  const workspaceDir = join(ROOT, dir);
  const manifest = readJson(join(workspaceDir, 'package.json'));
  return {
    title,
    groups: GROUPS.map((group) => ({
      title: group.title,
      packages: readGroup(workspaceDir, manifest[group.field]),
    })),
  };
}

/** One entry per name and version, and whether any workspace ships it. */
function mergePackages(workspaces) {
  const merged = new Map();
  for (const group of workspaces.flatMap((workspace) => workspace.groups)) {
    for (const item of group.packages) {
      const key = `${item.name}@${item.version}`;
      const isRuntime = group.title === 'Runtime' || merged.get(key)?.isRuntime === true;
      merged.set(key, { ...item, isRuntime });
    }
  }
  return [...merged.values()].sort((a, b) => byText(a.name, b.name));
}

function table(header, rows) {
  return [header, header.map(() => '---'), ...rows].map((row) => `| ${row.join(' | ')} |`);
}

function describeGroup(group) {
  const body =
    group.packages.length === 0
      ? ['Tidak ada.']
      : table(
          ['Paket', 'Versi', 'Lisensi', 'Sumber'],
          group.packages.map((item) => [
            `\`${item.name}\``,
            item.version,
            item.license,
            item.source,
          ]),
        );
  return [`### ${group.title}`, '', ...body, ''];
}

function describeCounts(packages) {
  const counts = new Map();
  for (const { license, isRuntime } of packages) {
    const count = counts.get(license) ?? { runtime: 0, development: 0 };
    count[isRuntime ? 'runtime' : 'development'] += 1;
    counts.set(license, count);
  }
  const rows = [...counts]
    .sort(([a], [b]) => byText(a, b))
    .map(([license, { runtime, development }]) => [
      license,
      runtime,
      development,
      runtime + development,
    ]);
  const runtime = packages.filter((item) => item.isRuntime).length;
  const total = ['**Total**', runtime, packages.length - runtime, packages.length];
  return table(['Lisensi', 'Runtime', 'Hanya development', 'Jumlah'], [...rows, total]);
}

/** What a less usual licence means here, as far as a script can tell. */
function explain({ license, isRuntime }) {
  if (license === UNREADABLE) {
    return 'Lisensinya tidak tertulis di package.json yang terpasang; baca langsung di sumbernya sebelum submit.';
  }
  return isRuntime
    ? 'Ikut dijalankan atau didistribusikan bersama aplikasi; baca syarat lisensinya sebelum submit.'
    : 'Hanya dependency development, jadi tidak ikut terdistribusi bersama aplikasi.';
}

function describeAttention(packages) {
  const unusual = packages.filter((item) => !USUAL_LICENSES.has(item.license));
  if (unusual.length === 0) {
    return [
      'Tidak ada. Semua dependency langsung memakai lisensi di daftar yang lazim, dan semuanya terbaca.',
    ];
  }
  return table(
    ['Paket', 'Versi', 'Lisensi', 'Artinya bagi proyek ini'],
    unusual.map((item) => [`\`${item.name}\``, item.version, item.license, explain(item)]),
  );
}

function describeDeck(packages) {
  const rows = DECK.map(([name, use]) => {
    const item = packages.find((candidate) => candidate.name === name);
    if (item === undefined) {
      throw new Error(`${name} ada di daftar pitch deck, tetapi bukan dependency langsung lagi.`);
    }
    return [use, `\`${name}\` ${item.version}`, item.license];
  });
  return table(['Kegunaan', 'Library', 'Lisensi'], rows);
}

/** Date and short hash of the last commit that touched the lockfile. */
function readLockfileCommit() {
  const output = execFileSync(
    'git',
    ['log', '-1', '--abbrev=7', '--format=%cs %h', '--', 'pnpm-lock.yaml'],
    { cwd: ROOT, encoding: 'utf8' },
  );
  const [date, commit] = output.trim().split(' ');
  return { date, commit };
}

function render() {
  const workspaces = WORKSPACES.map((workspace) => readWorkspace(workspace));
  const packages = mergePackages(workspaces);
  const { date, commit } = readLockfileCommit();

  return [
    '# Library pihak ketiga dan lisensinya',
    '',
    '> Dihasilkan oleh `scripts/list-licenses.mjs`. Jangan diubah dengan tangan.',
    `> Dependency terakhir berubah ${date}, commit \`${commit}\` (perubahan terakhir \`pnpm-lock.yaml\`).`,
    '',
    'Cara membuat ulang, dari root repo:',
    '',
    '```bash',
    'pnpm install --frozen-lockfile',
    'pnpm licenses:list',
    '```',
    '',
    'Isinya dependency **langsung** dari keempat `package.json` workspace, tanpa dependency transitif dan tanpa paket internal `workspace:*`. Versi dan lisensi dibaca dari `package.json` paket yang terpasang. Lisensi yang tidak terbaca ditulis `TIDAK_TERBACA`, tidak ditebak. Layanan, image Docker, dan kode yang disalin (shadcn/ui) ada di [README bagian 9](../README.md#9-lisensi-dan-atribusi-license--acknowledgments).',
    '',
    ...workspaces.flatMap((workspace) => [
      `## ${workspace.title}`,
      '',
      ...workspace.groups.flatMap((group) => describeGroup(group)),
    ]),
    '## Ringkasan per lisensi',
    '',
    'Satu paket dihitung sekali walau dipakai beberapa workspace. Paket yang menjadi dependency runtime di salah satu workspace dihitung sebagai runtime.',
    '',
    ...describeCounts(packages),
    '',
    '## Perlu perhatian',
    '',
    `Lisensi selain ${[...USUAL_LICENSES].join(', ')}, atau yang tidak terbaca.`,
    '',
    ...describeAttention(packages),
    '',
    '## Untuk pitch deck',
    '',
    ...describeDeck(packages),
    '',
  ].join('\n');
}

writeFileSync(OUTPUT, render());
process.stdout.write('docs/THIRD_PARTY_LICENSES.md selesai ditulis.\n');
