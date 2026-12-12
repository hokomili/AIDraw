// The smoke check from the project guide, driven in the built app the way a person uses it.
// Each test is one step of that check. Run before a build goes to the user:
//   AIDRAW_E2E_LAUNCH_CONTEXT=unsandboxed-gui npm run test:smoke
import { expect, test } from '@playwright/test';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import type { ChildProcess } from 'node:child_process';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { HUMAN_ACTOR, readPixel, readTileAt, type Actor, type IllustrationDocument, type PathObject, type PixelDocument, type PixelSprite, type ShapeObject } from '@aidraw/core';
import UPNG from 'upng-js';
import { inspectPathNodes } from '../../src/common/path-nodes';
import { objectWorldBounds } from '../../src/common/selection-transform';
import {
  createPackagedE2eProfile,
  resolvePackagedE2eArtifact,
  spawnPackagedE2e,
  waitForPackagedE2eReady,
} from '../../scripts/packaged-e2e-runtime.mjs';
import { initializeDirectMcp, readMcpConnectionHandoff } from '../../scripts/mcp-direct-client.mjs';

const executable = resolvePackagedE2eArtifact().executable;
let app: ChildProcess | undefined;
let browser: Browser | undefined;
let profile: string | undefined;
let stderr: Buffer[] = [];
let lastWindow: Page | undefined;

// ---------------------------------------------------------------------------------------------
// Launching and quitting the app

const exited = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null;
async function waitForExit(child: ChildProcess, timeoutMs: number): Promise<void> {
  if (exited(child)) return;
  await new Promise<void>((resolveWait) => {
    const timer = setTimeout(resolveWait, timeoutMs);
    child.once('exit', () => { clearTimeout(timer); resolveWait(); });
  });
}

/** Quits the engine the way the Quit command does, so a later launch sees what was saved. */
async function quitApp(): Promise<void> {
  if (app && !exited(app) && profile) {
    const signal = spawnPackagedE2e(executable, [`--user-data-dir=${profile}`, '--quit-engine'], { stdio: 'ignore' });
    await waitForExit(signal, 5_000);
    await waitForExit(app, 15_000);
    if (!exited(app)) { app.kill(); await waitForExit(app, 5_000); }
  }
  if (browser?.isConnected()) await browser.close().catch(() => undefined);
  app = undefined; browser = undefined; stderr = [];
}

test.afterEach(async () => {
  // Keep a picture of where each test ended, for a quick human look: test-results/playwright/<test>/final-state.png.
  if (lastWindow && !lastWindow.isClosed()) await lastWindow.screenshot({ path: test.info().outputPath('final-state.png') }).catch(() => undefined);
  lastWindow = undefined;
  await quitApp();
  if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  profile = undefined;
});

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolveListen, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolveListen); });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Could not reserve a DevTools port.');
  await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  return address.port;
}

/** Starts the engine with a throwaway profile (reused if the test already made one). */
async function startEngine(args: string[] = []): Promise<void> {
  profile ??= await createPackagedE2eProfile(process.cwd(), 'smoke');
  const port = await freePort();
  stderr = [];
  const child = spawnPackagedE2e(executable, [`--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1', `--user-data-dir=${profile}`, ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
  app = child;
  child.stderr?.on('data', (chunk: Buffer) => stderr.push(chunk));
  browser = await waitForPackagedE2eReady({
    child,
    label: 'The AIDraw DevTools endpoint',
    stderr: () => Buffer.concat(stderr).toString('utf8'),
    attempt: async () => { try { return await chromium.connectOverCDP(`http://127.0.0.1:${port}`); } catch { return undefined; } },
  });
}

async function editorWindow(): Promise<Page> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const page = browser?.contexts()[0]?.pages().find((candidate) => candidate.url().startsWith('aidraw://app/'));
    if (page) { await page.waitForLoadState('domcontentloaded'); lastWindow = page; return page; }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
  }
  throw new Error(`The AIDraw editor window did not open. ${Buffer.concat(stderr).toString('utf8')}`);
}

async function launch(args: string[] = []): Promise<Page> {
  await startEngine(args);
  return editorWindow();
}

// ---------------------------------------------------------------------------------------------
// An agent talking to the engine over MCP

interface Channel { url: string; headers: Record<string, string>; next: number }
interface Agent extends Channel { actor: Actor }

async function callTool(channel: Channel, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = await fetch(channel.url, { method: 'POST', headers: channel.headers, body: JSON.stringify({ jsonrpc: '2.0', id: channel.next++, method: 'tools/call', params: { name, arguments: args } }) });
  const text = (await response.text()).trim();
  const body = text.startsWith('{') ? text : text.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).at(-1) ?? '{}';
  const payload = JSON.parse(body) as { result?: { content?: Array<{ type: string; text?: string }>; isError?: boolean }; error?: unknown };
  const result = payload.result?.content?.find((entry) => entry.type === 'text')?.text;
  if (!response.ok || payload.error || !result || payload.result?.isError) throw new Error(`${name} failed: ${result ?? JSON.stringify(payload.error ?? payload)}`);
  return JSON.parse(result) as Record<string, unknown>;
}

