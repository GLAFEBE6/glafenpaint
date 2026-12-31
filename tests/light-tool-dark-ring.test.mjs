import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const chromePath = process.env.CHROME_PATH || "/usr/local/bin/google-chrome";
const LIGHT = [255, 232, 160];
const SHADOW = [42, 30, 74];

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

async function readFlat(page) {
  return page.evaluate(() => {
    const doc = window.__sprite.doc;
    const pix = window.__sprite.flatPixels ? window.__sprite.flatPixels() : doc.pixels;
    return { width: doc.width, height: doc.height, pixels: Array.from(pix) };
  });
}

async function readLayer(page) {
  return page.evaluate(() => {
    const doc = window.__sprite.doc;
    return { width: doc.width, height: doc.height, pixels: Array.from(doc.pixels) };
  });
}

function pixelAt(buf, x, y) {
  const i = (y * buf.width + x) * 4;
  return [buf.pixels[i], buf.pixels[i + 1], buf.pixels[i + 2], buf.pixels[i + 3]];
}

function luma(p) {
  return 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
}

async function fillCanvas(page, rgba) {
  await page.evaluate((rgba) => {
    const doc = window.__sprite.doc;
    doc.beginChange();
    for (let i = 0; i < doc.pixels.length; i += 4) {
      doc.pixels[i] = rgba[0];
      doc.pixels[i + 1] = rgba[1];
      doc.pixels[i + 2] = rgba[2];
      doc.pixels[i + 3] = rgba[3];
    }
    doc.commitChange();
  }, rgba);
}

async function setupLight(page, { preserveAlpha, preset = "light" } = {}) {
  await page.click('button.tool[data-tool="lightshadow"]');
  await page.evaluate(({ preserveAlpha, preset }) => {
    const ls = window.__sprite.state.ls;
    ls.preset = preset;
    ls.color = preset === "shadow" ? "#2A1E4A" : "#FFE8A0";
    ls.lightColor = "#FFE8A0";
    ls.shadowColor = "#2A1E4A";
    ls.size = 16;
    ls.hardness = 40;
    ls.falloff = "smooth";
    ls.opacity = 70;
    ls.flow = 100;
    ls.rate = 0;
    ls.spacing = 10;
    ls.blend = "normal";
    ls.snap = false;
    ls.preserveAlpha = preserveAlpha;
  }, { preserveAlpha, preset });
}

async function dab(page, x, y) {
  const pt = await pixelPoint(page, x, y);
  await page.mouse.click(pt.x, pt.y);
  await page.waitForTimeout(50);
}

function assertNeverDarker(before, after, label) {
  assert.equal(after.pixels.length, before.pixels.length);
  for (let i = 0; i < before.pixels.length; i += 4) {
    const src = [before.pixels[i], before.pixels[i + 1], before.pixels[i + 2], before.pixels[i + 3]];
    const dst = [after.pixels[i], after.pixels[i + 1], after.pixels[i + 2], after.pixels[i + 3]];
    if (src[3] === 0) continue;
    assert.ok(dst[0] >= src[0], `${label}: R darkened at ${i / 4}: ${src} -> ${dst}`);
    assert.ok(dst[1] >= src[1], `${label}: G darkened at ${i / 4}: ${src} -> ${dst}`);
    assert.ok(dst[2] >= src[2], `${label}: B darkened at ${i / 4}: ${src} -> ${dst}`);
    assert.ok(luma(dst) + 1e-6 >= luma(src), `${label}: luma darkened at ${i / 4}`);
  }
}

function assertAddedLightPixels(buf, color, label) {
  let painted = 0;
  let soft = 0;
  let maxA = 0;
  let minSoftA = 255;
  for (let y = 0; y < buf.height; y++) {
    for (let x = 0; x < buf.width; x++) {
      const p = pixelAt(buf, x, y);
      if (p[3] === 0) continue;
      painted++;
      maxA = Math.max(maxA, p[3]);
      if (p[3] < 200) {
        soft++;
        minSoftA = Math.min(minSoftA, p[3]);
      }
      assert.ok(p[0] >= color[0] - 1, `${label}: R ${p} darker than light ${color} at ${x},${y}`);
      assert.ok(p[1] >= color[1] - 1, `${label}: G ${p} darker than light ${color} at ${x},${y}`);
      assert.ok(p[2] >= color[2] - 1, `${label}: B ${p} darker than light ${color} at ${x},${y}`);
    }
  }
  assert.ok(painted > 20, `${label}: expected a painted glow, got ${painted} pixels`);
  assert.ok(soft > 8, `${label}: expected a soft falloff edge`);
  assert.ok(maxA > minSoftA, `${label}: falloff should vary alpha`);
}

