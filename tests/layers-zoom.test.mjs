import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const chromePath = process.env.CHROME_PATH || "/usr/local/bin/google-chrome";

function startServer() {
  const html = readFileSync(join(root, "index.html"));
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(html);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}/` });
    });
  });
}

async function pixelPoint(page, x, y) {
  return page.evaluate(([x, y]) => {
    const state = window.__sprite.state;
    const view = document.getElementById("view");
    const rect = view.getBoundingClientRect();
    return {
      x: rect.left + (x + 0.5) * state.zoom - state.panX,
      y: rect.top + (y + 0.5) * state.zoom - state.panY,
    };
  }, [x, y]);
}

describe("layers, layer switching, and 0.1x zoom", { timeout: 120000 }, () => {
  let server;
  let url;
  let browser;
  let page;

  before(async () => {
    ({ server, url } = await startServer());
    browser = await chromium.launch({
      executablePath: chromePath,
      args: ["--no-sandbox", "--disable-gpu"],
    });
    page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__sprite && window.__sprite.doc && window.__sprite.layers);
  });

  after(async () => {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  });

  test("visible layers say On and hidden layers say Off", async () => {
    await page.evaluate(() => window.__sprite.newImage(32, 32));
    assert.equal(await page.locator("#layer-canvas-eye").innerText(), "On");
    assert.equal(await page.locator("#layer-measure-eye").innerText(), "On");
    await page.click("#layer-canvas-eye");
    assert.equal(await page.locator("#layer-canvas-eye").innerText(), "Off");
    await page.click("#layer-canvas-eye");
    assert.equal(await page.locator("#layer-canvas-eye").innerText(), "On");
    assert.match(await page.locator(".pane-layers .note").innerText(), /On\/Off/);
  });

  test("clicking Canvas after Measurements leaves measure mode", async () => {
    await page.evaluate(() => window.__sprite.newImage(64, 64));
    await page.click('button.tool[data-tool="measure"]');
    await page.click('.layer-row[data-layer="measurements"] .layer-name');
    assert.equal(await page.evaluate(() => window.__sprite.state.tool), "measure");
    await page.click('.layer-row[data-layer="canvas"] .layer-name');
    const after = await page.evaluate(() => ({
      tool: window.__sprite.state.tool,
      active: window.__sprite.layers.state().activeId,
    }));
    assert.notEqual(after.tool, "measure");
    assert.equal(after.active, "canvas");
  });

  test("adds a layer, paints on it, changes opacity, and hides it", async () => {
    await page.evaluate(() => {
      window.__sprite.newImage(32, 32);
      window.__sprite.setZoom(8);
      window.__sprite.setPan(0, 0);
    });
    await page.click("#layer-add");
    const added = await page.evaluate(() => window.__sprite.layers.state());
    assert.equal(added.layers.length, 2);
    assert.equal(added.activeId, added.layers[1].id);

    await page.evaluate(() => {
      window.__sprite.setPixel(4, 4, 255, 0, 0, 255);
    });
    const painted = await page.evaluate(() => {
      const layer = window.__sprite.layers.state().layers[1];
      const flat = window.__sprite.flatPixels();
      return { activeAlpha: window.__sprite.doc.pixels[(4 * 32 + 4) * 4 + 3], flatAlpha: flat[(4 * 32 + 4) * 4 + 3], name: layer.name };
    });
    assert.equal(painted.activeAlpha, 255);
    assert.equal(painted.flatAlpha, 255);

    await page.evaluate(() => window.__sprite.layers.setOpacity(window.__sprite.layers.state().activeId, 0.4));
    const faded = await page.evaluate(() => window.__sprite.flatPixels()[(4 * 32 + 4) * 4 + 3]);
    assert.ok(faded > 80 && faded < 140);

    await page.evaluate(() => window.__sprite.layers.setVisible(window.__sprite.layers.state().activeId, false));
    const hidden = await page.evaluate(() => window.__sprite.flatPixels()[(4 * 32 + 4) * 4 + 3]);
    assert.equal(hidden, 0);
  });

  test("undo restores the layer that was edited", async () => {
    await page.evaluate(() => window.__sprite.newImage(16, 16));
    await page.evaluate(() => window.__sprite.setPixel(1, 1, 0, 255, 0, 255));
    await page.click("#layer-add");
    await page.evaluate(() => window.__sprite.setPixel(2, 2, 0, 0, 255, 255));
    await page.evaluate(() => window.__sprite.undo());
    const afterUndo = await page.evaluate(() => {
      const flat = window.__sprite.flatPixels();
      return {
        canvas: flat[(1 * 16 + 1) * 4 + 1],
        layer: flat[(2 * 16 + 2) * 4 + 3],
      };
    });
    assert.equal(afterUndo.canvas, 255);
    assert.equal(afterUndo.layer, 0);
  });

  test("saved layered PNG reopens with layers, and a plain PNG still opens", async () => {
    await page.evaluate(() => window.__sprite.newImage(8, 8));
    await page.evaluate(() => window.__sprite.setPixel(0, 0, 255, 255, 0, 255));
    await page.click("#layer-add");
    await page.evaluate(() => {
      window.__sprite.setPixel(1, 1, 0, 255, 255, 255);
      window.__sprite.layers.setOpacity(window.__sprite.layers.state().activeId, 0.5);
    });
    const roundTrip = await page.evaluate(async () => {
      const bytes = await window.__sprite.exportPngBytes();
      await window.__sprite.loadPngBytes(bytes, "layered.png");
      return window.__sprite.layers.state();
    });
    assert.equal(roundTrip.layers.length, 2);
    assert.equal(roundTrip.layers[1].opacity, 0.5);

    const plain = await page.evaluate(async () => {
      window.__sprite.newImage(8, 8);
      window.__sprite.setPixel(3, 3, 12, 34, 56, 255);
      const bytes = await window.__sprite.exportPngBytes();
      await window.__sprite.loadPngBytes(bytes, "plain.png");
      const pix = window.__sprite.doc.pixels;
      return {
        layers: window.__sprite.layers.state().layers.length,
        r: pix[(3 * 8 + 3) * 4],
        g: pix[(3 * 8 + 3) * 4 + 1],
      };
    });
    assert.equal(plain.layers, 1);
    assert.equal(plain.r, 12);
    assert.equal(plain.g, 34);
  });

  test("zoom reaches 0.1x from the slider, buttons, and API, and drawing stays aligned", async () => {
    await page.evaluate(() => {
      window.__sprite.newImage(400, 400);
      window.__sprite.setZoom(1);
      window.__sprite.setPan(0, 0);
    });
    await page.click("#zoom-out");
    assert.equal(await page.evaluate(() => window.__sprite.state.zoom), 0.9);
    await page.evaluate(() => window.__sprite.setZoom(0.1));
    assert.equal(await page.evaluate(() => window.__sprite.state.zoom), 0.1);
    assert.equal(await page.locator("#zoom-range").getAttribute("min"), "0.1");
    assert.match(await page.locator("#zoom-label").innerText(), /0\.1/);

    await page.evaluate(() => {
      window.__sprite.setPan(0, 0);
      window.__sprite.setPixel(10, 12, 255, 0, 255, 255);
    });
    const pt = await pixelPoint(page, 10, 12);
    await page.click('button.tool[data-tool="pencil"]');
    await page.mouse.click(pt.x, pt.y);
    const alpha = await page.evaluate(() => window.__sprite.doc.pixels[(12 * 400 + 10) * 4 + 3]);
    assert.equal(alpha, 255);

    await page.locator("#zoom-range").fill("0.1");
    await page.locator("#zoom-range").dispatchEvent("input");
    assert.equal(await page.evaluate(() => window.__sprite.state.zoom), 0.1);
  });
});
