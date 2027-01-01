/**
 * Publish the ZIP of every retired edition as a GitHub Release, without anyone uploading a file.
 *
 * site/previous-pages.json already records each ZIP's name, size, SHA-256 and URL. For a record
 * whose Release has no such file yet, the ZIP is rebuilt from the edition's `legacy/pages-*`
 * snapshot and must match the record before anything is uploaded. A published file is never
 * replaced.
 *
 * - `kamishibai-work-tools previous-pages record`: build and record the ZIP of each edition that has
 *   no record yet (run locally,
 *   after pushing its snapshot branch).
 * - `… check`: rebuild and compare the ZIPs that are not published yet (pull requests).
 * - `… release`: also create their Releases (GitHub Actions, on main, before Pages is deployed).
 */
import assert from 'node:assert/strict';
import path from 'node:path';

import {
  archiveName, buildEditionArchive, pendingPreviousEditions, readPreviousEditions, releaseTag,
  writePreviousEditions, type PreviousEdition,
} from './previous-pages.ts';
import {commandRunner, type RunCommand, type WorkRepository} from './work-repository.ts';

type BuildArchive = (edition: PreviousEdition) => Promise<{filename: string; size: number; sha256: string}>;

/** The repository, tag and file name in a recorded Release URL. */
function releaseOf(url: string): {repository: string; tag: string; name: string} {
  const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/releases\/download\/([^/]+)\/([^/]+)$/u.exec(url);
  assert(match, `${url} is not a Release file.`);
  return {repository: match[1]!, tag: match[2]!, name: match[3]!};
}

interface Release {assets: {name: string; size: number; digest?: string | null}[]}

async function readRelease(repository: string, tag: string, run: RunCommand): Promise<Release | undefined> {
  try {
    return JSON.parse(await run('gh', ['api', `repos/${repository}/releases/tags/${tag}`])) as Release;
  } catch (error) {
    // Any other failure must stop the job: it does not mean that the Release is missing.
    if (/HTTP 404/u.test((error as {stderr?: string}).stderr ?? '')) return undefined;
    throw error;
  }
}

async function buildFromSnapshot(edition: PreviousEdition, root: string, run: RunCommand) {
  await run('git', ['fetch', '--quiet', '--depth', '1', 'origin',
    `+refs/heads/${edition.ref}:refs/remotes/origin/${edition.ref}`]);
  return buildEditionArchive({edition, root, run});
}

/** Create the missing Releases, or only compare their ZIPs with the records. Returns the file names. */
export async function releasePreviousEditions({
  editions, root, target, checkOnly = false, run = commandRunner(root),
  build = (edition) => buildFromSnapshot(edition, root, run),
}: {
  root: string;
  editions: readonly PreviousEdition[];
  /** The commit a new tag points at. It only names a place; the ZIP comes from the snapshot. */
  target: string;
  checkOnly?: boolean;
  run?: RunCommand;
  build?: BuildArchive;
}): Promise<string[]> {
  const missing: string[] = [];
  for (const edition of editions) {
    const {archive} = edition;
    if (!archive) continue;
    const {repository, tag, name} = releaseOf(archive.url);
    const release = await readRelease(repository, tag, run);
    const asset = release?.assets.find((candidate) => candidate.name === name);
    if (asset) {
      assert.equal(asset.size, archive.size, `${tag}/${name}: the published size differs from its record.`);
      if (asset.digest) {
        assert.equal(asset.digest, `sha256:${archive.sha256}`, `${tag}/${name}: the published file differs from its record.`);
      }
      continue;
    }
    const built = await build(edition);
    assert.deepEqual({size: built.size, sha256: built.sha256}, {size: archive.size, sha256: archive.sha256},
      `${name} rebuilt from ${edition.ref} differs from its record.`);
    missing.push(name);
    if (checkOnly) continue;
    if (release) {
      await run('gh', ['release', 'upload', tag, built.filename, '--repo', repository]);
    } else {
      await run('gh', ['release', 'create', tag, built.filename, '--repo', repository, '--target', target,
        '--title', tag, '--latest=false', '--notes',
        `公開を終えた版 ${path.basename(edition.edition)} の保存用 ZIP です。\n\nSHA-256: ${archive.sha256}`]);
    }
  }
  return missing;
}

/** Record the ZIP of each edition that has none, under the Release that Actions will create. */
export async function recordPreviousEditions(
  work: Pick<WorkRepository, 'root' | 'repository'>,
  date = new Date(),
): Promise<string[]> {
  const recorded: string[] = [];
  for (const edition of await pendingPreviousEditions(work)) {
    const {size, sha256} = await buildFromSnapshot(edition, work.root, commandRunner(work.root));
    const name = archiveName(edition.edition);
    const url = `https://github.com/${work.repository}/releases/download/${releaseTag([{name, sha256}], date)}/${name}`;
    await writePreviousEditions((await readPreviousEditions(work)).map((entry) =>
      entry.edition === edition.edition ? {...entry, archive: {name, size, sha256, url}} : entry), work.root);
    recorded.push(name);
  }
  return recorded;
}
