import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {promisify} from 'node:util';

/** Where a work is, and which GitHub repository holds its released files. */
export interface WorkRepository {
  /** The checkout of the work. */
  root: string;
  /** owner/name of the repository whose `sb3-*` and `pages-*` Releases hold its files. */
  repository: string;
  /** Other repositories that recorded SB3 URLs may point at, for files published before a move. */
  acceptedSb3Repositories: readonly string[];
}

export type RunCommand = (command: string, args: readonly string[]) => Promise<string>;

const namePattern = /^[\w.-]+\/[\w.-]+$/u;

/** Read the `kamishibaiWork` entry of the work's package.json. */
export async function readWorkRepository(root: string): Promise<WorkRepository> {
  const {kamishibaiWork} = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')) as {
    kamishibaiWork?: {repository?: unknown; acceptedSb3Repositories?: unknown};
  };
  assert(kamishibaiWork, 'package.json must name the work\'s repository in kamishibaiWork.repository.');
  const {repository, acceptedSb3Repositories = [], ...unknown} = kamishibaiWork;
  assert.deepEqual(Object.keys(unknown), [], 'package.json: unknown kamishibaiWork setting.');
  const name = (value: unknown, key: string): string => {
    assert(typeof value === 'string' && namePattern.test(value), `package.json: kamishibaiWork.${key} must be owner/name.`);
    return value;
  };
  assert(Array.isArray(acceptedSb3Repositories), 'package.json: kamishibaiWork.acceptedSb3Repositories must be an array.');
  return {
    root,
    repository: name(repository, 'repository'),
    acceptedSb3Repositories: acceptedSb3Repositories.map((value) => name(value, 'acceptedSb3Repositories')),
  };
}

const execFileAsync = promisify(execFile);

/** Run a command in the work's checkout and return what it prints. */
export const commandRunner = (root: string): RunCommand => async (command, args) =>
  (await execFileAsync(command, [...args], {cwd: root, maxBuffer: 16 * 1024 * 1024})).stdout;
