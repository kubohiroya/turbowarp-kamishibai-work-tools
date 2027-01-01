# Changelog

## 0.2.0

- 作品の `scripts/` から、App の版の読み取りと更新、作品設定、Web 版の生成、生成物の照合、公開物の ZIP 化を移した。作品ごとの違いは引数で指定する。
- 4作品に同梱していた `turbowarp-svg-render-cache` を `/svg-render-cache` として移した。HTML へ埋め込む関数のソースは変えていない。
- `app-release` と `pack-publication` コマンドを足した。
- `@turbowarp/packager` 3.13.0 と `fflate` は、作品が導入したものを使う。

## 0.1.0

- 6作品の `scripts/` で同一だった `works-catalog.ts` と `turbowarp-extensions.ts` を移した。
