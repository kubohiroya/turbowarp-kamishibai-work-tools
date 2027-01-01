import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import path from 'node:path';

export interface AppCheckoutOptions {
  /** The App release the work pins: the `repository` and `commit` of `appRuntimeIdentity()`. */
  runtime: {repository: string; commit: string};
  /** Whether the block SB3 files keep switchable sections ("use this part"). On by default. */
  sourceSections?: boolean;
}

/** What a work's locks record about the checkout that authored its blocks. */
export interface BlockAuthoringIdentity {
  sourceSections: boolean;
  repository: string;
  commit: string;
}

export interface AppCheckout {
  root: string;
  /** The App's command line, run with Node.js. */
  cli: string;
  identity: BlockAuthoringIdentity;
  /** Options for the App's `author-block-dsl`. */
  authorOptions: string[];
}

/** Accept an App checkout only if it is exactly the pinned commit, with nothing changed in it. */
export function resolveAppCheckout(
  root: string,
  {runtime, sourceSections = true}: AppCheckoutOptions,
): AppCheckout {
  assert.match(runtime.commit, /^[0-9a-f]{40}$/u);
  assert.equal(typeof sourceSections, 'boolean', 'sourceSections must be boolean.');
  const directory = path.resolve(root);
  const git = (args: string[]) => {
    const result = spawnSync('git', args, {cwd: directory, encoding: 'utf8'});
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  assert.equal(
    git(['rev-parse', 'HEAD']),
    runtime.commit,
    `The App checkout ${directory} differs from the pinned commit.`,
  );
  assert.equal(git(['status', '--porcelain']), '', `The App checkout ${directory} must be clean.`);
  return {
    root: directory,
    cli: path.join(directory, 'bin/turbowarp-kamishibai.mjs'),
    identity: {sourceSections, repository: runtime.repository, commit: runtime.commit},
    authorOptions: ['--block-sections', String(sourceSections)],
  };
}

/** Where the work finds the App: an environment variable, or a checkout beside the work. */
export function appCheckoutDirectory(projectRoot: string): string {
  return path.resolve(
    process.env.TURBOWARP_KAMISHIBAI_BLOCK_AUTHORING_ROOT ??
      process.env.TURBOWARP_KAMISHIBAI_APP_ROOT ??
      path.join(projectRoot, '../turbowarp-kamishibai-app'),
  );
}