async function connectAgent(credentials: { url: string; token: string }, documentId: string): Promise<Agent> {
  const { headers } = await initializeDirectMcp(credentials, { clientInfo: { name: 'aidraw-smoke', version: '1.0' } });
  const channel: Channel = { url: credentials.url, headers, next: 2 };
  const joined = await callTool(channel, 'session_manage', { action: 'join', name: 'Smoke agent', documentId });
  return Object.assign(channel, { actor: joined.actor as Actor });
}

async function editorAgent(page: Page, documentId: string): Promise<Agent> {
  let credentials: { url?: string; token?: string } = {};
  await expect.poll(async () => { credentials = await page.evaluate(async () => window.aidraw.getMcpConnection()); return Boolean(credentials.url && credentials.token); }).toBe(true);
  return connectAgent({ url: credentials.url!, token: credentials.token! }, documentId);
}

/** Waits for a file job, approving it in the editor's Activity panel as a person would. */
async function completeJob(channel: Channel, job: Record<string, unknown>, page?: Page): Promise<void> {
  if (job.status === 'waiting-for-user' && page) {
    await page.getByRole('tab', { name: 'Activity', exact: true }).click();
    const allowOnce = page.getByRole('button', { name: 'Allow once', exact: true });
    await page.locator('.approval-card').filter({ has: allowOnce }).first().getByRole('button', { name: 'Allow once', exact: true }).click();
  }
  const done = await callTool(channel, 'job_manage', { action: 'wait', jobId: job.jobId, timeoutMs: 15_000 });
  expect(done.status).toBe('completed');
}

// ---------------------------------------------------------------------------------------------
// Illustration canvas

interface Artboard {
  canvas: Locator;
  snapshot(): Promise<IllustrationDocument>;
  /** Screen position of an artboard coordinate. */
  point(x: number, y: number): Promise<{ x: number; y: number }>;
  /** RGBA of the canvas pixel at an artboard coordinate. */
  sample(x: number, y: number): Promise<number[]>;
  /** Keeps a copy of the canvas pixels for changedNear. */
  remember(): Promise<void>;
  /** Whether any canvas pixel within `radius` screen pixels of an artboard coordinate differs from the kept copy. */
  changedNear(x: number, y: number, radius?: number): Promise<boolean>;
}

function artboard(page: Page, canvas: Locator, documentId: string, width: number, height: number): Artboard {
  const bounds = async () => {
    const box = await canvas.boundingBox();
    if (!box) throw new Error('The canvas is not on screen.');
    return box;
  };
  const point = async (x: number, y: number) => {
    const box = await bounds();
    const scale = Math.min((box.width - 128) / width, (box.height - 112) / height);
    return { x: box.x + (box.width - width * scale) / 2 + x * scale, y: box.y + (box.height - height * scale) / 2 + y * scale };
  };
  const probe = async (x: number, y: number) => {
    const box = await bounds();
    const at = await point(x, y);
    return { x: at.x - box.x, y: at.y - box.y, cssWidth: box.width };
  };
  return {
    canvas,
    point,
    async snapshot() {
      const current = await page.evaluate(async () => (await window.aidraw.bootstrap()).activeDocument);
      if (!current || current.kind !== 'illustration' || current.id !== documentId) throw new Error('The test document is no longer active.');
      return current;
    },
    async sample(x, y) {
      return canvas.evaluate((element, at) => {
        const surface = element as HTMLCanvasElement;
        const ratio = surface.width / at.cssWidth;
        return Array.from(surface.getContext('2d')!.getImageData(Math.floor(at.x * ratio), Math.floor(at.y * ratio), 1, 1).data);
      }, await probe(x, y));
    },
    async remember() {
      await canvas.evaluate((element) => {
        const surface = element as HTMLCanvasElement;
        (window as unknown as { smokeBaseline?: ImageData }).smokeBaseline = surface.getContext('2d')!.getImageData(0, 0, surface.width, surface.height);
      });
    },
    async changedNear(x, y, radius = 4) {
      return canvas.evaluate((element, at) => {
        const surface = element as HTMLCanvasElement;
        const baseline = (window as unknown as { smokeBaseline?: ImageData }).smokeBaseline;
        if (!baseline) throw new Error('Call remember() first.');
        const ratio = surface.width / at.cssWidth;
        const cx = Math.round(at.x * ratio), cy = Math.round(at.y * ratio), r = Math.max(1, Math.round(at.radius * ratio));
        const current = surface.getContext('2d')!.getImageData(0, 0, surface.width, surface.height);
        for (let py = Math.max(0, cy - r); py <= Math.min(surface.height - 1, cy + r); py += 1) {
          for (let px = Math.max(0, cx - r); px <= Math.min(surface.width - 1, cx + r); px += 1) {
            const offset = (py * surface.width + px) * 4;
            for (let channel = 0; channel < 4; channel += 1) if (current.data[offset + channel] !== baseline.data[offset + channel]) return true;
          }
        }
        return false;
      }, { ...await probe(x, y), radius });
    },
  };
}

