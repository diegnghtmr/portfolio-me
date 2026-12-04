// Browser layout checks for case-study diagrams and work-index repository icons (odd S43 / R3-002).
// Run after `pnpm build`: `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:browser` (or without env in CI).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const root = fileURLToPath(new URL("..", import.meta.url));
const dist = join(root, "dist");
const astroBin = join(root, "node_modules/.bin/astro");
const astroRequire = createRequire(realpathSync(join(root, "node_modules/astro/package.json")));
const { parse: parseYaml } = astroRequire("yaml");

const locales = ["en", "es"];
const workRoutes = { en: "/en/work/", es: "/es/trabajo/" };
const publishedSlugs = [
  "academic-triage", "brujula", "doc-sentinel", "enterprise-monitoring-stack", "food-court", "legajo", "nexride",
  "profundiza-uq", "resume-maker", "roster-edge", "saber-inverso", "savia", "studydeck-ai", "the-knowledge-bay", "vale", "writing-harness",
];
const wideScrollOnly = new Set(["enterprise-monitoring-stack", "food-court"]);

function readExpectedRepoCounts() {
  const snapshotPath = join(root, "api/_generated/portfolio.json");
  assert.ok(existsSync(snapshotPath), "api/_generated/portfolio.json must be built before running browser tests");
  const { projects } = JSON.parse(readFileSync(snapshotPath, "utf8"));
  assert.ok(Array.isArray(projects), "api/_generated/portfolio.json missing projects array");
  const counts = new Map(projects.map(({ slug, repositories }) => [slug, repositories.length]));
  assert.equal(counts.size, publishedSlugs.length, "expected repo counts for all published slugs");
  return counts;
}

function parseFrontmatter(raw, label) {
  const fm = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
  assert.ok(fm, `${label}: missing frontmatter`);
  const data = parseYaml(fm);
  assert.ok(data && typeof data === "object", `${label}: invalid frontmatter`);
  return data;
}

function readExpectedArchCounts(slug, locale) {
  const raw = readFileSync(join(root, "src/content/case-studies", slug, `${locale}.md`), "utf8");
  const { architecture } = parseFrontmatter(raw, `${locale}/${slug}`);
  assert.ok(
    architecture && Array.isArray(architecture.nodes) && Array.isArray(architecture.edges),
    `${locale}/${slug}: missing architecture frontmatter`,
  );
  const nodes = architecture.nodes.length;
  const edges = architecture.edges.length;
  assert.ok(nodes >= 2 && edges >= 1, `${locale}/${slug}: invalid frontmatter counts nodes=${nodes} edges=${edges}`);
  return { nodes, edges };
}

const expectedRepoCounts = readExpectedRepoCounts();
const expectedArchCounts = new Map(
  publishedSlugs.flatMap((slug) => locales.map((locale) => [`${locale}/${slug}`, readExpectedArchCounts(slug, locale)])),
);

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

async function waitForServer(url, child, getStderrTail, timeoutMs = 20000) {
  let exited = null;
  const onExit = (code, signal) => {
    exited = { code, signal };
  };
  child.once("exit", onExit);
  const start = Date.now();
  try {
    while (Date.now() - start < timeoutMs) {
      if (exited) {
        throw new Error(
          `Preview server exited before ready (code=${exited.code}, signal=${exited.signal}). stderr tail:\n${getStderrTail()}`,
        );
      }
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
        if (res.ok) return;
      } catch {}
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`Preview server did not become ready at ${url} within ${timeoutMs}ms. stderr tail:\n${getStderrTail()}`);
  } finally {
    child.off("exit", onExit);
  }
}

let server;
let browser;
let baseUrl;

