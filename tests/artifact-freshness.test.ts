import assert from 'node:assert/strict';
import {test} from 'vitest';

import {
  allowStaleArtifactsVariable,
  requireFresh,
  staleArtifactsAllowed,
} from '../src/artifact-freshness.ts';

const stale = (): void => {
  assert.fail('dsl4-artifacts.lock.json is stale; run pnpm update:urashima-dsl4.');
};

test('an ordinary build fails on a stale artifact', () => {
  for (const env of [
    {},
    {[allowStaleArtifactsVariable]: undefined},
    // Anything other than exactly '1' keeps the check on. A switch that weakens a gate should not
    // be satisfied by a typo.
    {[allowStaleArtifactsVariable]: ''},
    {[allowStaleArtifactsVariable]: '0'},
    {[allowStaleArtifactsVariable]: 'true'},
    {[allowStaleArtifactsVariable]: 'yes'},
    {[allowStaleArtifactsVariable]: ' 1'},
  ]) {
    assert.equal(staleArtifactsAllowed(env), false, JSON.stringify(env));
    const printed: string[] = [];
    assert.throws(() => requireFresh(stale, {env, write: (text) => printed.push(text)}), /is stale/u);
    assert.deepEqual(printed, [], 'A failing check must not also report.');
  }
});

test('the development switch reports the difference instead of failing', () => {
  const env = {[allowStaleArtifactsVariable]: '1'};
  assert.equal(staleArtifactsAllowed(env), true);
  const printed: string[] = [];
  requireFresh(stale, {env, write: (text) => printed.push(text)});
  assert.equal(printed.length, 1);
  assert.match(printed[0]!, /KAMISHIBAI_ALLOW_STALE_ARTIFACTS=1/u);
  assert.match(printed[0]!, /is stale; run pnpm update:urashima-dsl4\./u);
});

test('a lock report includes both byte records when only the digest differs', () => {
  const record = {path: 'work.sb3', size: 123, sha256: 'a'.repeat(64)};
  const expected = {outputs: [record], web: {input: record}};
  const actual = {...expected, outputs: [{...record, sha256: 'b'.repeat(64)}]};
  const printed: string[] = [];
  requireFresh(() => assert.deepEqual(actual, expected, 'Story lock is stale.'), {
    env: {[allowStaleArtifactsVariable]: '1'},
    write: (text) => printed.push(text),
  });
  assert(printed[0]?.includes(
    `work.sb3\n  expected: 123 bytes, sha256 ${'a'.repeat(64)}\n` +
    `  actual:   123 bytes, sha256 ${'b'.repeat(64)}`,
  ));
});

test('a fresh artifact neither fails nor reports, switch or no switch', () => {
  for (const env of [{}, {[allowStaleArtifactsVariable]: '1'}]) {
    const printed: string[] = [];
    requireFresh(() => assert.equal(1, 1), {env, write: (text) => printed.push(text)});
    assert.deepEqual(printed, []);
  }
});

test('the asynchronous form follows the same policy', async () => {
  const comparison = async (): Promise<void> => {
    await Promise.resolve();
    stale();
  };
  await assert.rejects(requireFresh(comparison, {env: {}}), /is stale/u);
  const printed: string[] = [];
  await requireFresh(comparison, {
    env: {[allowStaleArtifactsVariable]: '1'},
    write: (text) => printed.push(text),
  });
  assert.equal(printed.length, 1);
  assert.match(printed[0]!, /is stale/u);
});

test('an invalid lock still fails with the switch set', () => {
  const readLock = () => { JSON.parse('invalid JSON'); };
  assert.throws(
    () => requireFresh(readLock, {env: {[allowStaleArtifactsVariable]: '1'}}),
    SyntaxError,
  );
});

test('a reported difference is capped so it stays readable', () => {
  const printed: string[] = [];
  requireFresh(
    (): void => {
      assert.fail('x'.repeat(10_000));
    },
    {env: {[allowStaleArtifactsVariable]: '1'}, write: (text) => printed.push(text)},
  );
  assert.equal(printed.length, 1);
  assert(printed[0]!.length < 5_000, `reported ${printed[0]!.length} characters`);
  assert.match(printed[0]!, /more characters$/mu);
});
