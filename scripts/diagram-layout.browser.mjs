// Browser layout checks for case-study diagrams and work-index repository icons (odd S43 / R3-002).
// Run after `pnpm build`: `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:browser` (or without env in CI).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const root = fileURLToPath(new URL("..", import.meta.url));
const dist = join(root, "dist");
const astroBin = join(root, "node_modules/.bin/astro");

const locales = ["en", "es"];
const workRoutes = { en: "/en/work/", es: "/es/trabajo/" };
const publishedSlugs = [
  "academic-triage", "brujula", "doc-sentinel", "enterprise-monitoring-stack", "food-court", "legajo", "nexride",
  "profundiza-uq", "resume-maker", "roster-edge", "saber-inverso", "savia", "studydeck-ai", "the-knowledge-bay", "vale", "writing-harness",
];
const wideScrollOnly = new Set(["enterprise-monitoring-stack", "food-court"]);

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitForServer(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Preview server did not become ready at ${url} within ${timeoutMs}ms`);
}

let server;
let browser;
let baseUrl;

before(async () => {
  assert.ok(existsSync(join(dist, "en/work/index.html")), "dist/ must be built before running browser tests");
  const port = await findFreePort();
  baseUrl = `http://127.0.0.1:${port}`;
  server = spawn(astroBin, ["preview", "--ignore-lock", "--host", "127.0.0.1", "--port", String(port)], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
  });
  await waitForServer(`${baseUrl}/en/work/`);
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined;
  browser = await chromium.launch({ executablePath, headless: true });
});

after(async () => {
  if (browser) await browser.close();
  if (server && !server.killed) {
    server.kill("SIGTERM");
    await new Promise((resolve) => {
      server.once("exit", resolve);
      setTimeout(resolve, 3000);
    });
  }
});

test("work index repository icons connect every dot for multi-repo projects (EN and ES)", async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  try {
    for (const locale of locales) {
      await page.goto(`${baseUrl}${workRoutes[locale]}`, { waitUntil: "networkidle" });
      const rows = await page.evaluate(() => {
        return [...document.querySelectorAll("li[data-project]")].map((row) => {
          const title = row.querySelector("h3")?.textContent?.trim() ?? "";
          const svg = row.querySelector("svg.repo-map");
          if (!svg) return { title, missing: true };
          const circles = [...svg.querySelectorAll("circle")].map((c) => ({
            repo: c.getAttribute("data-repository"),
            cx: Number(c.getAttribute("cx")),
            cy: Number(c.getAttribute("cy")),
          }));
          const paths = [...svg.querySelectorAll("path")].map((p) => p.getAttribute("d") || "");
          return { title, circles, paths };
        });
      });

      assert.equal(rows.length, publishedSlugs.length, `${locale}: expected ${publishedSlugs.length} work rows`);
      for (const row of rows) {
        assert.ok(!row.missing, `${locale} ${row.title}: missing svg.repo-map`);
        if (row.circles.length <= 1) continue;

        const endpoints = [];
        for (const d of row.paths) {
          const m = d.match(/^M([\d.-]+)\s+([\d.-]+)\s+Q[\d.-]+\s+[\d.-]+\s+([\d.-]+)\s+([\d.-]+)$/);
          assert.ok(m, `${locale} ${row.title}: unexpected path d="${d}"`);
          const [, x1, y1, x2, y2] = m.map(Number);
          assert.ok(Math.abs(x1 - x2) > 0.5, `${locale} ${row.title}: path "${d}" connects two dots in the same column`);
          endpoints.push([x1, y1], [x2, y2]);
        }

        for (const circle of row.circles) {
          const connected = endpoints.some(
            ([x, y]) => Math.abs(x - circle.cx) < 0.5 && Math.abs(y - circle.cy) < 0.5,
          );
          assert.ok(
            connected,
            `${locale} ${row.title}: circle for ${circle.repo} at (${circle.cx}, ${circle.cy}) has no path endpoint at its center`,
          );
        }
      }
    }
  } finally {
    await ctx.close();
  }
});

