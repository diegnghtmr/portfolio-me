import assert from "node:assert/strict";
import { test } from "node:test";
import * as layout from "../src/lib/architecture-layout.ts";

const node = (id, kind = "container", col = 0, row = 0) => ({
  id,
  kind,
  label: kind === "store" ? "Data store" : kind === "external" ? "External" : "Service",
  name: id,
  does: `Handles ${id}`,
  col,
  row,
});

const saviaArchitecture = {
  system: "Savia",
  nodes: [
    node("web", "container", 0, 0),
    node("mobile", "container", 0, 1),
    node("mcp", "container", 0, 2),
    node("cli", "container", 0, 3),
    node("backend", "container", 1, 0),
    node("postgres", "store", 2, 0),
    node("files", "store", 2, 1),
    node("auth", "external", 1, 3),
    node("jwt-keys", "external", 3, 2),
  ],
  edges: [
    { from: "web", to: "backend", protocol: "HTTP/JSON", verb: "Submits workspace setup" },
    { from: "mobile", to: "backend", protocol: "HTTP", verb: "Sends authorized requests" },
    { from: "mcp", to: "backend", protocol: "HTTP", verb: "Scoped reads and proposals" },
    { from: "cli", to: "backend", protocol: "HTTP", verb: "Manages finances" },
    { from: "web", to: "auth", protocol: "HTTP/JSON", verb: "Signs users in and up" },
    { from: "backend", to: "postgres", protocol: "SQL", verb: "Reads and writes records" },
    { from: "backend", to: "files", protocol: "HTTP", verb: "Uploads and downloads files" },
    { from: "backend", to: "jwt-keys", protocol: "HTTPS/JWKS", verb: "Fetches verification keys" },
  ],
};

function countCrossings(routes) {
  const segs = [];
  routes.forEach(({ points }, edgeIdx) => {
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      if (Math.abs(a.x - b.x) < 1e-4 && Math.abs(a.y - b.y) < 1e-4) continue;
      segs.push({
        edgeIdx,
        a,
        b,
        horiz: Math.abs(a.y - b.y) < 1e-4,
        vert: Math.abs(a.x - b.x) < 1e-4,
      });
    }
  });
  let crossings = 0;
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const s1 = segs[i];
      const s2 = segs[j];
      if (s1.edgeIdx === s2.edgeIdx) continue;
      const h = s1.horiz && s2.vert ? s1 : s2.horiz && s1.vert ? s2 : null;
      const v = s1.horiz && s2.vert ? s2 : s2.horiz && s1.vert ? s1 : null;
      if (!h || !v) continue;
      const minX = Math.min(h.a.x, h.b.x);
      const maxX = Math.max(h.a.x, h.b.x);
      const minY = Math.min(v.a.y, v.b.y);
      const maxY = Math.max(v.a.y, v.b.y);
      if (v.a.x > minX + 1 && v.a.x < maxX - 1 && h.a.y > minY + 1 && h.a.y < maxY - 1) {
        crossings++;
      }
    }
  }
  return crossings;
}

test("isTree accepts connected acyclic graphs", () => {
  assert.equal(typeof layout.isTree, "function", "isTree must be exported from architecture-layout.ts");
  assert.equal(layout.isTree({ nodes: [node("a")], edges: [] }), true, "single node");
  assert.equal(
    layout.isTree({
      nodes: [node("a"), node("b"), node("c")],
      edges: [{ from: "a", to: "b" }, { from: "b", to: "c" }],
    }),
    true,
    "linear chain",
  );
  assert.equal(layout.isTree(saviaArchitecture), true, "Savia fan-in/fan-out tree");
});

