import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

import {readSb3ExtensionPayloads} from '@kubohiroya/turbowarp-sb3-save-format/writer';

export interface EmbeddedExtension {
  id: string;
  bytes: Uint8Array;
  sha256: string;
  /** Where the archive keeps the source, when it is not inline in project.json. */
  path?: string | undefined;
}

/** The extensions whose source the SB3 carries, by ID, with the digests checked. */
export function readBlockProjectExtensions(
  project: Record<string, unknown>,
  archive: Record<string, Uint8Array> = {},
): Map<string, EmbeddedExtension> {
  return new Map(readSb3ExtensionPayloads(archive, project).flatMap((payload) => {
    const {id, bytes, sha256} = payload;
    if (!bytes) return [];
    assert(sha256, `Extension digest is missing: ${id}.`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256, `Extension digest differs: ${id}.`);
    return [[id, {...payload, bytes, sha256}] as const];
  }));
}