before(async () => {
  if (process.env.PREVIEW_BASE_URL) {
    baseUrl = process.env.PREVIEW_BASE_URL.replace(/\/$/, "");
  } else {
    assert.ok(existsSync(join(dist, "en/work/index.html")), "dist/ must be built before running browser tests");
    const port = await findFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    let stderrTail = "";
    const maxStderrBytes = 4096;
    server = spawn(astroBin, ["preview", "--ignore-lock", "--host", "127.0.0.1", "--port", String(port)], {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
    });
    server.stderr?.on("data", (chunk) => {
      stderrTail = (stderrTail + chunk.toString("utf8")).slice(-maxStderrBytes);
    });
    await waitForServer(`${baseUrl}/en/work/`, server, () => stderrTail.trim() || "(empty)");
  }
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

test("work index repository icons match expected repo counts and connect every dot for multi-repo projects (EN and ES)", async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  try {
    for (const locale of locales) {
      await page.goto(`${baseUrl}${workRoutes[locale]}`, { waitUntil: "networkidle" });
      const rows = await page.evaluate((prefix) => {
        return [...document.querySelectorAll("li[data-project]")].map((row) => {
          const title = row.querySelector("h3")?.textContent?.trim() ?? "";
          const href = row.querySelector(`a[href^="${prefix}"]`)?.getAttribute("href") ?? "";
          const slug = href.slice(prefix.length).replace(/\/$/, "");
          const svg = row.querySelector("svg.repo-map");
          if (!svg) return { title, slug, missing: true };
          const svgRect = svg.getBoundingClientRect();
          const circles = [...svg.querySelectorAll("circle")].map((c) => ({
            repo: c.getAttribute("data-repository"),
            cx: Number(c.getAttribute("cx")),
            cy: Number(c.getAttribute("cy")),
          }));
          const paths = [...svg.querySelectorAll("path")].map((p) => p.getAttribute("d") || "");
          return { title, slug, svgWidth: svgRect.width, svgHeight: svgRect.height, circles, paths };
        });
      }, workRoutes[locale]);

      assert.equal(rows.length, publishedSlugs.length, `${locale}: expected ${publishedSlugs.length} work rows`);
      for (const row of rows) {
        const expectedCount = expectedRepoCounts.get(row.slug);
        assert.ok(expectedCount !== undefined, `${locale} ${row.title}: unknown slug "${row.slug}"`);
        assert.ok(!row.missing, `${locale} ${row.slug}: missing svg.repo-map`);
        assert.ok(row.svgWidth > 0 && row.svgHeight > 0, `${locale} ${row.slug}: svg.repo-map must have non-zero size`);
        assert.equal(
          row.circles.length,
          expectedCount,
          `${locale} ${row.slug}: expected ${expectedCount} icon dots, found ${row.circles.length}`,
        );
        if (expectedCount <= 1) continue;

        assert.ok(row.paths.length >= expectedCount - 1, `${locale} ${row.slug}: expected at least ${expectedCount - 1} icon links`);
        const endpoints = [];
        for (const d of row.paths) {
          const m = d.match(/^M([\d.-]+)\s+([\d.-]+)\s+Q[\d.-]+\s+[\d.-]+\s+([\d.-]+)\s+([\d.-]+)$/);
          assert.ok(m, `${locale} ${row.slug}: unexpected path d="${d}"`);
          const [, x1, y1, x2, y2] = m.map(Number);
          assert.ok(Math.abs(x1 - x2) > 0.5, `${locale} ${row.slug}: path "${d}" connects two dots in the same column`);
          endpoints.push([x1, y1], [x2, y2]);
        }

        for (const circle of row.circles) {
          const connected = endpoints.some(
            ([x, y]) => Math.abs(x - circle.cx) < 0.5 && Math.abs(y - circle.cy) < 0.5,
          );
          assert.ok(
            connected,
            `${locale} ${row.slug}: circle for ${circle.repo} at (${circle.cx}, ${circle.cy}) has no path endpoint at its center`,
          );
        }
      }
    }
  } finally {
    await ctx.close();
  }
});

function inspectLayoutInPage(sel) {
  const plot = document.querySelector(".arch-plot");
  const el = plot?.querySelector(sel);
  if (!el) return null;
  const visible = getComputedStyle(el).display !== "none" && el.getBoundingClientRect().width > 0;
  const frame = el.querySelector(".arch-frame");
  const svg = el.querySelector("svg.arch-diagram");
  const frameRect = frame?.getBoundingClientRect();
  const svgRect = svg?.getBoundingClientRect();
  const boxes = svg
    ? [...svg.querySelectorAll("g[data-node-id]")].map((g) => {
        const id = g.getAttribute("data-node-id");
        const tr = g.getAttribute("transform") || "";
        const m = tr.match(/translate\(([\d.-]+)\s+([\d.-]+)\)/);
        const panel = g.querySelector(".arch-panel");
        const bbox = panel?.getBBox?.();
        const r = g.getBoundingClientRect();
        return {
          id,
          x: m ? Number(m[1]) : 0,
          y: m ? Number(m[2]) : 0,
          w: bbox ? bbox.width : 0,
          h: bbox ? bbox.height : 0,
          rect: { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height },
        };
      })
    : [];
  const labels = svg
    ? [...svg.querySelectorAll("rect.arch-label-box")].map((rectEl, idx) => {
        const r = rectEl.getBoundingClientRect();
        return {
          idx,
          x: Number(rectEl.getAttribute("x")),
          y: Number(rectEl.getAttribute("y")),
          w: Number(rectEl.getAttribute("width")),
          h: Number(rectEl.getAttribute("height")),
          rect: { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height },
        };
      })
    : [];
  return {
    visible,
    hasFrame: Boolean(frame),
    hasSvg: Boolean(svg),
    scrollWidth: frame?.scrollWidth ?? 0,
    clientWidth: frame?.clientWidth ?? 0,
    overflowX: frame ? getComputedStyle(frame).overflowX : "",
    frameRect: frameRect
      ? { left: frameRect.left, right: frameRect.right, top: frameRect.top, bottom: frameRect.bottom, width: frameRect.width, height: frameRect.height }
      : null,
    svgRect: svgRect ? { width: svgRect.width, height: svgRect.height } : null,
    svgWidth: svg ? Number(svg.getAttribute("width")) : 0,
    svgHeight: svg ? Number(svg.getAttribute("height")) : 0,
    boxes,
    labels,
  };
}

function assertVisibleDiagramComplete(layout, expected, tag, checkContainment) {
  assert.ok(layout, `${tag}: missing layout element`);
  assert.equal(layout.visible, true, `${tag}: expected layout to be visible`);
  assert.equal(layout.hasFrame, true, `${tag}: missing .arch-frame`);
  assert.equal(layout.hasSvg, true, `${tag}: missing svg.arch-diagram`);
  assert.ok(layout.clientWidth > 0 && layout.scrollWidth > 0, `${tag}: frame must have non-zero width`);
  assert.ok(layout.frameRect && layout.frameRect.width > 0 && layout.frameRect.height > 0, `${tag}: frame rect must be non-zero`);
  assert.ok(layout.svgRect && layout.svgRect.width > 0 && layout.svgRect.height > 0, `${tag}: SVG rect must be non-zero`);
  assert.ok(layout.svgWidth > 0 && layout.svgHeight > 0, `${tag}: SVG attributes must be positive`);
  assert.equal(layout.boxes.length, expected.nodes, `${tag}: expected ${expected.nodes} rendered node boxes, found ${layout.boxes.length}`);
  assert.equal(layout.labels.length, expected.edges, `${tag}: expected ${expected.edges} rendered edge labels, found ${layout.labels.length}`);

  const clipped = [];
  for (const box of layout.boxes) {
    assert.ok(box.rect.width > 0 && box.rect.height > 0, `${tag}: node:${box.id} must have non-zero rendered size`);
    if (checkContainment) {
      const f = layout.frameRect;
      if (box.rect.left < f.left - 1 || box.rect.right > f.right + 1 || box.rect.top < f.top - 1 || box.rect.bottom > f.bottom + 1) {
        clipped.push(`node:${box.id}`);
      }
    }
  }
  for (const lbl of layout.labels) {
    assert.ok(lbl.rect.width > 0 && lbl.rect.height > 0, `${tag}: label:${lbl.idx} must have non-zero rendered size`);
    if (checkContainment) {
      const f = layout.frameRect;
      if (lbl.rect.left < f.left - 1 || lbl.rect.right > f.right + 1 || lbl.rect.top < f.top - 1 || lbl.rect.bottom > f.bottom + 1) {
        clipped.push(`label:${lbl.idx}`);
      }
    }
  }
  if (checkContainment) {
    assert.deepEqual(clipped, [], `${tag}: nodes/labels clipped outside visible frame`);
  }
}

test("mobile (390 px): narrow variant is exclusively visible without overflow, wide-scroll-only stays intentionally scrollable", async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  try {
    for (const locale of locales) {
      for (const slug of publishedSlugs) {
        const url = `${baseUrl}${workRoutes[locale]}${slug}/`;
        await page.goto(url, { waitUntil: "networkidle" });
        const state = await page.evaluate(
          (fnSrc) => {
            const inspect = eval(`(${fnSrc})`);
            const plot = document.querySelector(".arch-plot");
            if (!plot) return { missing: true };
            return {
              responsive: plot.classList.contains("arch-plot-responsive"),
              pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
              wide: inspect(".arch-layout-wide"),
              narrow: inspect(".arch-layout-narrow"),
            };
          },
          inspectLayoutInPage.toString(),
        );

        const tag = `${locale}/${slug} @390px`;
        const expected = expectedArchCounts.get(`${locale}/${slug}`);
        assert.ok(!state.missing, `${tag}: missing .arch-plot`);
        assert.equal(state.pageOverflow, false, `${tag}: page overflows horizontally`);

        if (wideScrollOnly.has(slug)) {
          assert.equal(state.responsive, false, `${tag}: wide-scroll-only should not be responsive`);
          assert.equal(state.narrow, null, `${tag}: wide-scroll-only should not emit narrow variant`);
          assertVisibleDiagramComplete(state.wide, expected, tag, false);
          assert.equal(state.wide.overflowX, "auto", `${tag}: wide-scroll frame must be intentionally scrollable`);
          assert.ok(state.wide.scrollWidth > state.wide.clientWidth, `${tag}: wide-scroll frame must scroll horizontally`);
        } else {
          assert.equal(state.responsive, true, `${tag}: expected responsive .arch-plot`);
          assert.equal(state.wide?.visible, false, `${tag}: wide variant must be hidden`);
          assertVisibleDiagramComplete(state.narrow, expected, tag, true);
          assert.equal(
            state.narrow.scrollWidth,
            state.narrow.clientWidth,
            `${tag}: narrow frame overflows (${state.narrow.scrollWidth} > ${state.narrow.clientWidth})`,
          );
          if (slug === "savia") {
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
          const state = await page.evaluate(
            (fnSrc) => {
              const inspect = eval(`(${fnSrc})`);
              const plot = document.querySelector(".arch-plot");
              if (!plot) return { missing: true };
              return {
                pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
                wide: inspect(".arch-layout-wide"),
                narrow: inspect(".arch-layout-narrow"),
              };
            },
            inspectLayoutInPage.toString(),
          );

          const tag = `${locale}/${slug} @${width}px`;
          const expected = expectedArchCounts.get(`${locale}/${slug}`);
          assert.ok(!state.missing, `${tag}: missing .arch-plot`);
          assert.equal(state.pageOverflow, false, `${tag}: page overflows horizontally`);
          if (state.narrow) {
            assert.equal(state.narrow.visible, false, `${tag}: narrow variant must be hidden on desktop`);
          }
          assertVisibleDiagramComplete(state.wide, expected, tag, true);
          assert.equal(
            state.wide.scrollWidth,
            state.wide.clientWidth,
            `${tag}: wide frame overflows (${state.wide.scrollWidth} > ${state.wide.clientWidth}, svgWidth=${state.wide.svgWidth})`,
          );
        }
      }
    } finally {
      await ctx.close();
    }
  });
}
