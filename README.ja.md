# turbowarp-kamishibai-work-tools

[English](README.md)

TurboWarp 紙芝居の作品リポジトリが共通で使う、生成と公開のためのツールです。作品ごとに複製していたスクリプトを1か所にまとめます（[turbowarp-plus-packages#479](https://github.com/kubohiroya/turbowarp-plus-packages/issues/479)）。

作品固有の設定・台本・素材・紙芝居 App の版は、各作品リポジトリに残します。このパッケージは作品の置き場所を推測せず、必要なディレクトリを引数で受け取ります。

## 内容

| 入口 | 役割 |
| --- | --- |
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

## 置くもの、置かないもの

- **置く**: できあがった SB3 から先の処理。Web 版の生成、公開ページ、過去の版の保存、公開物の記録と照合。
- **置かない**: 紙芝居のブロックや台本の構造を知る必要がある処理。変換、配置、検査は [turbowarp-kamishibai-app](https://github.com/kubohiroya/turbowarp-kamishibai-app) が持つ。作品は、固定した版の App の処理を使う。

このパッケージは App の内部ファイルを読み込みません。

## 対応する Packager

data URL の形は `@turbowarp/packager` 3.13.0 に合わせています。Packager を上げると、テストが包み方の一致を確かめます。

## 開発

```bash
pnpm install --frozen-lockfile
pnpm run check
```
