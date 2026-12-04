// Verifies every built case-study diagram (EN and ES, every emitted variant)
// has no more proper orthogonal edge crossings than its d4b415c baseline (odd S43d).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const dist = join(root, "dist");
const workRoutes = { en: "en/work", es: "es/trabajo" };

// Pinned per-slug maximum proper crossings measured from baseline d4b415c.
const maxCrossings = {
  "academic-triage": { wide: 0, narrow: 0 },
  brujula: { wide: 0, narrow: 0 },
  "doc-sentinel": { wide: 0, narrow: 0 },
  "enterprise-monitoring-stack": { wide: 0 },
  "food-court": { wide: 2 },
  legajo: { wide: 0, narrow: 0 },
  nexride: { wide: 0, narrow: 0 },
  "profundiza-uq": { wide: 0, narrow: 0 },
  "resume-maker": { wide: 0, narrow: 0 },
  "roster-edge": { wide: 0, narrow: 0 },
  "saber-inverso": { wide: 0, narrow: 0 },
  savia: { wide: 1, narrow: 0 },
  "studydeck-ai": { wide: 1, narrow: 1 },
  "the-knowledge-bay": { wide: 0, narrow: 0 },
  vale: { wide: 0, narrow: 0 },
  "writing-harness": { wide: 0, narrow: 0 },
};

const inside = (x, a, b) => x > Math.min(a, b) + 0.75 && x < Math.max(a, b) - 0.75;
const crosses = ([a, b], [c, d]) =>
  Math.abs(a[1] - b[1]) < 1e-4 &&
  Math.abs(c[0] - d[0]) < 1e-4 &&
  inside(c[0], a[0], b[0]) &&
  inside(a[1], c[1], d[1]);

function countSvgCrossings(svg) {
  const paths = [...svg.matchAll(/<path\b[^>]*class="arch-line arch-stroke"[^>]*\sd="([^"]+)"/g)].map(([, d]) =>
    [...d.matchAll(/[ML]([\d.-]+)\s+([\d.-]+)/g)].map(([, x, y]) => [Number(x), Number(y)]),
  );
  assert.ok(paths.length > 0, "expected at least one routed arch-line path");
  const edgeSegments = paths.map((pts) => {
    const segs = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const [a, b] = [pts[i], pts[i + 1]];
      if (Math.abs(a[0] - b[0]) < 1e-4 && Math.abs(a[1] - b[1]) < 1e-4) continue;
      segs.push([a, b]);
    }
    return segs;
  });
  let total = 0;
  for (let i = 0; i < edgeSegments.length; i++) {
    for (let j = i + 1; j < edgeSegments.length; j++) {
      for (const s1 of edgeSegments[i]) {
        for (const s2 of edgeSegments[j]) {
          if (crosses(s1, s2) || crosses(s2, s1)) total++;
        }
      }
    }
  }
  return total;
}

for (const [locale, prefix] of Object.entries(workRoutes)) {
  for (const [slug, limits] of Object.entries(maxCrossings)) {
    test(`${locale}/${slug}: diagram edge crossings stay at or below baseline`, () => {
      const html = readFileSync(join(dist, prefix, slug, "index.html"), "utf8");
      const svgs = [...html.matchAll(/<svg\b[^>]*class="arch-diagram"[^>]*>[\s\S]*?<\/svg>/g)].map(([s]) => s);
      const expectedVariants = Object.keys(limits);
      assert.equal(svgs.length, expectedVariants.length, `${locale}/${slug}: expected ${expectedVariants.join(", ")} SVGs`);
      for (const svg of svgs) {
        const variant = svg.match(/aria-labelledby="[^"]+-arch-(wide|narrow)-title"/)?.[1];
        assert.ok(variant && variant in limits, `${locale}/${slug}: unexpected variant ${variant}`);
        const actual = countSvgCrossings(svg);
        assert.ok(
          actual <= limits[variant],
          `${locale}/${slug} (${variant}): ${actual} proper crossings exceeds baseline maximum ${limits[variant]}`,
        );
      }
    });
  }
}