test("isTree rejects disconnected, cyclic, self-loop, parallel-edge, and empty graphs", () => {
  assert.equal(typeof layout.isTree, "function", "isTree must be exported from architecture-layout.ts");
  assert.equal(layout.isTree({ nodes: [], edges: [] }), false, "empty graph");

  // Disconnected cycle with edges.length < nodes.length (old naive check returned true)
  assert.equal(
    layout.isTree({
      nodes: [node("a"), node("b"), node("c"), node("d")],
      edges: [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "a" }],
    }),
    false,
    "disconnected graph containing a 3-cycle",
  );

  // Disconnected forest with edges.length < nodes.length
  assert.equal(
    layout.isTree({
      nodes: [node("a"), node("b"), node("c"), node("d")],
      edges: [{ from: "a", to: "b" }, { from: "c", to: "d" }],
    }),
    false,
    "disconnected forest",
  );

  // Self-loop with edges.length < nodes.length
  assert.equal(
    layout.isTree({
      nodes: [node("a"), node("b")],
      edges: [{ from: "a", to: "a" }],
    }),
    false,
    "self-loop",
  );

  // Parallel undirected edges (2-cycle) with edges.length < nodes.length
  assert.equal(
    layout.isTree({
      nodes: [node("a"), node("b"), node("c")],
      edges: [{ from: "a", to: "b" }, { from: "b", to: "a" }],
    }),
    false,
    "parallel undirected edges",
  );

  // Connected diamond (undirected cycle)
  assert.equal(
    layout.isTree({
      nodes: [node("a"), node("b"), node("c"), node("d")],
      edges: [
        { from: "a", to: "b" },
        { from: "a", to: "c" },
        { from: "b", to: "d" },
        { from: "c", to: "d" },
      ],
    }),
    false,
    "connected diamond cycle",
  );

  // Unknown endpoint
  assert.equal(
    layout.isTree({
      nodes: [node("a"), node("b")],
      edges: [{ from: "a", to: "missing" }],
    }),
    false,
    "unknown edge endpoint",
  );
});

test("Savia narrow layout pairs each client directly above its edge label with single-side rails and zero crossings", async () => {
  const routed = await layout.layoutArchitecture(saviaArchitecture, "narrow");
  assert.ok(routed.width <= 324, `narrow width ${routed.width} must fit 324px mobile frame`);
  assert.ok(routed.bends <= 30, `narrow bends ${routed.bends} must be <= 30 (was 110)`);
  assert.equal(countCrossings(routed.routes), 0, "narrow Savia layout must have 0 edge crossings");

  const boxById = new Map(routed.boxes.map((b) => [b.node.id, b]));
  for (const [edgeIndex, clientId] of [[0, "web"], [1, "mobile"], [2, "mcp"], [3, "cli"]]) {
    const clientBox = boxById.get(clientId);
    const labelBox = routed.routes[edgeIndex].labelBox;
    assert.ok(clientBox.y + clientBox.h <= labelBox.y, `${clientId} must sit above its label`);
    const intervening = routed.boxes.filter(
      (other) => other.node.id !== clientId && other.y >= clientBox.y + clientBox.h && other.y + other.h <= labelBox.y,
    );
    assert.deepEqual(
      intervening.map((b) => b.node.id),
      [],
      `${clientId} must sit directly above its own edge label with no intervening node boxes`,
    );
    // Client-to-backend edges must never wrap around the left side of the column.
    for (const point of routed.routes[edgeIndex].points) {
      assert.ok(point.x >= clientBox.x, `${clientId}->backend edge must not wrap around the left side (x=${point.x} < ${clientBox.x})`);
    }
  }
});

test("narrow layout falls back to ELK when a fan-in client also writes to a local store", async () => {
  const edges = [
    { from: "a", to: "api", protocol: "HTTP", verb: "Calls API" },
    { from: "b", to: "api", protocol: "HTTP", verb: "Calls API" },
    { from: "c", to: "api", protocol: "HTTP", verb: "Calls API" },
    { from: "a", to: "store", protocol: "Files", verb: "Writes cache" },
  ];
  const routed = await layout.layoutArchitecture({
    system: "Branching fan-in",
    nodes: [node("a", "container", 0, 0), node("b", "container", 0, 1), node("c", "container", 0, 2), node("api", "container", 1, 0), node("store", "store", 2, 0)],
    edges,
  }, "narrow");
  for (const [i, { points }] of routed.routes.entries()) {
    const { from, to } = edges[i];
    for (let k = 0; k < points.length - 1; k++) {
      const p1 = points[k], p2 = points[k + 1];
      for (const box of routed.boxes) {
        if (box.node.id === from || box.node.id === to) continue;
        const hitH = Math.abs(p1.y - p2.y) < 1e-4 && p1.y > box.y + 1 && p1.y < box.y + box.h - 1 && Math.max(p1.x, p2.x) > box.x + 1 && Math.min(p1.x, p2.x) < box.x + box.w - 1;
        const hitV = Math.abs(p1.x - p2.x) < 1e-4 && p1.x > box.x + 1 && p1.x < box.x + box.w - 1 && Math.max(p1.y, p2.y) > box.y + 1 && Math.min(p1.y, p2.y) < box.y + box.h - 1;
        assert.equal(hitH || hitV, false, `edge ${from}->${to} segment crosses unrelated box ${box.node.id}`);
      }
    }
  }
});

