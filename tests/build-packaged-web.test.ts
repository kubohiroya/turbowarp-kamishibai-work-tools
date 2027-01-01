import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {strToU8, zipSync} from 'fflate';
import {afterAll, beforeAll, test} from 'vitest';

import {buildPackagedWeb, type BuildPackagedWebOptions} from '../src/build-packaged-web.ts';
import type {WebConfig} from '../src/story-config.ts';
import {bindSvgRenderCacheToHtml} from '../svg-render-cache/src/packaged-html.mjs';

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>';
const assetId = createHash('md5').update(svg).digest('hex');
const project = (extensionURLs = {}) => zipSync({
  'project.json': strToU8(JSON.stringify({
    targets: [{
      isStage: true, name: 'Stage', variables: {}, lists: {}, broadcasts: {}, blocks: {}, comments: {},
      currentCostume: 0, sounds: [], volume: 100, layerOrder: 0, tempo: 60, videoTransparency: 50,
      videoState: 'on', textToSpeechLanguage: null,
      costumes: [{name: 'x', dataFormat: 'svg', assetId, md5ext: `${assetId}.svg`, rotationCenterX: 0, rotationCenterY: 0}],
    }],
    monitors: [], extensions: Object.keys(extensionURLs), extensionURLs, meta: {semver: '3.0.0', vm: '0.2.0', agent: ''},
  })),
  [`${assetId}.svg`]: strToU8(svg),
});
const config = (options = {}, settings = {}): WebConfig => ({
  enabled: true, inputProfile: 'player', outputDirectory: 'web', outputFilename: 'index.html',
  maxOutputBytes: 64 * 1024 * 1024, scriptMode: 'embedded', assets: 'embedded-project',
  audioUnlock: {enabled: false},
  packager: {
    package: '@turbowarp/packager', version: '3.13.0',
    options: {
      target: 'html', autoplay: true, app: {windowTitle: '試験作品'}, cloudVariables: {mode: 'disabled'}, ...options,
    },
  },
  allowedOnlineDependencies: [], runtimeCapabilities: [], ...settings,
});

let root: string;
beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'work-tools-web-'));
  await writeFile(path.join(root, 'work.sb3'), project());
});
afterAll(() => rm(root, {recursive: true, force: true}));

async function build(name: string, options: Partial<BuildPackagedWebOptions> = {}) {
  const outputSampleDirectory = path.join(root, name);
  const web = await buildPackagedWeb({
    inputSb3Path: path.join(root, 'work.sb3'), outputSampleDirectory,
    vendoredExtensionsDirectory: path.join(root, 'extensions'), rawWebConfig: config(), ...options,
  });
  assert(web.enabled);
  return {web, html: await readFile(path.join(outputSampleDirectory, web.output.path), 'utf8')};
}

test('a work without Web settings is not packaged', async () => {
  assert.deepEqual(await buildPackagedWeb({
    inputSb3Path: path.join(root, 'missing.sb3'), outputSampleDirectory: root, vendoredExtensionsDirectory: root,
  }), {enabled: false});
});

test('the differences between works are options, and the default leaves them out', async () => {
  const plain = await build('plain');
  assert.match(plain.html, /<title>試験作品<\/title>/u);
  assert.match(plain.html, /willReadFrequently:!0/u);
  for (const absent of ['__twSvgRenderCacheProbe', 'custom-css-marker', '__tmposeAudioUnlockState']) {
    assert(!plain.html.includes(absent), absent);
  }
  assert.equal(plain.web.output.size, Buffer.byteLength(plain.html));

  const cached = await build('cached', {enableSvgRenderCache: true});
  assert.equal(cached.html, bindSvgRenderCacheToHtml(plain.html));

  const styled = await build('styled', {rawWebConfig: config({customCss: '/* custom-css-marker */'})});
  assert(styled.html.includes('custom-css-marker'));

  const audio = await build('audio', {rawWebConfig: config({}, {audioUnlock: {enabled: true}})});
  assert(audio.html.includes('__tmposeAudioUnlockState'));

  const source = '/* runtime-source-marker */';
  const offline = await build('offline', {runtimeSource: source});
  assert(offline.html.includes(Buffer.from(source).toString('base64')) || offline.html.includes(source));
  assert.deepEqual(offline.web.packager.projectExtensions, [], 'The SB3 itself holds no extension.');
}, 60_000);

test('the recorded input and output are compared, and a network extension must be pinned', async () => {
  const {web} = await build('recorded');
  await build('recorded', {expectedInput: web.input, expectedOutput: web.output});
  await assert.rejects(build('recorded', {expectedInput: {...web.input, size: 1}}), /differs from the locked/u);
  await assert.rejects(build('recorded', {expectedOutput: {...web.output, size: 1}}), /differs from its artifact lock/u);

  await writeFile(path.join(root, 'network.sb3'), project({text: 'https://extensions.turbowarp.org/text.js'}));
  await assert.rejects(build('network', {inputSb3Path: path.join(root, 'network.sb3')}), /ENOENT/u);
}, 60_000);
