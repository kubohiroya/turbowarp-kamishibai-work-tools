# turbowarp-kamishibai-work-tools

[日本語](README.ja.md)

Shared build and publication tools for the repositories of TurboWarp Kamishibai works. It replaces scripts that were copied into every work ([turbowarp-plus-packages#479](https://github.com/kubohiroya/turbowarp-plus-packages/issues/479)).

Each work keeps its own settings, scripts, assets, and pinned Kamishibai App version. This package does not guess where a work is: callers pass the directories it needs.

## Contents

| Entry point | Purpose |
| --- | --- |
| `/turbowarp-extensions` | Reads `extensions.turbowarp.org` extensions from copies pinned in the work, and turns them into the data URLs the Packager would produce |
| `/works-catalog` | Types and validation of works-catalog entries |

```ts
import {
  bakeVendoredExtensionUrls,
  readVendoredExtensionsLock,
} from '@kubohiroya/turbowarp-kamishibai-work-tools/turbowarp-extensions';

const directory = path.join(projectRoot, 'resources/turbowarp-extensions');
const lock = await readVendoredExtensionsLock(directory);
const urls = await bakeVendoredExtensionUrls(directory, extensionUrls, lock);
```

Verify or update the copies from the root of a work repository:

```bash
kamishibai-work-tools extensions
kamishibai-work-tools extensions --update
```

The default location is `resources/turbowarp-extensions`; change it with `--directory`.

## Scope

- **In scope**: everything after an SB3 is built, such as Web packaging, publication pages, archives of past editions, and records of published files.
- **Out of scope**: anything that must know the structure of Kamishibai blocks or scripts. Converting, arranging, and checking them belongs to [turbowarp-kamishibai-app](https://github.com/kubohiroya/turbowarp-kamishibai-app), so a work uses the rules of the App version it pins.

This package does not import the App's internal files.

## Supported Packager

The data URLs match `@turbowarp/packager` 3.13.0. A test checks that the installed Packager still wraps extensions the same way.

## Development

```bash
pnpm install --frozen-lockfile
pnpm run check
```
