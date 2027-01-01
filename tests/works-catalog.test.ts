import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'vitest';

import {readWorksCatalog, validateWorksCatalog} from '../src/works-catalog.ts';

const categories = ['official', 'community', 'external'].map((id) => ({
  id,
  title: id,
  description: `${id} works`,
  emptyMessage: 'なし',
}));

const hostedWork = () => ({
  id: 'hosted-work',
  category: 'official',
  title: '作品',
  updatedAt: '2026-12-25',
  detailHref: 'stories/hosted-work/',
  summary: '紹介',
  creator: 'Creator',
  rightsHolder: 'Rights Holder',
  dslSeries: ['4.0'],
  distribution: 'hosted',
  license: {label: 'MPL-2.0', href: 'LICENSE'},
  capabilities: {camera: true},
  actions: [
    {
      label: 'Web版を開く',
      href: 'stories/hosted-work/web/',
      style: 'primary',
      group: 'DSL 4.0',
      launch: 'web',
      requires: 'urashimaDsl4Web',
      unavailableLabel: '準備中',
    },
    {label: '準備中', style: 'secondary', group: 'DSL 4.0', disabled: true},
  ],
  thumbnail: {
    src: 'stories/hosted-work/card-scenes.gif',
    alt: '',
    rightsHolder: 'Rights Holder',
    licenseHref: 'CARD_SCENES.md',
    slides: [1, 2, 3, 4].map((n) => ({
      src: `stories/hosted-work/card-scenes/0${n}.webp`,
      alt: `場面${n}`,
      caption: `場面${n}`,
    })),
  },
});

const externalWork = () => ({
  id: 'linked-work',
  category: 'external',
  title: '外部作品',
  updatedAt: '2026-08-13',
  summary: '権利者のサイトで公開されている作品です。',
  creator: 'Example Creator',
  rightsHolder: 'Example Rights Holder',
  dslSeries: ['4.0'],
  distribution: 'link-only',
  license: {label: '利用条件', href: 'https://example.com/terms'},
  actions: [{label: '作品を開く', href: 'https://example.com/work', style: 'primary', external: true}],
});

const catalogOf = (...works: unknown[]) => ({
  $schema: './works.schema.json',
  formatVersion: 1,
  categories: structuredClone(categories),
  works,
});

test('accepts hosted and external works and freezes the catalog', () => {
  const catalog = validateWorksCatalog(catalogOf(hostedWork(), externalWork()));
  assert.deepEqual(catalog.works.map(({id}) => id), ['hosted-work', 'linked-work']);
  assert(Object.isFrozen(catalog.works[0]!.thumbnail!.slides[0]));
});

test('reads a catalog file', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'work-tools-catalog-'));
  try {
    const file = path.join(directory, 'works.json');
    await writeFile(file, JSON.stringify(catalogOf(hostedWork())));
    assert.equal((await readWorksCatalog(file)).works.length, 1);
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test.each<[string, RegExp, object]>([
  ['an unknown key', /unknown is not allowed/u, {unknown: 1}],
  ['an impossible date', /./u, {updatedAt: '2026-02-30'}],
  ['an absolute detail page', /detailHref must be site-relative/u, {detailHref: 'https://example.com/'}],
  ['a link-only hosted work', /must be hosted/u, {distribution: 'link-only'}],
  ['partly grouped actions', /must either all define group or all omit it/u, {
    actions: [
      {label: 'A', href: 'a/', style: 'primary', group: 'G'},
      {label: 'B', href: 'b/', style: 'primary'},
    ],
  }],
  ['a build feature without its fallback label', /unavailableLabel is required/u, {
    actions: [{label: 'A', href: 'a/', style: 'primary', requires: 'urashimaWeb'}],
  }],
  ['a disabled action with a link', /href is not allowed when disabled/u, {
    actions: [{label: 'A', href: 'a/', style: 'primary', disabled: true}],
  }],
])('refuses a hosted work with %s', (_name, message, change) => {
  assert.throws(() => validateWorksCatalog(catalogOf({...hostedWork(), ...change})), message);
});

test('refuses two works of the same ID', () => {
  assert.throws(() => validateWorksCatalog(catalogOf(hostedWork(), hostedWork())), /must be unique/u);
});

test('allows external works only as one HTTPS link with rights and terms', () => {
  const check = (change: object) => validateWorksCatalog(catalogOf({...externalWork(), ...change}));
  const [action] = externalWork().actions;
  assert.throws(() => check({actions: [{...action, download: true}]}), /must not offer a download/u);
  assert.throws(() => check({actions: [action, action]}), /exactly one external action/u);
  assert.throws(() => check({distribution: 'hosted'}), /must be link-only/u);
  assert.throws(() => check({rightsHolder: ''}), /rightsHolder/u);
  assert.throws(() => check({license: {label: '条件', href: 'terms'}}), /must use HTTPS/u);
});