async function newIllustration(page: Page, name: string): Promise<Artboard> {
  const created = await page.evaluate(async (title) => window.aidraw.newDocument({ kind: 'illustration', name: title, width: 320, height: 240 }), name);
  const id = created.activeDocument?.id;
  if (!id) throw new Error('The new illustration did not open.');
  const canvas = page.getByRole('application', { name: `Illustration canvas for ${name}` });
  await expect(canvas).toBeVisible();
  return artboard(page, canvas, id, 320, 240);
}

const shapes = (document: IllustrationDocument) => Object.values(document.objects).filter((object): object is ShapeObject => object.type === 'shape');
const paths = (document: IllustrationDocument) => Object.values(document.objects).filter((object): object is PathObject => object.type === 'path');
const paintStrokes = (document: IllustrationDocument) => {
  const layer = Object.values(document.layers).find((entry) => entry.type === 'paint');
  return layer?.type === 'paint' ? layer.strokes.length : -1;
};

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, release = true): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  if (release) await page.mouse.up();
}

const undo = (page: Page) => page.getByRole('button', { name: 'Undo my action', exact: true }).click();
const redo = (page: Page) => page.getByRole('button', { name: 'Redo my action', exact: true }).click();

function expectNear(actual: number, expected: number, tolerance = 3): void {
  expect(Math.abs(actual - expected), `${actual} should be within ${tolerance} of ${expected}`).toBeLessThanOrEqual(tolerance);
}

// ---------------------------------------------------------------------------------------------
// Pixel sprites

async function activeSprite(page: Page): Promise<{ document: PixelDocument; sprite: PixelSprite }> {
  const document = await page.evaluate(async () => (await window.aidraw.bootstrap()).activeDocument);
  if (!document || document.kind !== 'pixel') throw new Error('The active document is not pixel art.');
  const sprite = document.pixelAssets[document.activeAssetId];
  if (sprite?.type !== 'sprite') throw new Error('The active pixel asset is not a sprite.');
  return { document, sprite };
}

/** Every non-transparent pixel in a frame, across its cels. */
function paintedPixels(sprite: PixelSprite, frameId: string): Array<{ x: number; y: number; index: number }> {
  const result: Array<{ x: number; y: number; index: number }> = [];
  for (const cel of Object.values(sprite.cels).filter((entry) => entry.frameId === frameId)) {
    for (let y = 0; y < sprite.height; y += 1) {
      for (let x = 0; x < sprite.width; x += 1) {
        const index = readPixel(cel, x, y);
        if (index !== 0) result.push({ x, y, index });
      }
    }
  }
  return result;
}

async function drawWithPencil(page: Page): Promise<void> {
  const canvas = page.getByRole('application', { name: /Pixel-art canvas/ });
  await expect(canvas).toBeVisible();
  await page.getByTitle('Pixel-perfect pencil').click();
  const box = await canvas.boundingBox();
  if (!box) throw new Error('The pixel canvas is not on screen.');
  await drag(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, { x: box.x + box.width / 2 + 18, y: box.y + box.height / 2 + 18 });
}

