/**
 * Open a block SB3 in the TurboWarp Plus editor with Playwright, answering its permission dialogs.
 *
 * It follows the editor's page, not the structure of Kamishibai scripts: an SB3 counts as loaded when
 * the script hat of an embedded document has appeared.
 */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';

import {unzipSync} from 'fflate';
import type {Page} from 'playwright';

import {readBlockProjectExtensions} from './block-project-extensions.ts';
import type {ScratchProject} from './scratch-project.ts';

declare global {
  interface Window {
    vm: any;
    ScratchBlocks: any;
  }
}

// Callers follow any opened tab and wait for the resulting editor state.
const editorControlClick = {noWaitAfter: true, timeout: 60_000};

/** Retry transient navigation failures without retrying a failed editor assertion. */
export async function openBlockEditor(page: Page, url: string): Promise<void> {
  for (const waitMs of [0, 2_000, 5_000]) {
    if (waitMs) await delay(waitMs);
    try {
      await page.goto(url, {waitUntil: 'domcontentloaded', timeout: 60_000});
      return;
    } catch (error) {
      if (waitMs === 5_000 ||
          !(error instanceof Error && /net::ERR_(?:NAME_NOT_RESOLVED|CONNECTION_(?:RESET|CLOSED|TIMED_OUT)|NETWORK_CHANGED)/u.test(error.message)))
        throw error;
    }
  }
}

/** Approve only extension IDs/sources present in the verified input, with current and legacy dialogs. */
async function approveVerifiedBlockProject(
  page: Page,
  project: ScratchProject,
  archive: Record<string, Uint8Array> | undefined,
): Promise<number> {
  const sources = readBlockProjectExtensions(project, archive);
  let count = 0;
  for (;;) {
    await page.waitForFunction(() => document.querySelector('[role=dialog]') ||
      window.vm.runtime.targets.some((target: any) => Object.values(target.blocks?._blocks ?? {}).some((block: any) =>
        block.opcode.endsWith('__embeddedYaml'))), undefined,
    {timeout: 120_000, polling: 250});
    const dialog = page.getByRole('dialog');
    if (!await dialog.count()) return count;
    assert(count++ < sources.size + 1, 'Unexpected additional extension permission request.');
    const rows = dialog.getByRole('article');
    const bulkChoice = dialog.locator('input[name="execution-all"][value="unsandboxed"]');
    const review = dialog.locator('[data-testid="twextsec-individual"]');
    if (await review.count()) {
      const manifestRows = dialog.locator('.twextsec-row');
      assert.equal(await manifestRows.count(), sources.size);
      const remaining = new Set(sources.keys());
      for (const row of await manifestRows.all()) {
        const key = await row.getAttribute('data-key');
        const labels = await row.locator('.twextsec-id, strong').allTextContents();
        const ids = [...sources.keys()].filter((id) => key === id || labels.some((label) => label.includes(id)));
        assert.equal(ids.length, 1, 'Permission row must identify a verified extension.');
        const id = ids[0]!;
        assert(remaining.delete(id), 'Each verified extension must be reviewed once.');
        const digest = row.locator('.twextsec-digest');
        if (await digest.count()) {
          assert.equal((await digest.textContent())?.trim(), `SHA-256 ${sources.get(id)!.sha256}`);
        } else {
          // Legacy inline sources have no digest label; their row key is the complete source URL.
          const url = project.extensionURLs?.[id];
          assert(url?.startsWith('data:text/javascript;base64,') && key === url,
            'A legacy permission row must bind the exact verified inline source.');
          assert.equal(createHash('sha256').update(Buffer.from(url.split(',')[1]!, 'base64'))
            .digest('hex'), sources.get(id)!.sha256);
        }
      }
      if (await review.isEnabled()) {
        await review.click(editorControlClick);
        await dialog.locator('[data-testid="twextsec-complete"]').waitFor({state: 'visible'});
        continue;
      }
      for (const row of await manifestRows.all()) {
        const choice = row.locator('button[data-execution="unsandboxed"]');
        assert(await choice.isEnabled(), 'The verified extension must allow unsandboxed execution.');
        if (await choice.getAttribute('aria-pressed') !== 'true') await choice.click(editorControlClick);
      }
      await page.waitForFunction(() => [...document.querySelectorAll('.twextsec-row button[data-execution="unsandboxed"]')]
        .every((button) => button.getAttribute('aria-pressed') === 'true'));
      await dialog.locator('[data-testid="twextsec-complete"]').click(editorControlClick);
    } else if (project.turboWarpPlus) {
      const manifestRows = dialog.locator('.twextsec-row');
      assert.equal(await manifestRows.count(), sources.size);
      const remaining = new Set(sources.keys());
      for (const row of await manifestRows.all()) {
        const id = await row.getAttribute('data-key');
        assert(id && remaining.delete(id), 'Permission row must identify a unique extension in the verified input.');
        const digest = await row.locator('.twextsec-digest').textContent();
        assert.equal(digest?.trim(), `SHA-256 ${sources.get(id)!.sha256}`);
        const choice = row.locator('input[type="radio"][value="unsandboxed"]');
        if (!await choice.isChecked()) await choice.check();
      }
      await dialog.getByRole('button', {name: 'OK', exact: true}).click(editorControlClick);
    } else if (await bulkChoice.count() || await dialog.locator('.twextsec-row').count()) {
      // When every extension requires running without the sandbox, the dialog preselects it and omits the bulk choice.
      const hasBulk = await bulkChoice.count() > 0;
      const expected = Object.entries(project.extensionURLs ?? {}).filter(([id]) => sources.has(id));
      const choices = dialog.locator('input[type="radio"][value="unsandboxed"]');
      assert.equal(await choices.count(), expected.length + (hasBulk ? 1 : 0));
      const details = await dialog.innerText();
      for (const [id, url] of expected)
        assert(details.includes(id) || details.includes(url), `Unexpected extension permissions for ${id}.`);
      if (hasBulk) await bulkChoice.click(editorControlClick);
      for (const choice of await choices.all())
        if (await choice.getAttribute('name') !== 'execution-all')
          assert(await choice.isChecked(), 'Each verified extension must be selected.');
      await dialog.getByRole('button', {name: 'OK', exact: true}).click(editorControlClick);
    } else if (await rows.count()) {
      await rows.first().waitFor({state: 'visible'});
      for (const row of await rows.all()) {
        const text = await row.innerText();
        const ids = [...sources.keys()].filter((id) => text.includes(id));
        assert.equal(ids.length, 1, 'Permission row must identify an extension in the verified input.');
        if (await row.locator('textarea').count()) assert.equal(createHash('sha256').update(await row.locator('textarea').inputValue()).digest('hex'), sources.get(ids[0]!)?.sha256);
        await row.getByRole('radio', {name: /(?:サンドボックスなし|Without sandbox)$/u}).check();
      }
      await dialog.getByRole('button', {name: 'OK', exact: true}).click(editorControlClick);
    } else {
      const source = await dialog.locator('textarea').inputValue();
      assert([...sources.values()].some(({sha256}) => sha256 === createHash('sha256').update(source).digest('hex')));
      await dialog.getByLabel('Run without sandbox', {exact: true}).check();
      await dialog.getByRole('button', {name: 'Allow', exact: true}).click(editorControlClick);
    }
    await dialog.waitFor({state: 'hidden', timeout: 60_000});
  }
}