test("mobile (390 px): narrow variant is exclusively visible without overflow, wide-scroll-only stays intentionally scrollable", async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  try {
    for (const locale of locales) {
      for (const slug of publishedSlugs) {
        const url = `${baseUrl}${workRoutes[locale]}${slug}/`;
        await page.goto(url, { waitUntil: "networkidle" });
        const state = await page.evaluate(() => {
          const plot = document.querySelector(".arch-plot");
          if (!plot) return { missing: true };
          const responsive = plot.classList.contains("arch-plot-responsive");
          const inspect = (sel) => {
            const el = plot.querySelector(sel);
            if (!el) return null;
            const visible = getComputedStyle(el).display !== "none" && el.getBoundingClientRect().width > 0;
            const frame = el.querySelector(".arch-frame");
            const svg = el.querySelector("svg.arch-diagram");
            const frameStyle = frame ? getComputedStyle(frame) : null;
            const boxes = svg
              ? [...svg.querySelectorAll("g[data-node-id]")].map((g) => {
                  const id = g.getAttribute("data-node-id");
                  const tr = g.getAttribute("transform") || "";
                  const m = tr.match(/translate\(([\d.-]+)\s+([\d.-]+)\)/);
                  const panel = g.querySelector(".arch-panel");
                  const rect = panel?.getBBox?.();
                  return {
                    id,
                    x: m ? Number(m[1]) : 0,
                    y: m ? Number(m[2]) : 0,
                    w: rect ? rect.width : 0,
                    h: rect ? rect.height : 0,
                  };
                })
              : [];
            const labels = svg
              ? [...svg.querySelectorAll("rect.arch-label-box")].map((r) => ({
                  x: Number(r.getAttribute("x")),
                  y: Number(r.getAttribute("y")),
                  w: Number(r.getAttribute("width")),
                  h: Number(r.getAttribute("height")),
                }))
              : [];
            return {
              visible,
              scrollWidth: frame?.scrollWidth ?? 0,
              clientWidth: frame?.clientWidth ?? 0,
              overflowX: frameStyle?.overflowX ?? "",
              svgWidth: svg ? Number(svg.getAttribute("width")) : 0,
              boxes,
              labels,
            };
          };
          return {
            responsive,
            pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
            wide: inspect(".arch-layout-wide"),
            narrow: inspect(".arch-layout-narrow"),
          };
        });

        const tag = `${locale}/${slug} @390px`;
        assert.ok(!state.missing, `${tag}: missing .arch-plot`);
        assert.equal(state.pageOverflow, false, `${tag}: page overflows horizontally`);

        if (wideScrollOnly.has(slug)) {
          assert.equal(state.responsive, false, `${tag}: wide-scroll-only should not be responsive`);
          assert.equal(state.narrow, null, `${tag}: wide-scroll-only should not emit narrow variant`);
          assert.equal(state.wide?.visible, true, `${tag}: wide variant must be visible`);
          assert.equal(state.wide.overflowX, "auto", `${tag}: wide-scroll frame must be intentionally scrollable`);
          assert.ok(state.wide.scrollWidth > state.wide.clientWidth, `${tag}: wide-scroll frame must scroll horizontally`);
        } else {
          assert.equal(state.responsive, true, `${tag}: expected responsive .arch-plot`);
          assert.equal(state.narrow?.visible, true, `${tag}: narrow variant must be visible`);
          assert.equal(state.wide?.visible, false, `${tag}: wide variant must be hidden`);
          assert.equal(
            state.narrow.scrollWidth,
            state.narrow.clientWidth,
            `${tag}: narrow frame overflows (${state.narrow.scrollWidth} > ${state.narrow.clientWidth})`,
          );
          if (slug === "savia") {
            // Each Savia client must sit directly above its own edge label (first 4 edges are web, mobile, mcp, cli -> backend).
            const boxById = new Map(state.narrow.boxes.map((b) => [b.id, b]));
            for (const [edgeIndex, clientId] of [[0, "web"], [1, "mobile"], [2, "mcp"], [3, "cli"]]) {
              const client = boxById.get(clientId);
              const label = state.narrow.labels[edgeIndex];
              assert.ok(client && label, `${tag}: missing ${clientId} box or label`);
              const intervening = state.narrow.boxes.filter(
                (other) => other.id !== clientId && other.y >= client.y + client.h && other.y + other.h <= label.y,
              );
              assert.deepEqual(
                intervening.map((b) => b.id),
                [],
                `${tag}: ${clientId} must sit directly above its edge label without intervening boxes`,
              );
            }
          }
        }
      }
    }
  } finally {
    await ctx.close();
  }
});

for (const width of [1280, 1440]) {
  test(`desktop (${width} px): wide variant fits frame without scrolling or clipping any node or label`, async () => {
    const ctx = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await ctx.newPage();
    try {
      for (const locale of locales) {
        for (const slug of publishedSlugs) {
          const url = `${baseUrl}${workRoutes[locale]}${slug}/`;
          await page.goto(url, { waitUntil: "networkidle" });
          const state = await page.evaluate(() => {
            const plot = document.querySelector(".arch-plot");
            if (!plot) return { missing: true };
            const inspect = (sel) => {
              const el = plot.querySelector(sel);
              if (!el) return null;
              const visible = getComputedStyle(el).display !== "none" && el.getBoundingClientRect().width > 0;
              const frame = el.querySelector(".arch-frame");
              const svg = el.querySelector("svg.arch-diagram");
              const frameRect = frame?.getBoundingClientRect();
              const clipped = [];
              if (visible && frameRect && svg) {
                for (const node of svg.querySelectorAll("g[data-node-id]")) {
                  const r = node.getBoundingClientRect();
                  if (r.left < frameRect.left - 1 || r.right > frameRect.right + 1) {
                    clipped.push(`node:${node.getAttribute("data-node-id")}`);
                  }
                }
                for (const [idx, lbl] of [...svg.querySelectorAll("rect.arch-label-box")].entries()) {
                  const r = lbl.getBoundingClientRect();
                  if (r.left < frameRect.left - 1 || r.right > frameRect.right + 1) {
                    clipped.push(`label:${idx}`);
                  }
                }
              }
              return {
                visible,
                scrollWidth: frame?.scrollWidth ?? 0,
                clientWidth: frame?.clientWidth ?? 0,
                svgWidth: svg ? Number(svg.getAttribute("width")) : 0,
                clipped,
              };
            };
            return {
              pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
              wide: inspect(".arch-layout-wide"),
              narrow: inspect(".arch-layout-narrow"),
            };
          });

          const tag = `${locale}/${slug} @${width}px`;
          assert.ok(!state.missing, `${tag}: missing .arch-plot`);
          assert.equal(state.pageOverflow, false, `${tag}: page overflows horizontally`);
          assert.equal(state.wide?.visible, true, `${tag}: wide variant must be visible`);
          if (state.narrow) {
            assert.equal(state.narrow.visible, false, `${tag}: narrow variant must be hidden on desktop`);
          }
          assert.equal(
            state.wide.scrollWidth,
            state.wide.clientWidth,
            `${tag}: wide frame overflows (${state.wide.scrollWidth} > ${state.wide.clientWidth}, svgWidth=${state.wide.svgWidth})`,
          );
          assert.deepEqual(
            state.wide.clipped,
            [],
            `${tag}: nodes/labels clipped outside visible frame`,
          );
        }
      }
    } finally {
      await ctx.close();
    }
  });
}
