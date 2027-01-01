import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {onTestFinished, test} from 'vitest';

import {readWorkRepository} from '../src/work-repository.ts';

async function read(kamishibaiWork: unknown) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'work-repository-'));
  onTestFinished(() => rm(root, {recursive: true, force: true}));
  await writeFile(path.join(root, 'package.json'), JSON.stringify({kamishibaiWork}));
  const {root: _root, ...work} = await readWorkRepository(root);
  return work;
}

test('reads the repository of the work, and those it accepts SB3 URLs from', async () => {
  const repository = 'owner/work';
  assert.deepEqual(await read({repository}), {repository, acceptedSb3Repositories: []});
  const moved = {repository, acceptedSb3Repositories: ['owner/old']};
  assert.deepEqual(await read(moved), moved);
});

test('refuses a missing, malformed or misspelt setting', async () => {
  await assert.rejects(read(undefined), /kamishibaiWork\.repository/u);
  await assert.rejects(read({repository: 'https://github.com/owner/work'}), /owner\/name/u);
  await assert.rejects(read({repository: 'owner/work', acceptedSb3Repository: 'owner/samples'}), /unknown/u);
  await assert.rejects(read({repository: 'owner/work', acceptedSb3Repositories: 'owner/old'}), /array/u);
});
