#!/usr/bin/env node
import {appendFile} from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import {parseArgs} from 'node:util';

import {appReleaseCheckSummary, checkAppReleaseDrift, syncAppRelease, type AppRelease} from './app-release.ts';
import {packWorkPublication} from './pack-work-publication.ts';
import {publishPreviousEditions, readPreviousEditions} from './previous-pages.ts';
import {recordPreviousEditions, releasePreviousEditions} from './release-previous-pages.ts';
import {fetchSb3Assets, forgetSb3Asset, manifestFilename, publishSb3Assets, sb3Status} from './sb3-assets.ts';
import {
  readVendoredExtension,
  readVendoredExtensionsLock,
  updateVendoredExtensions,
} from './turbowarp-extensions.ts';
import {commandRunner, readWorkRepository} from './work-repository.ts';

const usage = `Usage (run from the root of a work repository):
  kamishibai-work-tools extensions [--update] [--directory <path>]
  kamishibai-work-tools app-release [--check]
  kamishibai-work-tools pack-publication <workId> <publicPath> <input directory> <output directory>
  kamishibai-work-tools previous-pages status|publish|record|check|release
  kamishibai-work-tools sb3-assets fetch [--force] | status | publish | forget <stories/...sb3>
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

async function previousPages(args: string[]): Promise<void> {
  const [command, ...rest] = args;
  if (rest.length > 0) throw new Error(usage.trim());
  const work = await readWorkRepository(process.cwd());
  if (command === 'status') {
    for (const {edition, archive} of await readPreviousEditions(work)) {
      process.stdout.write(`${edition}: ${archive ? archive.url : 'no archive published'}\n`);
    }
  } else if (command === 'publish') {
    const result = await publishPreviousEditions({work});
    process.stdout.write(result
      ? `Published ${result.archives.length} edition archive(s) as ${result.tag}; commit site/previous-pages.json.\n`
      : 'Nothing to publish: every previous edition has an archive.\n');
  } else if (command === 'record') {
    process.stdout.write(`Recorded: ${(await recordPreviousEditions(work)).join(', ') || 'none'}\n`);
  } else if (command === 'check' || command === 'release') {
    const checkOnly = command === 'check';
    const names = await releasePreviousEditions({
      editions: await readPreviousEditions(work),
      root: work.root,
      target: (await commandRunner(work.root)('git', ['rev-parse', 'HEAD'])).trim(),
      checkOnly,
    });
    process.stdout.write(`${checkOnly ? 'Not published yet, and matching their records' : 'Published'}: ${names.join(', ') || 'none'}\n`);
  } else throw new Error(usage.trim());
}

async function sb3Assets(args: string[]): Promise<void> {
  const {values, positionals} = parseArgs({
    args, allowPositionals: true, options: {force: {type: 'boolean', default: false}},
  });
  const [command, target, ...rest] = positionals;
  if (rest.length > 0 || (target !== undefined) !== (command === 'forget') || (values.force && command !== 'fetch')) {
    throw new Error(usage.trim());
  }
  const work = await readWorkRepository(process.cwd());
  const print = (line: string) => process.stdout.write(`${line}\n`);
  if (command === 'fetch') {
    const {downloaded, present, differing} = await fetchSb3Assets({work, force: values.force});
    print(`SB3: ${downloaded.length} downloaded, ${present.length} already present, ${differing.length} differ locally.`);
    for (const file of differing) print(`  differs (kept; --force replaces it): ${file}`);
  } else if (command === 'status') {
    const {changes, missing} = await sb3Status(work);
    for (const change of changes) print(`${change.status}: ${change.path}`);
    for (const file of missing) print(`missing: ${file}`);
    if (changes.length === 0 && missing.length === 0) print(`SB3 files match ${manifestFilename}.`);
  } else if (command === 'publish') {
    const result = await publishSb3Assets({work});
    print(result
      ? `Published ${result.files.length} SB3 file(s) as ${result.tag}; commit ${manifestFilename}.`
      : `Nothing to publish: SB3 files match ${manifestFilename}.`);
  } else if (command === 'forget' && target) {
    await forgetSb3Asset(target, work);
    print(`Removed ${target} from ${manifestFilename}.`);
  } else throw new Error(usage.trim());
}

try {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'extensions') await extensions(args);
  else if (command === 'app-release') await appRelease(args);
  else if (command === 'pack-publication') await packPublication(args);
  else if (command === 'previous-pages') await previousPages(args);
  else if (command === 'sb3-assets') await sb3Assets(args);
  else throw new Error(usage.trim());
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
