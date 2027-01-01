# turbowarp-kamishibai-work-tools

[日本語](README.ja.md)

Shared build and publication tools for the repositories of TurboWarp Kamishibai works. It replaces scripts that were copied into every work ([turbowarp-plus-packages#479](https://github.com/kubohiroya/turbowarp-plus-packages/issues/479)).

Each work keeps its own settings, scripts, assets, and pinned Kamishibai App version. This package does not guess where a work is: callers pass the directories it needs.

## Contents

| Entry point | Purpose |
| --- | --- |
| `/app-dependency` | Reads and validates the work's `app-release.json`, and names where the base SB3 is kept |
| `/app-release` | Selects a published App, and updates or compares `app-release.json` and the base SB3 |
| `/app-checkout` | Accepts an App checkout only if it is the commit the work pins, with no changes |
| `/story-config` | Types of `sample.config.json` and the lock files; reads a story's settings with the pinned App |
| `/build-packaged-web` | Builds the single-file Web player from an SB3, and checks that two runs agree |
| `/patch-packager-scratch-render` | Applies the readback canvas fix to the Packager's HTML |
| `/svg-render-cache` | Limits the SVG cache that grows during a long performance ([details, Japanese](svg-render-cache/README.md)) |
| `/artifact-freshness` | Decides whether an artifact that differs from its lock fails, or is only reported during development |
| `/same-bytes` | Compares large files by size and digest |
| `/story-artifact-records` | Lists the built SB3 files recorded in the work's locks |
| `/publication-format`, `/pack-work-publication` | Packs a built work into a ZIP with a record of every file |
| `/fetch-pinned-files` | Downloads inputs pinned by digest |
| `/stage-layout` | Records the Stage layout chosen by the editor's "Clean up Blocks", and applies it to rebuilt SB3 files |
| `/block-editor` | Opens an SB3 in the TurboWarp Plus editor, allowing only the extensions embedded in it |
| `/block-project-extensions` | Reads the extensions embedded in an SB3 after checking their digests |
| `/editor-button` | Renders the button that opens a work in the editor |
| `/scratch-project`, `/dsl4-story` | Types of an SB3's `project.json`, and of scripts and their lock files |
| `/work-repository` | Reads `kamishibaiWork` in the work's `package.json`: the repository that holds its released files |
| `/sb3-assets` | Downloads and verifies the SB3 files recorded in `sb3-assets.json`, and publishes them as GitHub Releases |
| `/previous-pages`, `/release-previous-pages` | Packs, records and publishes the ZIP of each retired edition |
| `/retain-pages` | Copies the editions whose URLs stay online from their verified snapshot branches |
| `/edition-pages` | Writes the page and metadata of each edition, and the list of previous ones |
| `/latest-pages` | Publishes `latest/`, whose URL does not change between editions, and checks it against its records |
| `/thumbnail-gallery` | Publishes the scene images after checking the inputs they were captured from |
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

Check or follow the published App, and pack a publication, from the same place:

```bash
kamishibai-work-tools app-release --check
kamishibai-work-tools app-release
kamishibai-work-tools pack-publication my-work stories/my-work dist/stories/my-work .tmp/publication
```

`app-release` rewrites `app-release.json`, which changes the App version the work uses.

### Recording the Stage layout

```ts
import {layOutStageScripts, stageLayoutPath} from '@kubohiroya/turbowarp-kamishibai-work-tools/stage-layout';

const arranged = await layOutStageScripts(sb3, {
  layoutPath: stageLayoutPath(storyDirectory, 'my-work-4.0.sb3'),
  writeLock,
  arrange: arrangeSb3,
  placeScripts: (blocks, sizeOf, positionOf) => placeSettingsHats(blocks, sizeOf, positionOf),
});
```

Only `writeLock: true` opens the editor, measures, and writes `*.stage-layout.json`. Otherwise the recorded layout is applied without a browser. Which scripts belong side by side is the App's rule, so pass it as `placeScripts`; without it, scripts stay where the editor put them.

`/stage-layout` and `/block-editor` use `playwright` and `@kubohiroya/turbowarp-sb3-save-format`, which the work installs.

### Building the Web player

```ts
import {buildPackagedWeb} from '@kubohiroya/turbowarp-kamishibai-work-tools/build-packaged-web';

await buildPackagedWeb({
  inputSb3Path,
  outputSampleDirectory,
  vendoredExtensionsDirectory: path.join(projectRoot, 'resources/turbowarp-extensions'),
  rawWebConfig: config.web,
});
```

Differences between works are options, all off by default:

| Option | Effect |
| --- | --- |
| `enableSvgRenderCache` | Adds the SVG cache limit to the Web player |
| `runtimeSource` | Gives the Packager extension JavaScript that the SB3 does not hold |
| `rawWebConfig.packager.options.customCss` | Adds CSS to the Web player |

### Pages and released files

The work's `package.json` names the repository that holds its released files:

```json
{
  "kamishibaiWork": {
    "repository": "owner/work",
    "acceptedSb3Repositories": ["owner/former-repository"]
  }
}
```

Use `acceptedSb3Repositories` only to accept the URLs of SB3 files published before a move.

```bash
kamishibai-work-tools sb3-assets fetch
kamishibai-work-tools sb3-assets status
kamishibai-work-tools previous-pages status
kamishibai-work-tools previous-pages check
```

`sb3-assets publish`, `previous-pages publish` and `previous-pages release` create GitHub Releases. `previous-pages record` only writes the ZIP's record to `site/previous-pages.json`.

`publishEditionPages` takes the site header as `renderHeader`, and a favicon or other head elements as `headHtml`. Without a header it only links to the works collection.

## Scope

- **In scope**: everything after an SB3 is built, such as Web packaging, publication pages, archives of past editions, and records of published files.
- **Out of scope**: anything that must know the structure of Kamishibai blocks or scripts. Converting, arranging, and checking them belongs to [turbowarp-kamishibai-app](https://github.com/kubohiroya/turbowarp-kamishibai-app), so a work uses the rules of the App version it pins.

This package does not import the App's internal files.

## Supported Packager

Only `@turbowarp/packager` 3.13.0 is supported. The work installs `@turbowarp/packager` and `fflate`, and this package uses those copies. The data URLs and the rendering fix match this version; tests check both against the installed Packager.

## Development

```bash
pnpm install --frozen-lockfile
pnpm run check
```
