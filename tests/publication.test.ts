import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir, mkdtemp, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {strFromU8, unzipSync} from 'fflate';
import {afterEach, beforeEach, test, vi} from 'vitest';

import {fetchPinnedFiles} from '../src/fetch-pinned-files.ts';
import {packWorkPublication} from '../src/pack-work-publication.ts';
import {assertRelativePath, fileDigest, publicationArchive, publicationManifest} from '../src/publication-format.ts';
import {assertSameBytes} from '../src/same-bytes.ts';
import {isStoryArtifactLockPath, readStoryArtifactRecords} from '../src/story-artifact-records.ts';

let root: string;
beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), 'work-tools-publication-')); });
afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(root, {recursive: true, force: true});
});

test('a publication path stays inside the publication', () => {
  assertRelativePath('stories/日本語/index.html');
  for (const value of ['', '/a', 'a/../b', './a', 'a//b', 'a\\b', 'C:a', 'a\nb']) {
    assert.throws(() => assertRelativePath(value), /Invalid publication path/u, JSON.stringify(value));
  }
});

test('different bytes are reported by size and digest', () => {
  assertSameBytes(Uint8Array.of(1), Uint8Array.of(1), 'same');
  assert.throws(() => assertSameBytes(Uint8Array.of(1), Uint8Array.of(2, 3), 'work.sb3 is stale'),
    /^AssertionError.*work\.sb3 is stale\n {2}actual: {3}1 bytes, sha256 [0-9a-f]{64}\n {2}expected: 2 bytes/u);
});

test('packing twice gives the same archive, with a manifest of every file', async () => {
  const git = (...args: string[]) => execFileSync('git', args, {cwd: root, encoding: 'utf8'}).trim();
  git('init', '-q');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'x');
  await mkdir(path.join(root, 'dist/sub'), {recursive: true});
  await writeFile(path.join(root, 'dist/index.html'), '<p>');
  await writeFile(path.join(root, 'dist/sub/a.txt'), 'a');
  const options = {root, workId: 'my-work', publicPath: 'stories/my-work', from: 'dist'};
  const first = await packWorkPublication({...options, to: 'out/1'});
  const second = await packWorkPublication({...options, to: 'out/2'});
  assert.deepEqual(second, first);
  assert.equal(first.sourceCommit, git('rev-parse', 'HEAD'));
  const bytes = await readFile(path.join(root, 'out/1', publicationArchive));
  assert.deepEqual(fileDigest(bytes), first.bundle);
  const files = unzipSync(bytes);
  const manifest = JSON.parse(strFromU8(files[publicationManifest]!));
  assert.deepEqual(Object.keys(manifest.files), ['index.html', 'sub/a.txt']);
  assert.deepEqual(manifest.files['sub/a.txt'], fileDigest(files['sub/a.txt']!));

  await symlink('index.html', path.join(root, 'dist/link.html'));
  await assert.rejects(packWorkPublication({...options, to: 'out/3'}), /must be regular files/u);
});

test('pinned files are verified before they are kept, and never replaced', async () => {
  const bytes = Buffer.from('input');
  const pin = {path: 'inputs/a.sb3', url: 'https://example.com/a.sb3', ...fileDigest(bytes)};
  const requests = vi.fn(async () => new Response(bytes));
  vi.stubGlobal('fetch', requests);
  await fetchPinnedFiles(root, [pin]);
  await fetchPinnedFiles(root, [pin]);
  assert.equal(requests.mock.calls.length, 1);
  assert(bytes.equals(await readFile(path.join(root, pin.path))));

  await writeFile(path.join(root, pin.path), 'edited');
  await assert.rejects(fetchPinnedFiles(root, [pin]), /differs from its pin/u);
  vi.stubGlobal('fetch', async () => new Response('other'));
  await assert.rejects(fetchPinnedFiles(root, [{...pin, path: 'inputs/b.sb3'}]), /Downloaded .* differs/u);
  await assert.rejects(readFile(path.join(root, 'inputs/b.sb3')), /ENOENT/u);
  await assert.rejects(fetchPinnedFiles(root, [{...pin, url: 'http://example.com/a.sb3'}]));
});

test('story locks are found in works and packages, and conflicting records are refused', async () => {
  assert(isStoryArtifactLockPath('stories/tutorial/dsl4-artifacts.lock.json'));
  assert(!isStoryArtifactLockPath('stories/tutorial/artifacts.lock.json'));
  const runtime = {repository: 'https://github.com/kubohiroya/turbowarp-kamishibai-app', version: '4.0.1', commit: 'a'.repeat(40)};
  const sb3 = {path: 'work.sb3', size: 1, sha256: 'b'.repeat(64)};
  const directory = path.join(root, 'packages/turbowarp-kamishibai-samples-x/stories/x');
  await mkdir(directory, {recursive: true});
  const lock = path.join(directory, 'dsl4-artifacts.lock.json');
  await writeFile(lock, JSON.stringify({runtime, outputs: {a: sb3}, web: {input: sb3}}));
  assert.deepEqual([...await readStoryArtifactRecords(root)],
    [['stories/x/work.sb3', {...sb3, path: 'stories/x/work.sb3', runtime}]]);
  await writeFile(lock, JSON.stringify({runtime, outputs: {a: sb3}, web: {input: {...sb3, size: 2}}}));
  await assert.rejects(readStoryArtifactRecords(root), /Conflicting artifact records/u);
});
