import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, readFile, rename, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

import {unzipSync} from 'fflate';

import {commandRunner, type RunCommand, type WorkRepository} from './work-repository.ts';

/**
 * GitHub Pages provides an information page for each edition. A retired edition is stored as a ZIP of the
 * Pages snapshot it was serving, taken from the `legacy/pages-*` branch that already holds those
 * exact bytes, and site/previous-pages.json records the archive's name, size, SHA-256 and URL.
 *
 * Retaining every past edition on Pages instead adds a copy of the edition per release. One work
 * reached a 1.98 GB artifact that GitHub's own file sync no longer finished inside the deploy
 * action's ten minutes, so publishing a fixed work failed on the size of the works it replaced.
 *
 * - `kamishibai-work-tools previous-pages status` lists the recorded editions and which have no archive yet.
 * - `kamishibai-work-tools previous-pages publish` archives every edition that has none, uploads them as one new
 *   release and records them. A published archive is never replaced: a newly retired edition
 *   always goes to a new release, so a recorded URL keeps its bytes.
 */

export const manifestFilename = 'site/previous-pages.json';
export const editionPattern =
  /^(?:editions\/(?:samples-[a-f0-9]{7}|app-4\.0\.\d+-[a-f0-9]{7,8})|media\/card-scenes-[a-f0-9]{16})$/u;
const releaseTagPattern = /^pages-[0-9]{8}-[a-f0-9]{8}$/u;

export interface PreviousEditionArchive {
  name: string;
  size: number;
  sha256: string;
  url: string;
}

export interface PreviousEdition {
  repository: string;
  ref: string;
  commit: string;
  edition: string;
  /** The published ZIP of this edition's Pages snapshot. Absent until it is published. */
  archive?: PreviousEditionArchive;
  retainUrl?: boolean;
}

function sha256(contents: Uint8Array): string {
  return createHash('sha256').update(contents).digest('hex');
}

function releaseAssetUrl(repository: string, tag: string, name: string): string {
  return `https://github.com/${repository}/releases/download/${tag}/${name}`;
}

/** One archive per edition, named after the snapshot branch so the two never drift apart. */
export function archiveName(edition: string): string {
  assert.match(edition, editionPattern);
  return `pages-${path.posix.basename(edition)}.zip`;
}

export async function readPreviousEditions(
  {root, repository}: Pick<WorkRepository, 'root' | 'repository'>,
): Promise<PreviousEdition[]> {
  const editions = JSON.parse(await readFile(path.join(root, manifestFilename), 'utf8')) as PreviousEdition[];
  assert(Array.isArray(editions), `${manifestFilename}: must be an array.`);
  const seen = new Set<string>();
  for (const edition of editions) {
    assert.match(edition.edition, editionPattern, `${JSON.stringify(edition.edition)}: not a published edition path.`);
    assert(!seen.has(edition.edition), `${edition.edition} is listed twice.`);
    seen.add(edition.edition);
    assert.equal(
      edition.ref,
      `legacy/pages-${path.posix.basename(edition.edition)}`,
      `${edition.edition}: ref must name its own snapshot branch.`,
    );
    assert.match(edition.commit, /^[a-f0-9]{40}$/u, `${edition.edition}: commit must be a full object name.`);
    assert.equal(edition.repository, `https://github.com/${repository}.git`, `${edition.edition}: repository`);
    assert(edition.retainUrl === undefined || typeof edition.retainUrl === 'boolean');
    const {archive} = edition;
    if (archive === undefined) continue;
    assert.equal(archive.name, archiveName(edition.edition), `${edition.edition}: archive.name`);
    assert(Number.isSafeInteger(archive.size) && archive.size > 0, `${edition.edition}: archive.size must be positive.`);
    assert.match(archive.sha256, /^[a-f0-9]{64}$/u, `${edition.edition}: archive.sha256`);
    assert.match(
      archive.url,
      new RegExp(`^https://github\\.com/${RegExp.escape(repository)}/releases/download/pages-[0-9]{8}-[a-f0-9]{8}/${RegExp.escape(archive.name)}$`, 'u'),
      `${edition.edition}: archive.url must point at a pages-* release of this repository.`,
    );
  }
  return editions;
}

async function writeAtomically(filename: string, contents: Uint8Array): Promise<void> {
  await mkdir(path.dirname(filename), {recursive: true});
  const temporary = `${filename}.tmp-${process.pid}`;
  await writeFile(temporary, contents);
  await rename(temporary, filename);
}

export async function writePreviousEditions(
  editions: readonly PreviousEdition[],
  root: string,
): Promise<void> {
  await writeAtomically(
    path.join(root, manifestFilename),
    Buffer.from(`${JSON.stringify(editions, null, 2)}\n`),
  );
}

/** Every recorded edition that is not published yet, oldest first. */
export async function pendingPreviousEditions(
  work: Pick<WorkRepository, 'root' | 'repository'>,
): Promise<PreviousEdition[]> {
  return (await readPreviousEditions(work)).filter((edition) => edition.archive === undefined);
}

interface EditionSnapshot {
  edition: string;
  gallery?: string;
  files: Record<string, {size: number; sha256: string}>;
}

/**
 * Write one edition's ZIP and check it against the snapshot manifest its branch records.
 *
 * `git archive` reads the pinned commit from the local object store, so the bytes come from the
 * snapshot that was published, not from a rebuild of today's sources.
 */