/**
 * Open an SB3 in a new editor page. `onPage` follows the page the editor ends up in. Returns the
 * number of permission dialogs answered; each one may only name extensions embedded in the SB3.
 */
export async function loadVerifiedBlockProject(
  previousPage: Page,
  input: string,
  project: ScratchProject,
  {onPage}: {onPage: (page: Page) => void},
): Promise<number> {
  const archive = project.turboWarpPlus ? unzipSync(await readFile(input)) : undefined;
  const editorUrl = new URL(previousPage.url());
  editorUrl.searchParams.delete('twPlusOpenTab');
  // A fresh VM cannot confuse an old project's blocks with the selected file.
  const openingPage = await previousPage.context().newPage();
  let page = openingPage;
  onPage(page);
  await openBlockEditor(page, editorUrl.href);
  await page.waitForFunction(() => Boolean(window.vm && window.ScratchBlocks?.getMainWorkspace()),
    undefined, {timeout: 120_000});
  let resolvePopup: (page: Page) => void = () => {};
  const popup = new Promise<Page>((resolve) => { resolvePopup = resolve; });
  openingPage.on('popup', resolvePopup);
  try {
    await page.getByText(/^(File|ファイル)$/u).first().click(editorControlClick);
    const openSb3 = page
      .getByText(/^(?:Open SB3 File…|SB3ファイルを開く…|Load from your computer|コンピューターから読み込む)$/u)
      .filter({visible: true});
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      openSb3.click(editorControlClick),
    ]);
    const inline = page.waitForFunction(() => document.querySelector('[role=dialog]') ||
      window.vm.runtime.targets.some((target: any) => Object.values(target.blocks?._blocks ?? {}).some((block: any) =>
        block.opcode.endsWith('__embeddedYaml'))),
    undefined, {timeout: 120_000, polling: 250}).then(() => openingPage);
    await chooser.setFiles(input);
    page = await Promise.race([popup, inline]);
    if (page !== openingPage) {
      await page.waitForURL((url) => url.origin === editorUrl.origin && url.pathname === editorUrl.pathname &&
        url.searchParams.has('twPlusOpenTab'), {timeout: 120_000});
    }
    onPage(page);
    await page.waitForFunction(() => Boolean(window.vm && window.ScratchBlocks?.getMainWorkspace()),
      undefined, {timeout: 120_000});
    const permissions = await approveVerifiedBlockProject(page, project, archive);
    await page.waitForFunction(() => {
      const target = window.vm.editingTarget;
      const workspace = window.ScratchBlocks?.getMainWorkspace();
      const loaded = window.vm.runtime.targets.some((entry: any) => Object.values(entry.blocks?._blocks ?? {}).some((block: any) =>
        block.opcode.endsWith('__embeddedYaml')));
      return loaded && target && workspace && window.vm.runtime.targets.includes(target) &&
        target.blocks.getScripts().every((id: string) => workspace.getBlockById(id)) &&
        workspace.getTopBlocks(false).every((block: any) => target.blocks.getBlock(block.id));
    }, undefined, {timeout: 120_000, polling: 250});
    if (openingPage !== page) await openingPage.close();
    await previousPage.close();
    return permissions;
  } finally {
    openingPage.off('popup', resolvePopup);
  }
}

/** Select Stage and wait until its block workspace has replaced the previous target. */
export async function selectBlockEditorStage(page: Page): Promise<void> {
  await page.locator('[class*="stage-selector_stage-selector_"]').click(editorControlClick);
  await page.waitForFunction(() => {
    const stage = window.vm.runtime.getTargetForStage();
    const workspace = window.ScratchBlocks?.getMainWorkspace();
    return stage && window.vm.editingTarget?.id === stage.id && workspace &&
      stage.blocks.getScripts().every((id: string) => workspace.getBlockById(id));
  }, undefined, {timeout: 60_000, polling: 250});
}
