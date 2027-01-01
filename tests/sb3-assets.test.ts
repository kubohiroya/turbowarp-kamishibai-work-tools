import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {onTestFinished, test} from 'vitest';

import {fetchSb3Assets, forgetSb3Asset, publishSb3Assets, readSb3Manifest, recordSb3Assets, sb3Status} from '../src/sb3-assets.ts';
import type {WorkRepository} from '../src/work-repository.ts';

const file = 'stories/story/work.sb3';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const url = (repository: string) => `https://github.com/${repository}/releases/download/sb3-20261208-0123abcd/work.sb3`;

async function fixture(recordedIn = 'owner/work', accepted: string[] = []): Promise<WorkRepository> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sb3-assets-'));
  onTestFinished(() => rm(root, {recursive: true, force: true}));
  await mkdir(path.join(root, 'stories/story'), {recursive: true});
  await writeFile(path.join(root, 'sb3-assets.json'), JSON.stringify({
    formatVersion: 1, repository: 'owner/work',
    files: [{path: file, size: 3, sha256: sha('old'), url: url(recordedIn)}],
  }));
  return {root, repository: 'owner/work', acceptedSb3Repositories: accepted};
}

/** The pinned App release, whose base SB3 is always fetched with the recorded files. */
function appRelease() {
  const base = 'base';
  const filename = 'kamishibai-4.0.1.sb3';
  return {base, release: {
    formatVersion: 1, repository: 'kubohiroya/turbowarp-kamishibai-app', version: '4.0.1', tag: 'v4.0.1',
    commit: 'd'.repeat(40), publishedAt: '2026-12-08T00:00:00Z', sourceIdentity: `sha256:${'e'.repeat(64)}`,
    artifact: {filename, size: base.length, sha256: sha(base),
      url: `https://github.com/kubohiroya/turbowarp-kamishibai-app/releases/download/v4.0.1/${filename}`},
  }};
}

test('accepts SB3 URLs of the work, and of the repositories it names', async () => {
  assert.equal((await readSb3Manifest(await fixture())).files.length, 1);
  await assert.rejects(readSb3Manifest(await fixture('owner/samples')), /release of owner\/work\./u);
  assert.equal((await readSb3Manifest(await fixture('owner/samples', ['owner/samples']))).files.length, 1);
  await assert.rejects(readSb3Manifest({...await fixture(), repository: 'owner/other'}));
});

test('reports local differences, and records them under a new release', async () => {
  const work = await fixture();
  assert.deepEqual(await sb3Status(work), {changes: [], missing: [file]});
  await writeFile(path.join(work.root, file), 'old');
  assert.deepEqual(await sb3Status(work), {changes: [], missing: []});
  assert.equal(await recordSb3Assets({work}), null);
  await writeFile(path.join(work.root, file), 'new!');
  const planned = await recordSb3Assets({work, date: new Date('2026-12-09T00:00:00Z')});
  assert.match(planned!.tag, /^sb3-20261209-[a-f0-9]{8}$/u);
  assert.deepEqual((await readSb3Manifest(work)).files, planned!.files);
  assert.deepEqual(await sb3Status(work), {changes: [], missing: []});
  await forgetSb3Asset(file, work);
  assert.deepEqual((await readSb3Manifest(work)).files, []);
});

test('publishes to the repository of the work, and records only what GitHub holds', async () => {
  const work = await fixture();
  await writeFile(path.join(work.root, file), 'new!');
  const before = await readFile(path.join(work.root, 'sb3-assets.json'), 'utf8');
  const calls: string[][] = [];
  const publish = (digest: string) => publishSb3Assets({work, target: 'c'.repeat(40), run: async (_command, args) => {
    calls.push([...args]);
    return JSON.stringify({assets: [{name: 'work.sb3', size: 4, digest: `sha256:${digest}`}]});
  }});
  await assert.rejects(publish(sha('other')), /digest differs/u);
  assert.equal(await readFile(path.join(work.root, 'sb3-assets.json'), 'utf8'), before);
  await publish(sha('new!'));
  assert.equal(calls[0]![calls[0]!.indexOf('--repo') + 1], 'owner/work');
  assert.equal((await readSb3Manifest(work)).files[0]!.sha256, sha('new!'));
});

test('downloads verified bytes, and keeps a local file that differs', async () => {
  const work = await fixture();
  const local = path.join(work.root, file);
  const {release, base} = appRelease();
  await writeFile(path.join(work.root, 'app-release.json'), JSON.stringify(release));
  const serve = (body: string) => ({work, wait: async () => undefined,
    fetchImplementation: async (input: URL | string) => new Response(String(input) === release.artifact.url ? base : body)});
  await assert.rejects(fetchSb3Assets({...serve('bad'), paths: [file]}), /SHA-256 differs/u);
  assert.deepEqual((await fetchSb3Assets({...serve('old'), paths: [file]})).downloaded, [file]);
  await writeFile(local, 'mine');
  assert.deepEqual((await fetchSb3Assets({...serve('old'), paths: [file]})).differing, [file]);
  assert.equal(await readFile(local, 'utf8'), 'mine');
  const all = await fetchSb3Assets({...serve('old'), force: true});
  assert.deepEqual(all.downloaded, ['app-base/kamishibai-4.0.1.sb3', file]);
  assert.equal(await readFile(local, 'utf8'), 'old');
});