const noCrossingRoutes = [
  { points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] },
  { points: [{ x: 0, y: 40 }, { x: 100, y: 40 }] },
];
const oneCrossingRoutes = [
  { points: [{ x: 0, y: 20 }, { x: 100, y: 20 }] },
  { points: [{ x: 50, y: 0 }, { x: 50, y: 40 }] },
];

test("selectDesktopLayout: overflow fallback accepts fitting wide-down (850 px) even when useNarrow is true", async () => {
  assert.equal(typeof layout.selectDesktopLayout, "function", "selectDesktopLayout must be exported");
  const called = [];
  const candidates = {
    wide: { name: "wide", width: 920, routes: noCrossingRoutes },
    "wide-compact": { name: "wide-compact", width: 900, routes: noCrossingRoutes },
    "wide-down": { name: "wide-down", width: 850, routes: noCrossingRoutes },
  };
  const chosen = await layout.selectDesktopLayout(true, 20, async (variant) => {
    called.push(variant);
    return candidates[variant];
  });
  assert.deepEqual(called, ["wide", "wide-compact", "wide-down"]);
  assert.equal(chosen.name, "wide-down");
  assert.equal(chosen.width, 850);
});

test("selectDesktopLayout: 800 px cap still blocks wide-down when replacing an already-fitting layout with useNarrow", async () => {
  const candidates = {
    wide: { name: "wide", width: 750, routes: oneCrossingRoutes },
    "wide-down": { name: "wide-down", width: 850, routes: noCrossingRoutes },
  };
  const chosen = await layout.selectDesktopLayout(true, 20, async (variant) => candidates[variant]);
  assert.equal(chosen.name, "wide");
  assert.equal(chosen.width, 750);
});

test("selectDesktopLayout: accepts wide-down <= 800 px when reducing crossings on a fitting narrow-enabled layout", async () => {
  const candidates = {
    wide: { name: "wide", width: 750, routes: oneCrossingRoutes },
    "wide-down": { name: "wide-down", width: 790, routes: noCrossingRoutes },
  };
  const chosen = await layout.selectDesktopLayout(true, 20, async (variant) => candidates[variant]);
  assert.equal(chosen.name, "wide-down");
  assert.equal(chosen.width, 790);
});

test("selectDesktopLayout: starts with wide-compact when useNarrow is false and allows wide-down up to 878 px", async () => {
  const called = [];
  const candidates = {
    "wide-compact": { name: "wide-compact", width: 860, routes: oneCrossingRoutes },
    "wide-down": { name: "wide-down", width: 850, routes: noCrossingRoutes },
  };
  const chosen = await layout.selectDesktopLayout(false, 20, async (variant) => {
    called.push(variant);
    return candidates[variant];
  });
  assert.deepEqual(called, ["wide-compact", "wide-down"]);
  assert.equal(chosen.name, "wide-down");
});

test("selectDesktopLayout: starts with wide-compact when narrowBends > 60 and skips wide-down when fitting with 0 crossings", async () => {
  const called = [];
  const candidates = {
    "wide-compact": { name: "wide-compact", width: 780, routes: noCrossingRoutes },
  };
  const chosen = await layout.selectDesktopLayout(true, 65, async (variant) => {
    called.push(variant);
    return candidates[variant];
  });
  assert.deepEqual(called, ["wide-compact"]);
  assert.equal(chosen.name, "wide-compact");
});
