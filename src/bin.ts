#!/usr/bin/env node
import path from 'node:path';
import {parseArgs} from 'node:util';

import {
  readVendoredExtension,
  readVendoredExtensionsLock,
  updateVendoredExtensions,
} from './turbowarp-extensions.ts';

const usage = 'Usage: kamishibai-work-tools extensions [--update] [--directory <path>]\n';

try {
  const {values, positionals} = parseArgs({
    allowPositionals: true,
    options: {
      update: {type: 'boolean', default: false},
      directory: {type: 'string', default: 'resources/turbowarp-extensions'},
    },
  });
  if (positionals.length !== 1 || positionals[0] !== 'extensions') throw new Error(usage.trim());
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
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
