import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {strFromU8, strToU8, unzipSync, zipSync} from 'fflate';
import {test} from 'vitest';

import {readBlockProjectExtensions} from '../src/block-project-extensions.ts';
import {applyStageLayout, layOutStageScripts, stageLayoutPath, type StageLayout} from '../src/stage-layout.ts';

const project = () => ({
  targets: [
    {isStage: true, name: 'Stage', blocks: {
      a: {opcode: 'x', topLevel: true, x: 0, y: 0, next: 'b'},
      b: {opcode: 'y', topLevel: false, parent: 'a'},
      c: {opcode: 'z', topLevel: true, x: 1, y: 1},
    }, comments: {note: {x: 5, y: 5, text: ''}, attached: {x: null, y: null, text: ''}}},
    {isStage: false, name: 'Sprite', blocks: {d: {opcode: 'x', topLevel: true, x: 9, y: 9}}},
  ],
});
const sb3 = (value: unknown = project()) =>
  zipSync({'project.json': strToU8(JSON.stringify(value)), 'image.png': new Uint8Array([1, 2])});
const layout: StageLayout = {
  formatVersion: 1,
  generator: 'TurboWarp Plus editor workspace.cleanUp(), scripts beside their settings',
  scripts: {a: {x: 10, y: 20}, c: {x: 30, y: 40}},
  comments: {note: {x: 50, y: 60}},
};

test('applying a layout changes only the Stage positions and gives the same bytes every time', () => {
  const output = applyStageLayout(sb3(), layout, 'work.sb3');
  const files = unzipSync(output);
  const expected = project();
  Object.assign(expected.targets[0]!.blocks.a!, {x: 10, y: 20});
  Object.assign(expected.targets[0]!.blocks.c!, {x: 30, y: 40});
  Object.assign(expected.targets[0]!.comments!.note, {x: 50, y: 60});
  assert.deepEqual(JSON.parse(strFromU8(files['project.json']!)), expected);
  assert.deepEqual(files['image.png'], new Uint8Array([1, 2]));
  assert(output.equals(applyStageLayout(output, layout, 'work.sb3')));
});

test('a layout that no longer fits is reported and the compact layout is kept', async () => {
  assert.throws(() => applyStageLayout(sb3(), {...layout, scripts: {a: {x: 0, y: 0}}}, 'work.sb3'),
    /no longer match/u);
  const directory = await mkdtemp(path.join(tmpdir(), 'stage-layout-'));
  try {
    const layoutPath = stageLayoutPath(directory, 'work.sb3');
    assert.equal(path.basename(layoutPath), 'work.stage-layout.json');
    const arrange = (bytes: Uint8Array) => bytes;
    const input = sb3();
    assert(Buffer.from(input).equals(await layOutStageScripts(input, {layoutPath, writeLock: false, arrange})));
    await writeFile(layoutPath, JSON.stringify(layout));
    assert(applyStageLayout(input, layout, 'work.sb3')
      .equals(await layOutStageScripts(input, {layoutPath, writeLock: false, arrange})));
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('embedded extensions are read with the digest of their own bytes', () => {
  const source = '// ID: example\n';
  const extensions = readBlockProjectExtensions({
    extensions: ['example'],
    extensionURLs: {example: `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`},
  });
  assert.deepEqual([...extensions.keys()], ['example']);
  assert.equal(strFromU8(extensions.get('example')!.bytes), source);
  assert.equal(extensions.get('example')!.sha256, createHash('sha256').update(source).digest('hex'));
});
