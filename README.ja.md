# turbowarp-kamishibai-work-tools

[English](README.md)

TurboWarp 紙芝居の作品リポジトリが共通で使う、生成と公開のためのツールです。作品ごとに複製していたスクリプトを1か所にまとめます（[turbowarp-plus-packages#479](https://github.com/kubohiroya/turbowarp-plus-packages/issues/479)）。

作品固有の設定・台本・素材・紙芝居 App の版は、各作品リポジトリに残します。このパッケージは作品の置き場所を推測せず、必要なディレクトリを引数で受け取ります。

## 内容

| 入口 | 役割 |
| --- | --- |
| `/app-dependency` | 作品の `app-release.json` を検証して読み、基準 SB3 の置き場所を決める |
| `/app-release` | 公開済みの App を選び、`app-release.json` と基準 SB3 を更新・照合する |
| `/app-checkout` | App の checkout が、作品の固定した commit と同じで、変更もないことを確かめる |
| `/story-config` | `sample.config.json` と記録ファイルの型。作品の設定に App の版を合わせて読む |
| `/build-packaged-web` | SB3 から1ファイルの Web 版を作り、2回の生成が一致することを確かめる |
| `/patch-packager-scratch-render` | Packager の HTML に、読み取り用 Canvas の修正を当てる |
| `/svg-render-cache` | 長い上映で増える SVG のキャッシュを抑える（[説明](svg-render-cache/README.md)） |
| `/artifact-freshness` | 生成物が記録と違うときに止めるか、開発時だけ報告にするかを決める |
| `/same-bytes` | 大きなファイルの一致を、サイズとハッシュで確かめる |
| `/story-artifact-records` | 作品の記録から、生成済み SB3 の一覧を読む |
| `/publication-format`、`/pack-work-publication` | 公開物を、全ファイルの記録つきの ZIP にまとめる |
| `/fetch-pinned-files` | ハッシュで固定した入力を取得する |
| `/stage-layout` | エディターの「きれいにする」で決めた Stage の配置を記録し、作り直した SB3 へ適用する |
| `/block-editor` | SB3 を TurboWarp Plus エディターで開き、埋め込まれた拡張だけを許可する |
| `/block-project-extensions` | SB3 に埋め込まれた拡張を、ハッシュを確かめて読む |
| `/editor-button` | 作品をエディターで開くボタンを作る |
| `/scratch-project`、`/dsl4-story` | SB3 の `project.json` と、台本・記録ファイルの型 |
| `/work-repository` | 作品の `package.json` の `kamishibaiWork` から、公開ファイルを置くリポジトリ名を読む |
| `/sb3-assets` | `sb3-assets.json` に記録した SB3 を取得・照合し、GitHub Release へ公開する |
| `/previous-pages`、`/release-previous-pages` | 公開を終えた版を ZIP にして記録し、GitHub Release へ公開する |
| `/retain-pages` | URL を残す過去の版を、保存用ブランチから照合して公開ページへ写す |
| `/edition-pages` | 版ごとの案内ページ、メタデータ、過去の版の一覧を作る |
| `/latest-pages` | 版が変わっても URL が変わらない `latest/` を作り、記録と照合する |
| `/thumbnail-gallery` | 場面画像を、撮影に使った入力と照合して公開する |
| `/turbowarp-extensions` | `extensions.turbowarp.org` の拡張を、作品に固定した複製から読み、Packager と同じ形の data URL にする |
| `/works-catalog` | 作品カタログ項目の型と検証 |

```ts
import {
  bakeVendoredExtensionUrls,
  readVendoredExtensionsLock,
} from '@kubohiroya/turbowarp-kamishibai-work-tools/turbowarp-extensions';

const directory = path.join(projectRoot, 'resources/turbowarp-extensions');
const lock = await readVendoredExtensionsLock(directory);
const urls = await bakeVendoredExtensionUrls(directory, extensionUrls, lock);
```

複製の確認と更新は、作品リポジトリの直下で行います。

```bash
kamishibai-work-tools extensions
kamishibai-work-tools extensions --update
```

既定の場所は `resources/turbowarp-extensions` です。`--directory` で変えられます。

App の公開版の確認と更新、公開物の ZIP 化も、作品リポジトリの直下で行います。

```bash
kamishibai-work-tools app-release --check
kamishibai-work-tools app-release
kamishibai-work-tools pack-publication my-work stories/my-work dist/stories/my-work .tmp/publication
```

`app-release` は `app-release.json` を書き換え、作品が使う App の版を変えます。

### Stage の配置を記録する

```ts
import {layOutStageScripts, stageLayoutPath} from '@kubohiroya/turbowarp-kamishibai-work-tools/stage-layout';

const arranged = await layOutStageScripts(sb3, {
  layoutPath: stageLayoutPath(storyDirectory, 'my-work-4.0.sb3'),
  writeLock,
  arrange: arrangeSb3,
  placeScripts: (blocks, sizeOf, positionOf) => placeSettingsHats(blocks, sizeOf, positionOf),
});
```

`writeLock` が `true` のときだけエディターを開いて測り、結果を `*.stage-layout.json` に書きます。それ以外は記録を適用するだけで、ブラウザーは要りません。どの台本を隣に並べるかは App の規則なので、`placeScripts` で渡します。省くと、エディターが決めた位置のままです。

`/stage-layout` と `/block-editor` は `playwright` と `@kubohiroya/turbowarp-sb3-save-format` を使います。どちらも作品が導入します。

### Web 版を作る

```ts
import {buildPackagedWeb} from '@kubohiroya/turbowarp-kamishibai-work-tools/build-packaged-web';

await buildPackagedWeb({
  inputSb3Path,
  outputSampleDirectory,
  vendoredExtensionsDirectory: path.join(projectRoot, 'resources/turbowarp-extensions'),
  rawWebConfig: config.web,
});
```

作品ごとの違いは、次の指定で表します。どれも既定では使いません。

| 指定 | 内容 |
| --- | --- |
| `enableSvgRenderCache` | SVG のキャッシュを抑える処理を Web 版へ組み込む |
| `runtimeSource` | SB3 に含まれない拡張の JavaScript を、Packager にだけ渡す |
| `rawWebConfig.packager.options.customCss` | Web 版へ CSS を加える |

### 公開ページと公開ファイル

公開ファイルを置くリポジトリは、作品の `package.json` に書きます。

```json
{
  "kamishibaiWork": {
    "repository": "owner/work",
    "acceptedSb3Repositories": ["owner/former-repository"]
  }
}
```

`acceptedSb3Repositories` は、移転前に公開した SB3 の URL も認めるときだけ使います。

```bash
kamishibai-work-tools sb3-assets fetch
kamishibai-work-tools sb3-assets status
kamishibai-work-tools previous-pages status
kamishibai-work-tools previous-pages check
```

`sb3-assets publish`、`previous-pages publish`、`previous-pages release` は、GitHub Release を作ります。`previous-pages record` は、ZIP の記録だけを `site/previous-pages.json` に書きます。

`publishEditionPages` は、作品サイトのヘッダーを `renderHeader` で、favicon などを `headHtml` で受け取ります。ヘッダーを渡さないと、作品集へのリンクだけを置きます。

## 置くもの、置かないもの

- **置く**: できあがった SB3 から先の処理。Web 版の生成、公開ページ、過去の版の保存、公開物の記録と照合。
- **置かない**: 紙芝居のブロックや台本の構造を知る必要がある処理。変換、配置、検査は [turbowarp-kamishibai-app](https://github.com/kubohiroya/turbowarp-kamishibai-app) が持つ。作品は、固定した版の App の処理を使う。

このパッケージは App の内部ファイルを読み込みません。

## 対応する Packager

`@turbowarp/packager` 3.13.0 だけに対応します。作品が `@turbowarp/packager` と `fflate` を導入し、このパッケージはそれを使います。data URL の形と描画の修正は、この版に合わせています。Packager を上げると、テストが包み方と修正箇所の一致を確かめます。

## 開発

```bash
pnpm install --frozen-lockfile
pnpm run check
```
