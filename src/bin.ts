#!/usr/bin/env node
import {appendFile} from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import {parseArgs} from 'node:util';

import {appReleaseCheckSummary, checkAppReleaseDrift, syncAppRelease, type AppRelease} from './app-release.ts';
import {packWorkPublication} from './pack-work-publication.ts';
import {
  readVendoredExtension,
  readVendoredExtensionsLock,
  updateVendoredExtensions,
} from './turbowarp-extensions.ts';

const usage = `Usage (run from the root of a work repository):
  kamishibai-work-tools extensions [--update] [--directory <path>]
  kamishibai-work-tools app-release [--check]
  kamishibai-work-tools pack-publication <workId> <publicPath> <input directory> <output directory>
`;

async function extensions(args: string[]): Promise<void> {
  const {values} = parseArgs({
    args,
    options: {
      update: {type: 'boolean', default: false},
      directory: {type: 'string', default: 'resources/turbowarp-extensions'},
    },
  });
  const directory = path.resolve(values.directory);
  if (values.update) {
    const lock = await updateVendoredExtensions(directory);
    process.stdout.write(
      `Updated ${lock.extensions.length} vendored TurboWarp extension(s) (${lock.fetchedAt}).\n`,
    );
  } else {
    const lock = await readVendoredExtensionsLock(directory);
    for (const {url} of lock.extensions) await readVendoredExtension(directory, lock, url);
    process.stdout.write(`Verified ${lock.extensions.length} vendored TurboWarp extension(s).\n`);
  }
}

/** Leave the result in the GitHub Actions job summary and outputs when run there. */
async function reportAppRelease(release: AppRelease, changed: boolean): Promise<void> {
  const {GITHUB_STEP_SUMMARY: summary, GITHUB_OUTPUT: output} = process.env;
  if (summary) {
    await appendFile(summary, appReleaseCheckSummary(release, {changed, checkedAt: new Date().toISOString()}));
  }
  if (output) await appendFile(output, `changed=${changed}\n`);
}

async function appRelease(args: string[]): Promise<void> {
  const {values} = parseArgs({args, options: {check: {type: 'boolean', default: false}}});
  const root = process.cwd();
  if (values.check) {
    const {committed, available, changed} = await checkAppReleaseDrift({root});
    process.stdout.write(
      changed
        ? `A newer app release is available: ${committed.tag} is pinned, ${available.tag} is published. Run kamishibai-work-tools app-release to follow it.\n`
        : `The pinned app release ${committed.tag} is the newest one the declared range allows.\n`,
    );
    await reportAppRelease(committed, changed);
  } else {
    const {lock, changed} = await syncAppRelease({root});
    await reportAppRelease(lock, changed);
  }
}

async function packPublication(args: string[]): Promise<void> {
  const [workId, publicPath, from, to] = args;
  if (!workId || !publicPath || !from || !to || args.length !== 4) throw new Error(usage.trim());
  const packed = await packWorkPublication({root: process.cwd(), workId, publicPath, from, to});
  process.stdout.write(`${JSON.stringify(packed)}\n`);
}

try {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'extensions') await extensions(args);
  else if (command === 'app-release') await appRelease(args);
  else if (command === 'pack-publication') await packPublication(args);
  else throw new Error(usage.trim());
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
