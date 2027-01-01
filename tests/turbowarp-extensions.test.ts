import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, test} from 'vitest';

import {
  bakedExtensionDataUrl,
  bakeVendoredExtensionUrls,
  readLicenseHeader,
  readVendoredExtension,
  readVendoredExtensionsLock,
  updateVendoredExtensions,
  vendoredPathForUrl,
  type VendoredExtensionsLock,
} from '../src/turbowarp-extensions.ts';

const require = createRequire(import.meta.url);
const origin = 'https://extensions.turbowarp.org';
const textUrl = `${origin}/text.js`;
const timersUrl = `${origin}/Lily/MoreTimers.js`;
const sources: Record<string, string> = {
  [textUrl]: '// Name: Text\n// License: MIT AND MPL-2.0\ntext("日本語");\n',
  [timersUrl]: '// Name: More Timers\n// License: MIT AND LGPL-3.0\ntimers();\n',
};

let directory: string;
let lock: VendoredExtensionsLock;

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'work-tools-extensions-'));
  lock = {
    formatVersion: 1,
    origin,
    fetchedAt: '2026-10-10',
    extensions: Object.entries(sources).map(([url, source]) => ({
      url,
      path: vendoredPathForUrl(url),
      size: Buffer.byteLength(source),
      sha256: createHash('sha256').update(source).digest('hex'),
      license: readLicenseHeader(source),
    })),
  };
  for (const [url, source] of Object.entries(sources)) {
    const file = path.join(directory, vendoredPathForUrl(url));
    await mkdir(path.dirname(file), {recursive: true});
    await writeFile(file, source);
  }
  await writeFile(path.join(directory, 'lock.json'), `${JSON.stringify(lock, null, 2)}\n`);
});

afterEach(() => rm(directory, {recursive: true, force: true}));

test('reads the vendored extensions of the directory it is given', async () => {
  assert.deepEqual(await readVendoredExtensionsLock(directory), lock);
  assert.equal(await readVendoredExtension(directory, lock, textUrl), sources[textUrl]);
});

test('bakes network extensions from the vendored copies in Packager order', async () => {
  const dataUrl = 'data:text/javascript;,embedded';
  const expected = [
    dataUrl,
    bakedExtensionDataUrl(sources[textUrl]!),
    bakedExtensionDataUrl(sources[timersUrl]!),
  ];
  const urls = [textUrl, dataUrl, timersUrl];
  // Packager も非ネットワーク URL を先に、bake した URL を後に並べる。
  assert.deepEqual(await bakeVendoredExtensionUrls(directory, urls), expected);
  assert.deepEqual(await bakeVendoredExtensionUrls(directory, urls, lock), expected);
});

test('needs no lock when a project has no network extension', async () => {
  const urls = ['data:text/javascript;,embedded'];
  const baked = await bakeVendoredExtensionUrls(path.join(directory, 'missing'), urls);
  assert.deepEqual(baked, urls);
  assert.notEqual(baked, urls);
});

test('matches the data URL the pinned Packager produces when it bakes', async () => {
  const packagerSource = await readFile(require.resolve('@turbowarp/packager'), 'utf8');
  // Packager 3.13.0 の generateExtensionURLs と同じ包み方であることを、配布物の本文で確かめる。
  assert(
    packagerSource.includes(
      'const e=`(function(Scratch) { ${await O.fetchExtensionScript(n)} })(Scratch);`,t=`data:text/javascript;,${encodeURIComponent(e)}`',
    ),
    'The Packager changed how it bakes extensions; update bakedExtensionDataUrl.',
  );
  assert.equal(
    bakedExtensionDataUrl('x()'),
    `data:text/javascript;,${encodeURIComponent('(function(Scratch) { x() })(Scratch);')}`,
  );
});

test('refuses extensions that are not vendored or do not match the lock', async () => {
  const [entry] = lock.extensions;
  assert(entry);
  const withEntry = (change: Partial<typeof entry>) => ({...lock, extensions: [{...entry, ...change}]});
  await assert.rejects(
    bakeVendoredExtensionUrls(directory, [`${origin}/not-vendored.js`]),
    /is not vendored/u,
  );
  await assert.rejects(
    readVendoredExtension(directory, withEntry({sha256: '0'.repeat(64)}), entry.url),
    /SHA-256 mismatch/u,
  );
  await assert.rejects(
    readVendoredExtension(directory, withEntry({size: entry.size + 1}), entry.url),
    /size mismatch/u,
  );
  await assert.rejects(
    readVendoredExtension(directory, withEntry({path: '../outside.js'}), entry.url),
    /path mismatch/u,
  );
});

test('refuses a lock of another format or origin', async () => {
  for (const [change, message] of [
    [{formatVersion: 2}, /Unsupported vendored extensions lock format/u],
    [{origin: 'https://example.com'}, /Unexpected vendored extensions origin/u],
  ] as const) {
    await writeFile(path.join(directory, 'lock.json'), JSON.stringify({...lock, ...change}));
    await assert.rejects(readVendoredExtensionsLock(directory), message);
  }
});

test('maps only extensions.turbowarp.org URLs to safe vendored paths', () => {
  assert.equal(vendoredPathForUrl(timersUrl), 'extensions.turbowarp.org/Lily/MoreTimers.js');
  for (const [url, message] of [
    ['https://example.com/text.js', /Unsupported extension origin/u],
    [`${textUrl}?v=1`, /must not have a query/u],
    [`${textUrl}#part`, /must not have a fragment/u],
    [`${origin}/a%20b.js`, /Unsupported extension path/u],
    [`${origin}/a/%2e%2e%2fb.js`, /Unsafe extension path/u],
  ] as const) {
    assert.throws(() => vendoredPathForUrl(url), message);
  }
});

test('updates the copies and the lock from upstream', async () => {
  const updated = '// Name: Text\n// License: MPL-2.0\nchanged();\n';
  const fetchUpdated = (async (url: string) =>
    new Response(url === textUrl ? updated : sources[url]!)) as typeof fetch;
  const result = await updateVendoredExtensions(directory, fetchUpdated, new Date('2027-01-02T03:04:05Z'));

  assert.equal(result.fetchedAt, '2027-01-02');
  assert.deepEqual(await readVendoredExtensionsLock(directory), result);
  assert.equal(await readVendoredExtension(directory, result, textUrl), updated);
  assert.equal(result.extensions[0]!.license, 'MPL-2.0');
  assert.deepEqual(result.extensions[1], lock.extensions[1]);
  assert((await readdir(directory, {recursive: true})).every((name) => !name.endsWith('.tmp')));
});

test('keeps the lock when upstream cannot be read', async () => {
  const missing = (async () => new Response('', {status: 404})) as typeof fetch;
  await assert.rejects(updateVendoredExtensions(directory, missing), /HTTP 404/u);
  assert.deepEqual(await readVendoredExtensionsLock(directory), lock);
});
