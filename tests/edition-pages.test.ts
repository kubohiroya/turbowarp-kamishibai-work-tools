import assert from 'node:assert/strict';
import {access, mkdtemp, readFile, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {onTestFinished, test} from 'vitest';

import {publishEditionPages, renderEditionHistory, snapshotLinks, type EditionPageOptions} from '../src/edition-pages.ts';
import {archiveName, type PreviousEdition} from '../src/previous-pages.ts';

const site = 'https://owner.github.io/work/';
const edition = 'editions/app-4.0.3-3333333';

function previous(name: string, overrides: Partial<PreviousEdition> = {}): PreviousEdition {
  return {
    repository: 'https://github.com/owner/work.git', ref: `legacy/pages-${path.basename(name)}`,
    commit: 'b'.repeat(40), edition: name,
    archive: {name: archiveName(name), size: 12_345_678, sha256: 'a'.repeat(64),
      url: `https://github.com/owner/work/releases/download/pages-20261208-0123abcd/${archiveName(name)}`},
    ...overrides,
  };
}
const unpublished = (name: string): PreviousEdition => {
  const {archive: _archive, ...record} = previous(name);
  return record;
};

async function publish(suffix: string, history: PreviousEdition[], options?: EditionPageOptions) {
  const pages = await mkdtemp(path.join(os.tmpdir(), 'edition-pages-'));
  onTestFinished(() => rm(pages, {recursive: true, force: true}));
  const publication = {title: '作品 & 題', story: 'story', edition, publicUrl: site + edition + suffix};
  await publishEditionPages(pages, publication, history, 'web-4.0/index.html', options);
  return {pages, publication, read: (file: string) => readFile(path.join(pages, file), 'utf8')};
}

test.each(['/', '/stories/story/'])('publishes a page for each edition of a story at <edition>%s', async (suffix) => {
  const archived = previous('editions/app-4.0.1-1111111');
  const pending = unpublished('editions/app-4.0.2-22222222');
  const {read, publication} = await publish(suffix, [archived, pending]);
  const current = JSON.parse(await read('app-4.0.3-3333333/metadata.json'));
  assert.deepEqual([current.status, current.publicUrl, current.publication],
    ['published', site + 'app-4.0.3-3333333/', publication]);
  assert((await read('app-4.0.3-3333333/index.html')).includes('作品 &amp; 題'));

  const first = JSON.parse(await read('app-4.0.1-1111111/metadata.json'));
  const entryPoint = archived.edition + suffix + 'web-4.0/index.html';
  assert.deepEqual(first.archive, {...archived.archive, entryPoint});
  const second = JSON.parse(await read('app-4.0.2-22222222/metadata.json'));
  assert.equal(second.archive, undefined);
  assert.equal(second.snapshot.downloadUrl, snapshotLinks(pending).zip);
  assert((await read('app-4.0.2-22222222/index.html')).includes(snapshotLinks(pending).files));

  // Both former addresses of a retired edition lead to its page.
  for (const former of [archived.edition + suffix, archived.edition + '/']) {
    assert((await read(former + 'index.html')).includes('url=' + site + 'app-4.0.1-1111111/'), former);
  }
});

test('leaves the address of a retained edition to its own files', async () => {
  const record = previous('editions/app-4.0.1-1111111', {retainUrl: true});
  const {read, pages} = await publish('/stories/story/', [record]);
  assert.equal(JSON.parse(await read('app-4.0.1-1111111/metadata.json')).onlineWorkPage, site + record.edition + '/stories/story/');
  await assert.rejects(access(path.join(pages, record.edition)), {code: 'ENOENT'});
});

test('uses the header and head HTML of the work, and the site stylesheet only with that header', async () => {
  const record = previous('editions/app-4.0.1-1111111');
  const plain = await (await publish('/', [record])).read('app-4.0.1-1111111/index.html');
  assert(plain.includes('紙芝居作品集') && !plain.includes('site-shell.css') && !plain.includes('rel="icon"'));
  const icon = '<link rel="icon" href="icon.png">';
  const {read} = await publish('/', [record], {headHtml: icon, renderHeader: (base) => `<header>${base}</header>`});
  const custom = await read('app-4.0.1-1111111/index.html');
  assert(custom.includes(`<header>../${edition}/</header>`) && custom.includes(`href="../${edition}/site-shell.css"`));
  assert(custom.includes(icon) && (await read(record.edition + '/index.html')).includes(icon));
});

test('refuses a public URL outside its edition, and an edition that is also archived', async () => {
  const pages = await mkdtemp(path.join(os.tmpdir(), 'edition-pages-'));
  onTestFinished(() => rm(pages, {recursive: true, force: true}));
  const publication = {title: 't', story: 's', edition, publicUrl: site + 'editions/other/'};
  await assert.rejects(publishEditionPages(pages, publication, [], 'web/index.html'), /must contain its edition/u);
  await assert.rejects(publish('/', [previous(edition)]), /cannot also be archived/u);
});

test('lists editions newest first, with galleries linked to their saved files', () => {
  const gallery = 'media/card-scenes-0123456789abcdef';
  const html = renderEditionHistory([previous('editions/app-4.0.1-1111111'), previous(gallery), unpublished('editions/app-4.0.2-2222222')]);
  const items = html.split('\n');
  assert.match(items[0]!, /href="app-4\.0\.2-2222222\/".*保存用ブランチ bbbbbbb/u);
  assert.match(items[1]!, /href="https:\/\/github\.com\/owner\/work\/releases\/.*場面画像の保存版/u);
  assert.match(items[2]!, /ZIP 12 MB・SHA-256 aaaaaaaaaaaa…/u);
});