describe("light tool never darkens stroke edges", { timeout: 120000 }, () => {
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

  test("lightening mid-tone and dark pixels on the base canvas never darkens", async () => {
    await page.evaluate(() => {
      window.__sprite.newImage(32, 32);
      window.__sprite.setZoom(8);
      window.__sprite.setPan(0, 0);
    });
    await fillCanvas(page, [128, 128, 128, 255]);
    await page.evaluate(() => {
      const doc = window.__sprite.doc;
      doc.beginChange();
      for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 32; x++) {
          const i = (y * 32 + x) * 4;
          doc.pixels[i] = 32;
          doc.pixels[i + 1] = 32;
          doc.pixels[i + 2] = 32;
          doc.pixels[i + 3] = 255;
        }
      }
      doc.commitChange();
    });
    const before = await readFlat(page);
    await setupLight(page, { preserveAlpha: true });
    await dab(page, 16, 16);
    const after = await readFlat(page);
    assertNeverDarker(before, after, "base canvas");
    const mid = pixelAt(after, 16, 20);
    const dark = pixelAt(after, 16, 12);
    assert.ok(luma(mid) > luma([128, 128, 128, 255]), "mid-tone center should lighten");
    assert.ok(luma(dark) > luma([32, 32, 32, 255]), "dark center should lighten");
  });

  test("lightening on an added layer at partial opacity never darkens the composite", async () => {
    await page.evaluate(() => {
      window.__sprite.newImage(32, 32);
      window.__sprite.setZoom(8);
      window.__sprite.setPan(0, 0);
    });
    await fillCanvas(page, [40, 36, 48, 255]);
    await page.click("#layer-add");
    await page.evaluate(() => {
      window.__sprite.layers.setOpacity(window.__sprite.layers.state().activeId, 0.5);
    });
    const before = await readFlat(page);
    await setupLight(page, { preserveAlpha: false });
    await dab(page, 16, 16);
    const layer = await readLayer(page);
    assertAddedLightPixels(layer, LIGHT, "partial-opacity layer");
    const after = await readFlat(page);
    assertNeverDarker(before, after, "partial-opacity composite");
  });

  test("soft light stroke over a transparent layer keeps the light color and uses falloff alpha", async () => {
    await page.evaluate(() => {
      window.__sprite.newImage(32, 32);
      window.__sprite.setZoom(8);
      window.__sprite.setPan(0, 0);
    });
    await setupLight(page, { preserveAlpha: false });
    await dab(page, 16, 16);
    const layer = await readLayer(page);
    assertAddedLightPixels(layer, LIGHT, "transparent layer");
    const center = pixelAt(layer, 16, 16);
    const edge = pixelAt(layer, 23, 16);
    assert.deepEqual(center.slice(0, 3), LIGHT);
    assert.ok(center[3] > edge[3], "center alpha should be stronger than the soft edge");
    assert.ok(edge[3] > 0, "soft edge should still paint");
    assert.deepEqual(edge.slice(0, 3), LIGHT);
  });

  test("soft light over semi-transparent edge pixels keeps glow color and does not darken", async () => {
    await page.evaluate(() => {
      window.__sprite.newImage(32, 32);
      window.__sprite.setZoom(8);
      window.__sprite.setPan(0, 0);
      const doc = window.__sprite.doc;
      doc.beginChange();
      for (let y = 12; y <= 20; y++) {
        for (let x = 12; x <= 20; x++) {
          const dx = x - 16;
          const dy = y - 16;
          const d = Math.hypot(dx, dy);
          const i = (y * 32 + x) * 4;
          if (d <= 2.5) {
            doc.pixels[i] = 180;
            doc.pixels[i + 1] = 220;
            doc.pixels[i + 2] = 255;
            doc.pixels[i + 3] = 255;
          } else if (d <= 4.5) {
            doc.pixels[i] = 180;
            doc.pixels[i + 1] = 220;
            doc.pixels[i + 2] = 255;
            doc.pixels[i + 3] = 96;
          }
        }
      }
      doc.commitChange();
    });
    const before = await readLayer(page);
    await setupLight(page, { preserveAlpha: false });
    await dab(page, 16, 16);
    const after = await readLayer(page);
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const src = pixelAt(before, x, y);
        const dst = pixelAt(after, x, y);
        if (src[3] === 0 && dst[3] > 0) {
          assert.ok(dst[0] >= LIGHT[0] - 1, `new glow R darkened at ${x},${y}: ${dst}`);
          assert.ok(dst[1] >= LIGHT[1] - 1, `new glow G darkened at ${x},${y}: ${dst}`);
          assert.ok(dst[2] >= LIGHT[2] - 1, `new glow B darkened at ${x},${y}: ${dst}`);
        }
        if (src[3] > 0) {
          assert.ok(dst[0] >= src[0], `semi/opaque R darkened at ${x},${y}: ${src} -> ${dst}`);
          assert.ok(dst[1] >= src[1], `semi/opaque G darkened at ${x},${y}: ${src} -> ${dst}`);
          assert.ok(dst[2] >= src[2], `semi/opaque B darkened at ${x},${y}: ${src} -> ${dst}`);
        }
      }
    }
  });

  test("soft shadow stroke over a transparent layer keeps the shadow color", async () => {
    await page.evaluate(() => {
      window.__sprite.newImage(32, 32);
      window.__sprite.setZoom(8);
      window.__sprite.setPan(0, 0);
    });
    await setupLight(page, { preserveAlpha: false, preset: "shadow" });
    await dab(page, 16, 16);
    const layer = await readLayer(page);
    let painted = 0;
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const p = pixelAt(layer, x, y);
        if (p[3] === 0) continue;
        painted++;
        assert.ok(Math.abs(p[0] - SHADOW[0]) <= 1, `shadow R drifted at ${x},${y}: ${p}`);
        assert.ok(Math.abs(p[1] - SHADOW[1]) <= 1, `shadow G drifted at ${x},${y}: ${p}`);
        assert.ok(Math.abs(p[2] - SHADOW[2]) <= 1, `shadow B drifted at ${x},${y}: ${p}`);
      }
    }
    assert.ok(painted > 20, "expected a painted shadow glow");
    const center = pixelAt(layer, 16, 16);
    const edge = pixelAt(layer, 23, 16);
    assert.ok(center[3] > edge[3], "shadow falloff should vary alpha");
  });
});
