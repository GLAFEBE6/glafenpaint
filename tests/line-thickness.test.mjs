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

async function paintedCount(page) {
  return page.evaluate(() => {
    const pix = window.__sprite.doc.pixels;
    let n = 0;
    for (let i = 3; i < pix.length; i += 4) if (pix[i]) n++;
    return n;
  });
}

async function alphaAt(page, x, y) {
  return page.evaluate(([x, y]) => {
    const doc = window.__sprite.doc;
    return doc.pixels[(y * doc.width + x) * 4 + 3];
  }, [x, y]);
}

async function resetImage(page) {
  await page.evaluate(() => {
    window.__sprite.newImage(256, 256);
    window.__sprite.setZoom(4);
    window.__sprite.setPan(0, 0);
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

async function drag(page, x0, y0, x1, y1) {
  const a = await pixelPoint(page, x0, y0);
  const b = await pixelPoint(page, x1, y1);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
}

async function selectTool(page, tool) {
  await page.click(`button.tool[data-tool="${tool}"]`);
}

async function setLineSize(page, size) {
  const slider = page.locator("#opt-line");
  await slider.waitFor({ state: "visible" });
  await slider.fill(String(size));
  await slider.dispatchEvent("input");
  assert.equal(await page.locator("#tool-options .opt-line b").innerText(), String(size));
}

async function drawCurve(page) {
  await drag(page, 24, 40, 88, 40);
  await drag(page, 40, 24, 40, 24);
  await drag(page, 72, 56, 72, 56);
}

describe("line thickness slider", { timeout: 120000 }, () => {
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
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__sprite && window.__sprite.doc);
    await resetImage(page);
  });

  after(async () => {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  });

  test("brush size slider is unchanged", async () => {
    await selectTool(page, "brush");
    const slider = page.locator("#opt-brush");
    await slider.waitFor({ state: "visible" });
    assert.equal(await slider.getAttribute("min"), "1");
    assert.equal(await slider.getAttribute("max"), "16");
    assert.equal(await slider.getAttribute("aria-label"), "Brush size");
    assert.match(await page.locator("#tool-options .opt-line").innerText(), /^Size\s+4$/);
    assert.equal(await page.locator("#tool-options .opt-line b").innerText(), "4");
  });

  for (const tool of ["line", "curve", "rect", "circle"]) {
    test(`${tool} shows a matching size slider`, async () => {
      await selectTool(page, tool);
      const slider = page.locator("#opt-line");
      await slider.waitFor({ state: "visible" });
      assert.equal(await slider.getAttribute("min"), "1");
      assert.equal(await slider.getAttribute("max"), "16");
      assert.equal(await slider.getAttribute("aria-label"), "Line thickness");
      assert.match(await page.locator("#tool-options .opt-line").innerText(), /^Size\s+\d+$/);
    });
  }

  test("filled rectangle and circle keep their original options", async () => {
    await selectTool(page, "rectfill");
    assert.equal(await page.locator("#opt-line").count(), 0);
    assert.equal(await page.locator("#opt-square").count(), 1);
    await selectTool(page, "circlefill");
    assert.equal(await page.locator("#opt-line").count(), 0);
    assert.equal(await page.locator("#opt-circle").count(), 1);
  });

  test("filled rectangle ignores outline thickness", async () => {
    await resetImage(page);
    await page.evaluate(() => {
      window.__sprite.state.lineSize = 8;
    });
    await selectTool(page, "rectfill");
    await drag(page, 10, 10, 20, 18);
    const filled = await paintedCount(page);
    assert.equal(filled, 11 * 9);
  });

  test("Shift still snaps a thick line to 45 degrees", async () => {
    await resetImage(page);
    await selectTool(page, "line");
    await setLineSize(page, 4);
    const a = await pixelPoint(page, 20, 20);
    const b = await pixelPoint(page, 50, 48);
    await page.keyboard.down("Shift");
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.up("Shift");
    assert.equal(await alphaAt(page, 20, 20), 255);
    assert.equal(await alphaAt(page, 50, 50), 255);
  });

  test("line, rectangle, and circle keep adjust and constrain checkboxes", async () => {
    await selectTool(page, "line");
    assert.equal(await page.locator("#opt-line-adjust").count(), 1);
    await selectTool(page, "rect");
    assert.equal(await page.locator("#opt-square").count(), 1);
    assert.equal(await page.locator("#opt-line-adjust").count(), 1);
    await selectTool(page, "circle");
    assert.equal(await page.locator("#opt-circle").count(), 1);
    assert.equal(await page.locator("#opt-line-adjust").count(), 1);
  });

  test("size 1 line stays one pixel thick", async () => {
    await resetImage(page);
    await selectTool(page, "line");
    await setLineSize(page, 1);
    await drag(page, 20, 30, 60, 30);
    assert.equal(await alphaAt(page, 40, 30), 255);
    assert.equal(await alphaAt(page, 40, 29), 0);
    assert.equal(await alphaAt(page, 40, 31), 0);
    assert.equal(await paintedCount(page), 41);
  });

  test("thicker line paints neighboring pixels", async () => {
    await resetImage(page);
    await selectTool(page, "line");
    await setLineSize(page, 8);
    await drag(page, 20, 40, 70, 40);
    assert.equal(await alphaAt(page, 45, 40), 255);
    assert.equal(await alphaAt(page, 45, 37), 255);
    assert.ok((await paintedCount(page)) > 51);
  });

  test("thicker rectangle outline is thicker than size 1", async () => {
    await resetImage(page);
    await selectTool(page, "rect");
    await setLineSize(page, 1);
    await drag(page, 20, 20, 50, 40);
    const thin = await paintedCount(page);
    assert.equal(await alphaAt(page, 35, 20), 255);
    assert.equal(await alphaAt(page, 35, 18), 0);

    await resetImage(page);
    await selectTool(page, "rect");
    await setLineSize(page, 6);
    await drag(page, 20, 20, 50, 40);
    const thick = await paintedCount(page);
    assert.equal(await alphaAt(page, 35, 20), 255);
    assert.equal(await alphaAt(page, 35, 18), 255);
    assert.ok(thick > thin);
  });

  test("thicker oval outline is thicker than size 1", async () => {
    await resetImage(page);
    await selectTool(page, "circle");
    await setLineSize(page, 1);
    await drag(page, 30, 30, 70, 60);
    const thin = await paintedCount(page);
    assert.ok(thin > 20);

    await resetImage(page);
    await selectTool(page, "circle");
    await setLineSize(page, 6);
    await drag(page, 30, 30, 70, 60);
    const thick = await paintedCount(page);
    assert.ok(thick > thin);
  });

  test("thicker spline paints more pixels than size 1", async () => {
    await resetImage(page);
    await selectTool(page, "curve");
    await setLineSize(page, 1);
    await drawCurve(page);
    const thin = await paintedCount(page);
    assert.ok(thin > 20);

    await resetImage(page);
    await selectTool(page, "curve");
    await setLineSize(page, 6);
    await drawCurve(page);
    const thick = await paintedCount(page);
    assert.ok(thick > thin);
  });

  test("live preview uses the selected thickness before commit", async () => {
    await resetImage(page);
    await selectTool(page, "line");
    await setLineSize(page, 8);
    const start = await pixelPoint(page, 24, 80);
    const end = await pixelPoint(page, 80, 80);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 6 });
    const preview = await page.evaluate(() => {
      const view = document.getElementById("view");
      const ctx = view.getContext("2d");
      const state = window.__sprite.state;
      const sx = Math.round((45.5 * state.zoom - state.panX));
      const sy = Math.round((77.5 * state.zoom - state.panY));
      const pix = ctx.getImageData(sx, sy, 1, 1).data;
      return { committed: (() => {
        const doc = window.__sprite.doc;
        return doc.pixels[(80 * doc.width + 45) * 4 + 3];
      })(), previewAlpha: pix[3], previewRgb: [pix[0], pix[1], pix[2]] };
    });
    await page.mouse.up();
    assert.equal(preview.committed, 0);
    assert.ok(preview.previewAlpha > 0);
    assert.equal(await alphaAt(page, 45, 77), 255);
  });

  test("exported PNG keeps the thick stroke", async () => {
    await resetImage(page);
    await selectTool(page, "line");
    await setLineSize(page, 7);
    await drag(page, 16, 100, 90, 100);
    const exported = await page.evaluate(async () => {
      const bytes = await window.__sprite.exportPngBytes();
      const decoded = await window.__sprite.decodePngBytes(bytes);
      const i = (100 * decoded.width + 40) * 4;
      const j = (97 * decoded.width + 40) * 4;
      return {
        center: decoded.pixels[i + 3],
        thick: decoded.pixels[j + 3],
      };
    });
    assert.equal(exported.center, 255);
    assert.equal(exported.thick, 255);
  });

  test("adjust-ends preview and commit honor thickness", async () => {
    await resetImage(page);
    await selectTool(page, "line");
    await setLineSize(page, 5);
    await page.check("#opt-line-adjust");
    await drag(page, 20, 120, 70, 120);
    assert.equal(await paintedCount(page), 0);
    await page.keyboard.press("Enter");
    assert.equal(await alphaAt(page, 40, 120), 255);
    assert.equal(await alphaAt(page, 40, 118), 255);
    await page.uncheck("#opt-line-adjust");
  });
});