function decodePng(bytes: Buffer): { width: number; height: number; rgba: Uint8Array } {
  const image = UPNG.decode(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  return { width: image.width, height: image.height, rgba: new Uint8Array(UPNG.toRGBA8(image)[0]) };
}

// ---------------------------------------------------------------------------------------------

test.describe('smoke', () => {
  test('rectangle: the preview follows the pointer, the result matches it, and Undo removes it', async () => {
    const page = await launch();
    const art = await newIllustration(page, 'Smoke rectangle');
    await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
    await art.remember();
    await drag(page, await art.point(60, 50), await art.point(200, 150), false);
    // Mid-drag, the preview fills the dragged box and leaves the artboard's top-left corner alone.
    await expect.poll(() => art.changedNear(130, 100)).toBe(true);
    expect(await art.changedNear(20, 20)).toBe(false);
    await page.mouse.up();
    await expect.poll(async () => shapes(await art.snapshot()).length).toBe(1);
    const [rectangle] = shapes(await art.snapshot());
    expect(rectangle.shape).toBe('rectangle');
    expectNear(rectangle.transform.x, 60); expectNear(rectangle.transform.y, 50);
    expectNear(rectangle.width, 140); expectNear(rectangle.height, 100);
    await undo(page);
    await expect.poll(async () => shapes(await art.snapshot()).length).toBe(0);
  });

  for (const kind of ['ellipse', 'line', 'arrow'] as const) {
    test(`${kind}: the preview follows the pointer and the result matches it`, async () => {
      const page = await launch();
      const art = await newIllustration(page, `Smoke ${kind}`);
      await page.getByRole('button', { name: kind === 'ellipse' ? 'Ellipse' : 'Line / arrow', exact: true }).click();
      await art.remember();
      // Holding Option (Alt) while dragging the line tool draws an arrow.
      if (kind === 'arrow') await page.keyboard.down('Alt');
      try {
        await drag(page, await art.point(80, 60), await art.point(220, 170), false);
        await expect.poll(() => art.changedNear(150, 115)).toBe(true);
        expect(await art.changedNear(20, 20)).toBe(false);
        await page.mouse.up();
      } finally {
        if (kind === 'arrow') await page.keyboard.up('Alt');
      }
      await expect.poll(async () => shapes(await art.snapshot()).length).toBe(1);
      const [shape] = shapes(await art.snapshot());
      expect(shape.shape).toBe(kind);
      expectNear(shape.transform.x, 80); expectNear(shape.transform.y, 60);
      expectNear(shape.width, 140); expectNear(shape.height, 110);
    });
  }

  test('Bézier: place anchors, finish the path, drag an anchor and a handle, then Undo and Redo', async () => {
    const page = await launch();
    const art = await newIllustration(page, 'Smoke curve');
    await page.getByRole('button', { name: 'Bézier path', exact: true }).click();
    for (const [x, y] of [[60, 170], [160, 70], [260, 170]] as const) {
      const at = await art.point(x, y);
      await page.mouse.click(at.x, at.y);
    }
    await page.getByRole('button', { name: 'Finish path', exact: true }).click();
    await expect.poll(async () => paths(await art.snapshot()).length).toBe(1);
    const path = async () => paths(await art.snapshot())[0];
    const world = (owner: PathObject, at: { x: number; y: number }) => ({ x: owner.transform.x + at.x, y: owner.transform.y + at.y });
    const created = await path();
    expect(inspectPathNodes(created.pathData)).toHaveLength(3);
    // Finishing switches to anchor editing: drag the middle anchor, then its outgoing handle.
    const anchor = world(created, inspectPathNodes(created.pathData)[1].anchor);
    await drag(page, await art.point(anchor.x, anchor.y), await art.point(anchor.x + 20, anchor.y - 15));
    await expect.poll(async () => (await path()).pathData).not.toBe(created.pathData);
    const anchorMoved = await path();
    const movedAnchor = world(anchorMoved, inspectPathNodes(anchorMoved.pathData)[1].anchor);
    expectNear(movedAnchor.x, anchor.x + 20); expectNear(movedAnchor.y, anchor.y - 15);
    const handle = world(anchorMoved, inspectPathNodes(anchorMoved.pathData)[1].handleOut);
    await drag(page, await art.point(handle.x, handle.y), await art.point(handle.x + 25, handle.y + 25));
    await expect.poll(async () => (await path()).pathData).not.toBe(anchorMoved.pathData);
    const handleMoved = await path();
    const movedHandle = world(handleMoved, inspectPathNodes(handleMoved.pathData)[1].handleOut);
    expectNear(movedHandle.x, handle.x + 25); expectNear(movedHandle.y, handle.y + 25);
    await undo(page);
    await expect.poll(async () => (await path()).pathData).toBe(anchorMoved.pathData);
    await undo(page);
    await expect.poll(async () => (await path()).pathData).toBe(created.pathData);
    await redo(page);
    await expect.poll(async () => (await path()).pathData).toBe(anchorMoved.pathData);
  });

  test('selection: move, resize and rotate a shape with its handles, then Undo each step', async () => {
    const page = await launch();
    const art = await newIllustration(page, 'Smoke transform');
    await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
    await drag(page, await art.point(60, 50), await art.point(160, 130));
    await expect.poll(async () => shapes(await art.snapshot()).length).toBe(1);
    const shape = async () => shapes(await art.snapshot())[0];
    const created = await shape();
    // A new shape is left selected with the Select tool, so dragging it moves it.
    await drag(page, await art.point(110, 90), await art.point(140, 110));
    await expect.poll(async () => (await shape()).transform.x).not.toBe(created.transform.x);
    const moved = await shape();
    expectNear(moved.transform.x, created.transform.x + 30); expectNear(moved.transform.y, created.transform.y + 20);
    // Bottom-right corner handle: drag it outwards; the top-left corner stays put.
    const box = objectWorldBounds(moved);
    await drag(page, await art.point(box.x + box.width, box.y + box.height), await art.point(box.x + box.width + 40, box.y + box.height + 30));
    await expect.poll(async () => objectWorldBounds(await shape()).width).toBeGreaterThan(box.width + 20);
    const resized = await shape();
    const resizedBox = objectWorldBounds(resized);
    expectNear(resizedBox.width, box.width + 40, 4); expectNear(resizedBox.height, box.height + 30, 4);
    expectNear(resizedBox.x, box.x); expectNear(resizedBox.y, box.y);
    // Rotation handle: 28 screen pixels above the top centre. Dragging it to the right of the centre is a quarter turn.
    const top = await art.point(resizedBox.x + resizedBox.width / 2, resizedBox.y);
    const centre = await art.point(resizedBox.x + resizedBox.width / 2, resizedBox.y + resizedBox.height / 2);
    await drag(page, { x: top.x, y: top.y - 28 }, { x: centre.x + 150, y: centre.y });
    await expect.poll(async () => (await shape()).transform.rotation).not.toBe(resized.transform.rotation);
    const rotatedBox = objectWorldBounds(await shape());
    expectNear(rotatedBox.width, resizedBox.height, 4); expectNear(rotatedBox.height, resizedBox.width, 4);
    for (const expected of [resized, moved, created]) {
      await undo(page);
      await expect.poll(async () => {
        const current = await shape();
        return { transform: current.transform, width: current.width, height: current.height };
      }).toEqual({ transform: expected.transform, width: expected.width, height: expected.height });
    }
  });

  test('layers: add vector, paint and group layers; drawing on a paint layer explains how to continue', async () => {
    const page = await launch();
    const art = await newIllustration(page, 'Smoke layers');
    await page.getByRole('tab', { name: 'Layers', exact: true }).click();
    const panelActions = page.locator('.illustration-layer-add-actions');
    const initial = await art.snapshot();
    for (const label of ['Add vector layer', 'Add paint layer', '+ Group']) {
      const count = (await art.snapshot()).layerIds.length;
      await panelActions.getByRole('button', { name: label, exact: true }).click();
      await expect.poll(async () => (await art.snapshot()).layerIds.length).toBe(count + 1);
    }
    const added = Object.values((await art.snapshot()).layers).filter((layer) => !initial.layerIds.includes(layer.id));
    expect(added.map((layer) => layer.type).sort()).toEqual(['group', 'paint', 'vector']);

    await page.locator('.layer-row').filter({ hasText: 'Paint 1' }).locator('.layer-main').click();
    await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
    await expect(page.getByText('Choose or add an unlocked vector layer.')).toBeVisible();
    await drag(page, await art.point(60, 50), await art.point(200, 150));
    await expect(page.getByText('Select a visible, unlocked vector layer in Layers')).toBeVisible();
    expect(shapes(await art.snapshot())).toHaveLength(0);
    // The message's advice works: add a vector layer from above the canvas and draw again.
    const before = (await art.snapshot()).layerIds;
    await page.locator('.illustration-workflow-controls').getByRole('button', { name: 'Add vector layer', exact: true }).click();
    await expect.poll(async () => (await art.snapshot()).layerIds.length).toBe(before.length + 1);
    const target = (await art.snapshot()).layerIds.find((id) => !before.includes(id));
    await drag(page, await art.point(60, 50), await art.point(200, 150));
    await expect.poll(async () => shapes(await art.snapshot()).length).toBe(1);
    expect(shapes(await art.snapshot())[0].layerId).toBe(target);
  });

  test('paint layer: paint and erase with the pointer, then Undo the erase', async () => {
    const page = await launch();
    const art = await newIllustration(page, 'Smoke paint');
    const blank = await art.sample(160, 100);
    await page.getByRole('button', { name: 'Raster brush', exact: true }).click();
    await drag(page, await art.point(80, 100), await art.point(240, 100));
    await expect.poll(async () => paintStrokes(await art.snapshot())).toBe(1);
    await expect.poll(() => art.sample(160, 100)).not.toEqual(blank);
    const painted = await art.sample(160, 100);
    await page.getByRole('button', { name: 'Eraser', exact: true }).click();
    await drag(page, await art.point(160, 60), await art.point(160, 140));
    await expect.poll(async () => paintStrokes(await art.snapshot())).toBe(2);
    await expect.poll(() => art.sample(160, 100)).toEqual(blank);
    await undo(page);
    await expect.poll(async () => paintStrokes(await art.snapshot())).toBe(1);
    await expect.poll(() => art.sample(160, 100)).toEqual(painted);
  });

  test('pixel sprite: draw pixels, add a frame, play the animation and change a palette colour', async () => {
    const page = await launch();
    await page.getByTitle('New document').click();
    const dialog = page.getByRole('dialog', { name: 'New document' });
    await dialog.getByRole('radio', { name: /Pixel Sprite/ }).click();
    await dialog.getByRole('button', { name: 'Create Pixel Sprite' }).click();
    await drawWithPencil(page);
    await expect.poll(async () => { const { sprite } = await activeSprite(page); return paintedPixels(sprite, sprite.frameIds[0]).length; }).toBeGreaterThan(0);

    await page.getByRole('button', { name: 'Add frame', exact: true }).click();
    await expect.poll(async () => (await activeSprite(page)).sprite.frameIds.length).toBe(2);
    await page.getByRole('button', { name: 'Play animation', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Pause animation', exact: true })).toBeVisible();
    // While playing, the current frame in the frame strip keeps changing.
    const shown = await page.evaluate(async () => {
      const seen = new Set<string>();
      const end = performance.now() + 1_500;
      while (performance.now() < end) {
        const current = document.querySelector('button[aria-current="true"][aria-label^="Frame "]');
        if (current) seen.add((current.getAttribute('aria-label') ?? '').split(',')[0]);
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
      }
      return [...seen];
    });
    expect(shown.length).toBeGreaterThan(1);
    await page.getByRole('button', { name: 'Pause animation', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Play animation', exact: true })).toBeVisible();

    await page.getByLabel(/^Palette index 2\b/).first().click();
    await page.getByLabel(/^Edit selected palette color for index 2\b/).fill('#2a9d8f');
    await expect.poll(async () => (await activeSprite(page)).document.palette[2]?.color.toLowerCase().slice(0, 7)).toBe('#2a9d8f');
  });

  test('find a command, create a map, paint a starter tile and undo both edits', async () => {
    const page = await launch();
    const command = async (name: string) => {
      await page.getByRole('button', { name: 'Find a command' }).waitFor();
      await page.keyboard.press('ControlOrMeta+k');
      const field = page.getByRole('combobox', { name: 'Search tools and commands' });
      await field.fill(name);
      await field.press('Enter');
      await expect(field).toBeHidden();
    };
    await command('Dark theme');
    await expect.poll(() => page.evaluate(() => document.documentElement.style.colorScheme)).toBe('dark');
    await command('New Pixel Tilemap');
    await page.getByRole('button', { name: 'Create Pixel Tilemap' }).click();
    const add = page.getByRole('button', { name: 'Add starter tiles' });
    await add.click();
    const samples = page.getByRole('group', { name: 'Tile samples' });
    await expect(samples.getByRole('button')).toHaveCount(4);
    const water = samples.getByRole('button', { name: 'Use tile 1', exact: true });
    await water.click();
    await expect(water).toHaveAttribute('aria-pressed', 'true');
    const canvas = page.getByRole('application', { name: /Pixel-art canvas/ });
    const activeMap = async () => {
      const doc = await page.evaluate(async () => (await window.aidraw.bootstrap()).activeDocument);
      if (doc?.kind !== 'pixel') throw new Error('Expected the new map document.');
      const map = doc.pixelAssets[doc.activeAssetId];
      if (map.type !== 'tilemap') throw new Error('Starter tiles must preserve the active map.');
      return map;
    };
    // For an even grid the canvas midpoint is a corner shared by four cells.
    const { width, height } = await activeMap();
    const x = Math.floor(width / 2), y = Math.floor(height / 2);
    const centerTile = async () => {
      const map = await activeMap();
      return readTileAt(map.layers[map.layerIds[0]].chunks ?? {}, x, y);
    };
    const box = await canvas.boundingBox();
    if (!box) throw new Error('The new map canvas is not on screen.');
    const scale = Math.max(1, Math.floor(Math.min((box.width - 120) / width, (box.height - 100) / height)));
    await canvas.click({ position: {
      x: Math.round((box.width - width * scale) / 2) + (x + 0.5) * scale,
      y: Math.round((box.height - height * scale) / 2) + (y + 0.5) * scale,
    } });
    await expect.poll(centerTile).toBe(2);
    await undo(page);
    await expect.poll(centerTile).toBe(0);
    await undo(page);
    await expect(add).toBeVisible();
    await expect(samples).toHaveCount(0);
  });

  test('tile map: paint a tile with the pencil and paint Wang terrain', async () => {
    const page = await launch();
    await page.evaluate(async () => window.aidraw.newDocument({ kind: 'project', name: 'Smoke map', width: 64, height: 64 }));
    await page.getByRole('tab', { name: 'Assets', exact: true }).click();
    const assets = page.locator('.assets-panel');
    await assets.getByRole('button', { name: 'Tileset', exact: true }).click();
    await expect(assets.locator('.pixel-asset-list button').filter({ hasText: 'Tileset 1' })).toBeVisible();
    await assets.getByRole('button', { name: 'Map', exact: true }).click();
    await assets.locator('.pixel-asset-list button').filter({ hasText: 'Map 1' }).click();
    const current = async () => {
      const document = await page.evaluate(async () => (await window.aidraw.bootstrap()).activeDocument);
      if (!document || document.kind !== 'pixel') throw new Error('The active document is not a pixel project.');
      const map = document.pixelAssets[document.activeAssetId];
      if (map?.type !== 'tilemap') throw new Error('The active asset is not a map.');
      return { document, map };
    };
    await expect.poll(async () => (await current()).map.tilesetIds.length).toBe(1);
    const cell = async (x: number, y: number) => {
      const box = await page.getByRole('application', { name: /Pixel-art canvas/ }).boundingBox();
      if (!box) throw new Error('The map canvas is not on screen.');
      const { map } = await current();
      const scale = Math.max(1, Math.floor(Math.min((box.width - 120) / map.width, (box.height - 100) / map.height)));
      return { x: box.x + Math.round((box.width - map.width * scale) / 2) + (x + 0.5) * scale, y: box.y + Math.round((box.height - map.height * scale) / 2) + (y + 0.5) * scale };
    };
    const tileAt = async (x: number, y: number) => {
      const { map } = await current();
      return readTileAt(map.layers[map.layerIds[0]].chunks ?? {}, x, y);
    };

    await page.getByRole('button', { name: 'Pixel-perfect pencil', exact: true }).click();
    const pencilAt = await cell(2, 2);
    await page.mouse.click(pencilAt.x, pencilAt.y);
    await expect.poll(() => tileAt(2, 2)).toBe(1);

    // Setup, not the step under test: a complete corner terrain, the usual kind from Tiled. Tile t has
    // grass on the corners given by its bits: 1 top-right, 2 bottom-right, 4 bottom-left, 8 top-left.
    const { document, map } = await current();
    const tileset = document.pixelAssets[map.tilesetIds[0]];
    if (tileset?.type !== 'tileset') throw new Error('The map has no tileset.');
    type WangId = [number, number, number, number, number, number, number, number];
    const corners = (bits: number): WangId => [0, bits & 1 ? 1 : 0, 0, bits & 2 ? 1 : 0, 0, bits & 4 ? 1 : 0, 0, bits & 8 ? 1 : 0];
    const withTerrain = { ...tileset, wangSets: [{
      id: 'smoke-terrain', name: 'Ground', type: 'corner' as const,
      colors: [{ id: 1, name: 'Grass', color: '#3fa34d', tileId: 15, probability: 1 }],
      tiles: Array.from({ length: 15 }, (_, index) => ({ tileId: index + 1, wangId: corners(index + 1) })),
    }] };
    const seeded = await page.evaluate(async ({ documentId, asset, actor }) => window.aidraw.applyTransaction({
      id: 'tx-smoke-terrain', clientOperationId: 'smoke-terrain', documentId, actor, label: 'Add smoke terrain', createdAt: new Date().toISOString(),
      operations: [{ kind: 'pixel.asset.replace', asset, expectedRevision: asset.revision }], playback: { mode: 'instant', speed: 1 },
    }), { documentId: document.id, asset: withTerrain, actor: HUMAN_ACTOR });
    expect(seeded.status).toBe('committed');

    // Paint terrain on an empty cell: it and its edges get terrain tiles from the set.
    const around = async (x: number, y: number) => {
      const tiles: number[] = [];
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) tiles.push(await tileAt(x + dx, y + dy));
      return tiles;
    };
    await page.getByRole('button', { name: 'Wang terrain', exact: true }).click();
    expect(await around(8, 8)).toEqual(Array(9).fill(0));
    const terrainAt = await cell(8, 8);
    await page.mouse.click(terrainAt.x, terrainAt.y);
    // Rows top to bottom. The painted cell is all grass (15); each neighbour gets the corners it shares.
    await expect.poll(() => around(8, 8)).toEqual([2, 6, 4, 3, 15, 12, 1, 9, 8].map((tile) => tileset.firstGid + tile));
  });

  test('save, export a PNG and a sprite sheet, quit, and reopen with everything still there', async () => {
    test.setTimeout(120_000);
    profile = await createPackagedE2eProfile(process.cwd(), 'smoke');
    const folder = join(profile, 'documents');
    await mkdir(folder);
    const page = await launch();
    await page.evaluate(async () => window.aidraw.newDocument({ kind: 'sprite', name: 'Smoke sprite', width: 16, height: 16 }));
    await drawWithPencil(page);
    await page.getByRole('button', { name: 'Add frame', exact: true }).click();
    await expect.poll(async () => (await activeSprite(page)).sprite.frameIds.length).toBe(2);
    const saved = await activeSprite(page);
    const painted = paintedPixels(saved.sprite, saved.sprite.frameIds[0]);
    expect(painted.length).toBeGreaterThan(0);

    const agent = await editorAgent(page, saved.document.id);
    const file = join(folder, 'smoke-sprite.aidraw'), png = join(folder, 'smoke-sprite.png'), sheet = join(folder, 'smoke-sheet.png');
    await completeJob(agent, await callTool(agent, 'document_manage', { action: 'save-as', documentId: saved.document.id, path: file }), page);
    await completeJob(agent, await callTool(agent, 'document_export', { documentId: saved.document.id, path: png, format: 'png' }), page);
    await completeJob(agent, await callTool(agent, 'document_export', { documentId: saved.document.id, path: sheet, format: 'sprite-sheet' }), page);

    // Open the exported PNG: the drawn pixels are there and opaque.
    const image = decodePng(await readFile(png));
    expect([image.width, image.height]).toEqual([16, 16]);
    for (const { x, y } of painted) expect(image.rgba[(y * image.width + x) * 4 + 3]).toBeGreaterThan(0);
    const sheetImage = decodePng(await readFile(sheet));
    expect(sheetImage.width * sheetImage.height).toBeGreaterThanOrEqual(2 * 16 * 16);

    await quitApp();
    const reopened = await launch();
    const second = await editorAgent(reopened, (await reopened.evaluate(async () => (await window.aidraw.bootstrap()).activeDocumentId)) ?? '');
    await completeJob(second, await callTool(second, 'document_manage', { action: 'open', path: file }), reopened);
    await expect.poll(async () => (await reopened.evaluate(async () => (await window.aidraw.bootstrap()).activeDocument))?.name).toBe('Smoke sprite');
    const restored = await activeSprite(reopened);
    expect(restored.sprite.frameIds).toHaveLength(2);
    expect(paintedPixels(restored.sprite, restored.sprite.frameIds[0])).toEqual(painted);
  });

  test('agent: works with no window open, then a human gesture holds off its edit', async () => {
    test.setTimeout(90_000);
    profile = await createPackagedE2eProfile(process.cwd(), 'smoke');
    const connectionFile = join(profile, 'mcp-connection.json');
    await startEngine(['--headless', `--write-mcp-connection=${connectionFile}`]);
    let credentials: { url: string; token: string; activeDocumentId?: string } | undefined;
    await expect.poll(async () => {
      credentials = await readMcpConnectionHandoff(connectionFile).catch(() => undefined);
      return Boolean(credentials?.activeDocumentId);
    }, { timeout: 15_000 }).toBe(true);
    expect(browser?.contexts()[0]?.pages().some((candidate) => candidate.url().startsWith('aidraw://app/'))).toBe(false);
    const documentId = credentials!.activeDocumentId!;
    const agent = await connectAgent(credentials!, documentId);

    // Observe, edit, and see the edit.
    const observed = (await callTool(agent, 'canvas_observe', { documentId })).document as IllustrationDocument;
    expect(observed.kind).toBe('illustration');
    const layer = Object.values(observed.layers).find((entry) => entry.type === 'vector' && entry.visible && !entry.locked);
    if (!layer) throw new Error('The starting document has no editable vector layer.');
    const timestamp = new Date().toISOString();
    const box: ShapeObject = {
      id: 'smoke-agent-box', name: 'Agent box', layerId: layer.id, revision: 0, createdAt: timestamp, updatedAt: timestamp, createdBy: agent.actor.id,
      visible: true, locked: false, opacity: 1, blendMode: 'normal', transform: { x: 400, y: 300, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0 },
      type: 'shape', shape: 'rectangle', width: 400, height: 300, fill: { kind: 'solid', color: '#2a9d8f' },
      stroke: { paint: { kind: 'none' }, width: 1, opacity: 1, lineCap: 'round', lineJoin: 'round', dash: [] },
    };
    const applied = await callTool(agent, 'canvas_apply', { documentId, clientOperationId: 'smoke-agent-box', label: 'Agent adds a box', operations: [{ kind: 'illustration.object.add', object: box }], playback: { mode: 'instant', speed: 1 } });
    expect(applied.status).toBe('committed');
    const after = (await callTool(agent, 'canvas_observe', { documentId })).document as IllustrationDocument;
    expect(after.objects[box.id]).toMatchObject({ width: 400, height: 300 });

    // Open the window: the person sees the agent's box and starts dragging it. The agent's delete is refused.
    const show = spawnPackagedE2e(executable, [`--user-data-dir=${profile}`, '--show'], { stdio: 'ignore' });
    await waitForExit(show, 10_000);
    const page = await editorWindow();
    const canvas = page.getByRole('application', { name: `Illustration canvas for ${after.name}` });
    await expect(canvas).toBeVisible();
    const art = artboard(page, canvas, documentId, after.artboard.width, after.artboard.height);
    await expect.poll(async () => Boolean((await art.snapshot()).objects[box.id])).toBe(true);
    await canvas.press('v');
    const centre = await art.point(600, 450);
    await page.mouse.move(centre.x, centre.y);
    await page.mouse.down();
    try {
      await expect.poll(async () => {
        const inspected = await callTool(agent, 'session_manage', { action: 'inspect', documentId });
        const occupancy = (inspected.workspace as { humanOccupancy?: { active?: boolean; locks?: Array<{ objectIds?: string[] }> } } | undefined)?.humanOccupancy;
        return occupancy?.active === true && Boolean(occupancy.locks?.some((lock) => lock.objectIds?.includes(box.id)));
      }).toBe(true);
      await page.mouse.move(centre.x + 40, centre.y + 30, { steps: 6 });
      const refused = await callTool(agent, 'canvas_apply', { documentId, clientOperationId: 'smoke-agent-delete', label: 'Agent deletes the box', operations: [{ kind: 'illustration.object.delete', objectId: box.id, expectedRevision: box.revision }], playback: { mode: 'instant', speed: 1 } });
      expect(refused.status).toBe('locked');
    } finally {
      await page.mouse.up();
    }
    await expect.poll(async () => (await art.snapshot()).objects[box.id]?.transform.x ?? 0).toBeGreaterThan(box.transform.x);
  });
});
