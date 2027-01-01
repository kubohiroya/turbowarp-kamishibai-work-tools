import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {onTestFinished, test} from 'vitest';

import {assertLatestProject, publishLatestPages} from '../src/latest-pages.ts';

const runtime = {repository: 'https://github.com/kubohiroya/turbowarp-kamishibai-app', version: '4.0.88'};

function entry(file: string, bytes: string) {
  return {path: file, sha256: createHash('sha256').update(bytes).digest('hex'), size: Buffer.byteLength(bytes)};
}

async function fixture(): Promise<{pages: string; story: string}> {
  const pages = await mkdtemp(path.join(tmpdir(), 'latest-pages-'));
  const story = 'editions/app-4.0.88-0123456/stories/work';
  const directory = path.join(pages, story);
  await mkdir(path.join(directory, 'web-4.0'), {recursive: true});
  await Promise.all([
    writeFile(path.join(pages, 'index.html'), '<h1>work</h1>'),
    writeFile(path.join(directory, 'index.html'), '<link href="../../site-shell.css">'),
    writeFile(path.join(directory, 'work-4.0.sb3'), 'sb3'),
    writeFile(path.join(directory, 'web-4.0/index.html'), 'web'),
    writeFile(path.join(directory, 'dsl4-artifacts.lock.json'),
      JSON.stringify({runtime, output: entry('work-4.0.sb3', 'sb3'), web: entry('web-4.0/index.html', 'web')})),
  ]);
  return {pages, story};
}

test('latest/ keeps the current story files and records under a fixed URL', async () => {
  const {pages, story} = await fixture();
  onTestFinished(() => rm(pages, {recursive: true, force: true}));
  const latest = await publishLatestPages(pages, story, ['work-4.0.sb3'], 'work');
  assert.equal(await readFile(path.join(latest, 'work-4.0.sb3'), 'utf8'), 'sb3');
  assert.equal(await readFile(path.join(latest, 'web-4.0/index.html'), 'utf8'), 'web');
  const redirect = await readFile(path.join(latest, 'index.html'), 'utf8');
  assert.match(redirect, /url=\.\.\//u);
  assert.match(redirect, /location\.hash/u);
});

test('latest/ refuses a project its records do not vouch for', async () => {
  const {pages, story} = await fixture();
  onTestFinished(() => rm(pages, {recursive: true, force: true}));
  await writeFile(path.join(pages, story, 'work-4.0.sb3'), 'changed');
  await assert.rejects(publishLatestPages(pages, story, ['work-4.0.sb3'], 'work'), /size differs/u);
  await assert.rejects(publishLatestPages(pages, story, ['other-4.0.sb3'], 'work'), /does not list/u);
});

test('latest/ reads a separate DSL 4 Web lock linked to the SB3', async () => {
  const {pages, story} = await fixture();
  onTestFinished(() => rm(pages, {recursive: true, force: true}));
  const directory = path.join(pages, story);
  await writeFile(path.join(directory, 'dsl4-artifacts.lock.json'),
    JSON.stringify({runtime, outputs: {player: entry('work-4.0.sb3', 'sb3')}}));
  await writeFile(path.join(directory, 'dsl4-web-artifacts.lock.json'),
    JSON.stringify({input: entry('work-4.0.sb3', 'other'), output: entry('web-4.0/index.html', 'web')}));
  await assert.rejects(publishLatestPages(pages, story, ['work-4.0.sb3'], 'work'), /not built from/u);
  await writeFile(path.join(directory, 'dsl4-web-artifacts.lock.json'),
    JSON.stringify({input: entry('work-4.0.sb3', 'sb3'), output: entry('web-4.0/index.html', 'web')}));
  await publishLatestPages(pages, story, ['work-4.0.sb3'], 'work');
});

test('latest/ records the Web builder separately from the embedded SB3 runtime', async () => {
  const {pages, story} = await fixture();
  onTestFinished(() => rm(pages, {recursive: true, force: true}));
  const root = path.join(pages, story);
  const output = entry('work-4.0.sb3', 'sb3');
  const web = {
    input: output, output: entry('web-4.0/index.html', 'web'),
    builder: {package: '@kubohiroya/turbowarp-kamishibai-app', version: '4.0.99'},
  };
  await writeFile(path.join(root, 'dsl4-artifacts.lock.json'), JSON.stringify({runtime, output, web}));
  assert.deepEqual(await assertLatestProject(root, output.path), {sb3: runtime.version, web: '4.0.99'});
});

test('a loader download must match both its delivery digest and the original Web input', async () => {
  const {pages, story} = await fixture();
  onTestFinished(() => rm(pages, {recursive: true, force: true}));
  const dir = path.join(pages, story);
  const name = 'work-4.0.sb3';
  const output = entry(name, 'sb3');
  const delivery = {...entry(name, 'small'), inputSha256: output.sha256};
  const save = () => writeFile(path.join(dir, 'dsl4-artifacts.lock.json'), JSON.stringify({
    runtime, output, deliveries: {[name]: delivery}, web: {input: output, output: entry('web-4.0/index.html', 'web')},
  }));
  await save();
  await assert.rejects(assertLatestProject(dir, name));
  await writeFile(path.join(dir, name), 'small');
  assert.equal((await assertLatestProject(dir, name)).sb3, runtime.version);
  delivery.inputSha256 = '0'.repeat(64);
  await save();
  await assert.rejects(assertLatestProject(dir, name));
});

test('latest/gallery follows the selected media across publications', async () => {
  const {pages, story} = await fixture();
  onTestFinished(() => rm(pages, {recursive: true, force: true}));
  for (const source of ['media/card-scenes-0123456789abcdef/', 'media/card-scenes-fedcba9876543210/']) {
    await mkdir(path.join(pages, source, 'card-scenes'), {recursive: true});
    for (const file of ['manifest.json', 'card-scenes/01.webp']) await writeFile(path.join(pages, source, file), source + file);
    await publishLatestPages(pages, story, ['work-4.0.sb3'], 'work', {galleryPath: source});
    for (const file of ['manifest.json', 'card-scenes/01.webp']) {
      assert.equal(await readFile(path.join(pages, 'latest/gallery', file), 'utf8'), source + file);
    }
  }
  await assert.rejects(publishLatestPages(pages, story, ['work-4.0.sb3'], 'work', {galleryPath: 'media/'}));
});

test('the redirect page carries the head HTML a work asks for, and nothing otherwise', async () => {
  const {pages, story} = await fixture();
  onTestFinished(() => rm(pages, {recursive: true, force: true}));
  const page = async (options?: {headHtml: string}) =>
    readFile(path.join(await publishLatestPages(pages, story, ['work-4.0.sb3'], 'work', options), 'index.html'), 'utf8');
  const icon = '<link rel="icon" href="icon.png">';
  const plain = await page();
  assert.equal((await page({headHtml: icon})).replace(`  ${icon}\n`, ''), plain);
  assert.doesNotMatch(plain, /\n\n|rel="icon"/u);
});