export async function buildEditionArchive({
  edition,
  root,
  directory = path.join(root, 'dist/previous-pages'),
  run = commandRunner(root),
}: {
  edition: PreviousEdition;
  root: string;
  directory?: string;
  run?: RunCommand;
}): Promise<{filename: string; size: number; sha256: string}> {
  const head = (await run('git', ['-C', root, 'rev-parse', `refs/remotes/origin/${edition.ref}`])).trim();
  assert.equal(
    head,
    edition.commit,
    `origin/${edition.ref} is at ${head}, not the pinned ${edition.commit}; run git fetch origin ${edition.ref}.`,
  );
  const snapshot = JSON.parse(
    await run('git', ['-C', root, 'show', `${edition.commit}:snapshot.json`]),
  ) as EditionSnapshot;
  assert.equal(snapshot.edition, edition.edition, `${edition.ref}: snapshot.json names another edition.`);
  if (snapshot.gallery !== undefined) {
    assert.match(snapshot.gallery, /^media\/card-scenes-[a-f0-9]{16}$/u, `${edition.ref}: gallery`);
    assert(
      snapshot.files[`${snapshot.gallery}/manifest.json`],
      `${edition.ref}: the gallery has no verified manifest.`,
    );
  }
  const filename = path.join(directory, archiveName(edition.edition));
  await mkdir(directory, {recursive: true});
  await rm(filename, {force: true});
  await run('git', [
    '-C', root, 'archive', '--format=zip', '-o', filename, edition.commit, '--', edition.edition,
  ]);
  const bytes = await readFile(filename);
  const expected = new Set(Object.keys(snapshot.files));
  for (const [name, contents] of Object.entries(unzipSync(bytes))) {
    if (name.endsWith('/')) continue;
    assert(name.startsWith(`${edition.edition}/`), `Unexpected archive entry: ${name}`);
    const relative = name.slice(edition.edition.length + 1);
    assert(expected.delete(relative), `Unexpected previous edition file: ${relative}`);
    assert.equal(contents.length, snapshot.files[relative]!.size, relative);
    assert.equal(sha256(contents), snapshot.files[relative]!.sha256, relative);
  }
  assert.equal(expected.size, 0, `${edition.edition} has missing files: ${[...expected].join(', ')}`);
  return {filename, size: bytes.length, sha256: sha256(bytes)};
}

/** Name a release after its day and contents, so the same upload never gets two names. */
export function releaseTag(
  archives: readonly {name: string; sha256: string}[],
  date: Date,
): string {
  const day = date.toISOString().slice(0, 10).replaceAll('-', '');
  const digest = createHash('sha256')
    .update(archives.map((archive) => `${archive.name}\0${archive.sha256}\n`).join(''))
    .digest('hex');
  return `pages-${day}-${digest.slice(0, 8)}`;
}

/**
 * Archive every recorded edition that has no published ZIP, upload them as one new release and
 * record them. The release targets the commit given (default: origin/main), which only names
 * where the tag sits; the archives come from each edition's own pinned snapshot commit.
 */
export async function publishPreviousEditions({
  work,
  directory,
  run = commandRunner(work.root),
  date = new Date(),
  target,
}: {
  work: Pick<WorkRepository, 'root' | 'repository'>;
  directory?: string | undefined;
  run?: RunCommand;
  date?: Date;
  target?: string;
}): Promise<{tag: string; archives: PreviousEditionArchive[]} | null> {
  const {root, repository} = work;
  const editions = await readPreviousEditions(work);
  const pending = editions.filter((edition) => edition.archive === undefined);
  if (pending.length === 0) return null;
  const built = new Map<string, {filename: string; size: number; sha256: string}>();
  for (const edition of pending) {
    built.set(edition.edition, await buildEditionArchive({edition, root, run, ...(directory ? {directory} : {})}));
  }
  const tag = releaseTag(
    pending.map((edition) => ({name: archiveName(edition.edition), sha256: built.get(edition.edition)!.sha256})),
    date,
  );
  assert.match(tag, releaseTagPattern);
  const commit = target ?? (await run('git', ['-C', root, 'rev-parse', 'origin/main'])).trim();
  assert.match(commit, /^[a-f0-9]{40}$/u);
  const notes = [
    'Retired Pages editions of this work, recorded in site/previous-pages.json.',
    'GitHub Pages carries the latest edition only. Each ZIP is the Pages snapshot that edition was',
    'serving, archived from its `legacy/pages-*` branch; unpack one to open that version offline.',
    '',
    ...pending.map((edition) => {
      const archive = built.get(edition.edition)!;
      return `- \`${edition.edition}\` → \`${archiveName(edition.edition)}\` (${archive.size} bytes, sha256 ${archive.sha256})`;
    }),
  ].join('\n');
  await run('gh', [
    'release', 'create', tag,
    '--repo', repository,
    '--target', commit,
    '--title', tag,
    '--notes', notes,
    '--latest=false',
    ...pending.map((edition) => built.get(edition.edition)!.filename),
  ]);
  const published = JSON.parse(
    await run('gh', ['release', 'view', tag, '--repo', repository, '--json', 'assets']),
  ) as {assets: {name: string; size: number; digest?: string}[]};
  const archives = pending.map((edition): PreviousEditionArchive => {
    const name = archiveName(edition.edition);
    const local = built.get(edition.edition)!;
    const asset = published.assets.find((candidate) => candidate.name === name);
    assert(asset, `${tag} has no asset ${name}.`);
    assert.equal(asset.size, local.size, `${tag}/${name}: uploaded size differs.`);
    if (asset.digest) assert.equal(asset.digest, `sha256:${local.sha256}`, `${tag}/${name}: uploaded digest differs.`);
    return {name, size: local.size, sha256: local.sha256, url: releaseAssetUrl(repository, tag, name)};
  });
  const recorded = new Map(pending.map((edition, index) => [edition.edition, archives[index]!]));
  await writePreviousEditions(
    editions.map((edition) => {
      const archive = recorded.get(edition.edition);
      return archive ? {...edition, archive} : edition;
    }),
    root,
  );
  return {tag, archives};
}
