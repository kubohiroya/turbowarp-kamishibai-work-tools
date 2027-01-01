import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'vitest';

import {appCheckoutDirectory, resolveAppCheckout} from '../src/app-checkout.ts';

test('accepts only the pinned commit in a clean checkout', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'app-checkout-'));
  try {
    const git = (...args: string[]) => execFileSync('git', [
      '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args,
    ], {cwd: root, encoding: 'utf8'}).trim();
    git('init', '--quiet');
    await writeFile(path.join(root, 'file'), 'a');
    git('add', '.');
    git('commit', '--quiet', '-m', 'first');
    const runtime = {repository: 'https://example.invalid/app', commit: git('rev-parse', 'HEAD')};

    const app = resolveAppCheckout(root, {runtime});
    assert.equal(app.cli, path.join(root, 'bin/turbowarp-kamishibai.mjs'));
    assert.deepEqual(app.authorOptions, ['--block-sections', 'true']);
    // The locks compare this record, so its key order is part of the files already published.
    assert.equal(JSON.stringify(app.identity), JSON.stringify({sourceSections: true, ...runtime}));
    assert.deepEqual(resolveAppCheckout(root, {runtime, sourceSections: false}).authorOptions,
      ['--block-sections', 'false']);

    assert.throws(() => resolveAppCheckout(root, {runtime: {...runtime, commit: 'f'.repeat(40)}}), /pinned commit/u);
    await writeFile(path.join(root, 'file'), 'b');
    assert.throws(() => resolveAppCheckout(root, {runtime}), /must be clean/u);
  } finally {
    await rm(root, {recursive: true, force: true});
  }
});

test('finds the App beside the work unless the environment names it', () => {
  const names = ['TURBOWARP_KAMISHIBAI_BLOCK_AUTHORING_ROOT', 'TURBOWARP_KAMISHIBAI_APP_ROOT'] as const;
  const saved = names.map((name) => process.env[name]);
  try {
    for (const name of names) delete process.env[name];
    assert.equal(appCheckoutDirectory('/works/story'), '/works/turbowarp-kamishibai-app');
    process.env[names[1]] = '/app';
    assert.equal(appCheckoutDirectory('/works/story'), '/app');
    process.env[names[0]] = '/authoring';
    assert.equal(appCheckoutDirectory('/works/story'), '/authoring');
  } finally {
    names.forEach((name, index) => {
      if (saved[index] === undefined) delete process.env[name];
      else process.env[name] = saved[index];
    });
  }
});
