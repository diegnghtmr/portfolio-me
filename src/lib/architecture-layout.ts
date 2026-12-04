import ELK, { type ElkExtendedEdge, type ElkLabel, type ElkNode, type ElkPort, type LayoutOptions } from "elkjs";
import type { Architecture } from "./case-studies";

type Node = Architecture["nodes"][number];
type Edge = Architecture["edges"][number];
type Point = { x: number; y: number };
type Rect = Point & { w: number; h: number };
type Style = "kind" | "name" | "tech" | "does" | "system" | "protocol" | "verb";
type Line = Point & { text: string; style: Style };

// Astro calls this module when generating pages, not in a client script.
const elk = new ELK({ algorithms: ["layered"] });
const padding = 14;
const boundaryInset = 18;
const titlePitch = 20;
const labelInset = 5;
const labelPitch = 16;
const mono = (size: number) => () => size * .61;
const sans = (ch: string) => /[ ilI1.,:!|'’]/u.test(ch) ? 4.5 : /[MW@%&]/u.test(ch) ? 12 : /\p{Lu}/u.test(ch) ? 9.5 : 7.7;
const measure = (text: string, advance: (ch: string) => number) => Array.from(text).reduce((sum, ch) => sum + advance(ch), 0);
const byPosition = (a: Node, b: Node) => a.col - b.col || a.row - b.row;

// Keep words intact when possible; repository names can also break at a separator.
function wrap(text: string, width: number, advance: (ch: string) => number) {
  const lines: string[] = [];
  let line = "";
  for (const part of text.trim().match(/\s*[^\s/_-]*[/_-]|\s*[^\s/_-]+/gu) ?? []) {
    if (line && measure(line + part, advance) > width) {
      lines.push(line);
      line = "";
    }
    for (const ch of line ? part : part.trimStart()) {
      if (line && measure(line + ch, advance) > width) {
        lines.push(line);
        line = "";
      }
      line += ch;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function makeBox(node: Node, w: number) {
  const lines: Line[] = [];
  const markerY = node.kind === "store" ? 26 : 16;
  let y = markerY + 8;
  const add = (text: string, style: Style, advance: (ch: string) => number, x = padding) => {
    for (const fragment of wrap(text, w - x - padding, advance)) {
      lines.push({ text: fragment, style, x, y });
      y += 18;
    }
  };
  add(node.label, "kind", mono(13), padding + 12);
  y += 4;
  add(node.name, "name", mono(15));
  if (node.tech) add(node.tech, "tech", sans);
  add(node.does, "does", sans);
  return { node, w, h: y + (node.kind === "store" ? 8 : 0), lines, markerY };
}

function makeLabel(edge: Edge, limit: number) {
  const blocks = [
    { style: "protocol" as const, text: edge.protocol, advance: mono(13) },
    { style: "verb" as const, text: edge.verb, advance: sans },
  ];
  const lines = blocks.flatMap(({ style, text, advance }) => text ?
    wrap(text, limit, advance).map((fragment) => ({ style, text: fragment, w: measure(fragment, advance) })) : []);
  return { lines, w: Math.ceil(Math.max(...lines.map(({ w }) => w))) + 2 * labelInset, h: 2 * labelInset + lines.length * labelPitch };
}

const nodeId = (id: string) => `node:${id}`;
const offset = (origin: Point, p: Point) => ({ x: origin.x + p.x, y: origin.y + p.y });

function countBends(points: Point[]) {
  let bends = 0;
  let previousAxis: "x" | "y" | undefined;
  let previousPoint: Point | undefined;
  for (const point of points) {
    const start = previousPoint;
    previousPoint = point;
    if (!start) continue;
    const sameX = Math.abs(point.x - start.x) < 1e-6;
    const sameY = Math.abs(point.y - start.y) < 1e-6;
    if (sameX && sameY) continue; // Compound sections can repeat a join point.
    const axis = sameX ? "y" : "x";
    if (previousAxis && previousAxis !== axis) bends++;
    previousAxis = axis;
  }
  return bends;
}

function shape(item: ElkNode | ElkLabel): Rect {
  const { x, y, width: w, height: h } = item;
  if (x === undefined || y === undefined || w === undefined || h === undefined) {
    throw new Error(`ELK did not place architecture shape ${item.id}`);
  }
  return { x, y, w, h };
}

export function countRouteCrossings(routes: readonly { points: readonly Point[] }[]): number {
  const inside = (x: number, a: number, b: number) => x > Math.min(a, b) + 0.75 && x < Math.max(a, b) - 0.75;
  const crosses = (a: Point, b: Point, c: Point, d: Point) =>
    Math.abs(a.y - b.y) < 1e-4 && Math.abs(c.x - d.x) < 1e-4 && inside(c.x, a.x, b.x) && inside(a.y, c.y, d.y);
  const edgeSegs = routes.map(({ points }) => {
    const segs: [Point, Point][] = [];
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i]!, b = points[i + 1]!;
      if (Math.abs(a.x - b.x) < 1e-4 && Math.abs(a.y - b.y) < 1e-4) continue;
      segs.push([a, b]);
    }
    return segs;
  });
  let total = 0;
  for (let i = 0; i < edgeSegs.length; i++) {
    for (let j = i + 1; j < edgeSegs.length; j++) {
      for (const [a, b] of edgeSegs[i]!) {
        for (const [c, d] of edgeSegs[j]!) {
          if (crosses(a, b, c, d) || crosses(c, d, a, b)) total++;
        }
      }
    }
  }
  return total;
}

export function isTree({ nodes, edges }: Pick<Architecture, "nodes" | "edges">): boolean {
  if (nodes.length === 0 || edges.length !== nodes.length - 1) return false;
  const ids = new Set(nodes.map(({ id }) => id));
  if (ids.size !== nodes.length) return false;
  const adjacency = new Map<string, Set<string>>(nodes.map(({ id }) => [id, new Set()]));
  for (const { from, to } of edges) {
    if (from === to || !ids.has(from) || !ids.has(to)) return false;
    const neighbors = adjacency.get(from)!;
    if (neighbors.has(to)) return false;
    neighbors.add(to);
    adjacency.get(to)!.add(from);
  }
  const visited = new Set<string>();
  const stack = [nodes[0]!.id];
  while (stack.length) {
    const current = stack.pop()!;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const next of adjacency.get(current)!) {
      if (!visited.has(next)) stack.push(next);
    }
  }
  return visited.size === nodes.length;
}

export const DESKTOP_FRAME_WIDTH = 878;
export const NARROW_DESKTOP_CROSSING_CAP = 800;

export type WideVariant = "wide" | "wide-compact" | "wide-down";
type DesktopLayoutCandidate = { width: number; routes: readonly { points: readonly Point[] }[] };

export async function selectDesktopLayout<T extends DesktopLayoutCandidate>(
  useNarrow: boolean,
  narrowBends: number,
  computeVariant: (variant: WideVariant) => Promise<T>,
  desktopFrameWidth = DESKTOP_FRAME_WIDTH,
): Promise<T> {
  const firstWideVariant: WideVariant = !useNarrow || narrowBends > 60 ? "wide-compact" : "wide";
  let wide = await computeVariant(firstWideVariant);
  if (wide.width > desktopFrameWidth && firstWideVariant !== "wide-compact") {
    wide = await computeVariant("wide-compact");
  }
  const wideCrossings = countRouteCrossings(wide.routes);
  if (wide.width > desktopFrameWidth || wideCrossings > 0) {
    const down = await computeVariant("wide-down");
    const downCrossings = countRouteCrossings(down.routes);
    if (wide.width > desktopFrameWidth) {
      // Overflow fallback: accept any wide-down layout that fits the desktop frame.
      if (down.width <= desktopFrameWidth) {
        wide = down;
      }
    } else {
      // Crossing reduction on a fitting layout: keep the 800 px cap when a narrow variant exists.
      const maxDownWidth = useNarrow ? NARROW_DESKTOP_CROSSING_CAP : desktopFrameWidth;
      if (down.width <= maxDownWidth && downCrossings < wideCrossings) {
        wide = down;
      }
    }
  }
  return wide;
}

export async function layoutArchitecture({ nodes, edges, system }: Architecture, variant: "narrow" | "wide" | "wide-compact" | "wide-scroll" | "wide-down") {
  const narrow = variant === "narrow";
  const compactWide = variant === "wide-compact";
  const downWide = variant === "wide-down";
  const external = new Set(nodes.filter(({ kind }) => kind === "external").map(({ id }) => id));
  const internalInDegree = new Map<string, number>();
  for (const edge of edges) {
    const reverse = external.has(edge.from) && !external.has(edge.to);
    const from = reverse ? edge.to : edge.from;
    const to = reverse ? edge.from : edge.to;
    if (!external.has(from) && !external.has(to)) {
      internalInDegree.set(to, (internalInDegree.get(to) ?? 0) + 1);
    }
  }
  const pairedNarrow = narrow && isTree({ nodes, edges }) && [...internalInDegree.values()].some((count) => count >= 3);
  if (pairedNarrow) {
    const custom = layoutPairedNarrow({ nodes, edges, system }, external, internalInDegree);
    if (custom) return custom;
  }
  const options: LayoutOptions = {
    "elk.algorithm": "layered",
    "elk.direction": narrow || downWide ? "DOWN" : "RIGHT",
    "elk.edgeRouting": "ORTHOGONAL",
    "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
    "elk.layered.cycleBreaking.strategy": "GREEDY_MODEL_ORDER",
    ...(narrow ? {
      "elk.layered.layering.strategy": "COFFMAN_GRAHAM",
      "elk.layered.layering.coffmanGraham.layerBound": "1",
      "elk.layered.nodePlacement.strategy": "SIMPLE",
    } : {
      // Layer wrapping folds a rightward path back around the preceding row.
      // Keep the direction strict instead of trading route length for width.
      "elk.layered.wrapping.strategy": "OFF",
      "elk.layered.layering.strategy": "LONGEST_PATH_SOURCE",
      // ELK 0.12.1's model-order sorter crashes on Food Court's long-edge
      // dummy nodes. Use the ordered input and GREEDY_MODEL_ORDER instead.
      "elk.layered.considerModelOrder.strategy": "NONE",
    }),
    "elk.separateConnectedComponents": "false",
    "elk.spacing.nodeNode": narrow ? "12" : downWide ? "16" : "20",
    "elk.spacing.edgeNode": narrow ? "5" : "7",
    "elk.spacing.edgeEdge": narrow ? "5" : "6",
    "elk.spacing.edgeLabel": "4",
    "elk.layered.spacing.nodeNodeBetweenLayers": narrow ? "19" : "14",
    "elk.layered.spacing.edgeNodeBetweenLayers": narrow ? "8" : "6",
    "elk.layered.spacing.edgeEdgeBetweenLayers": narrow ? "8" : "6",
    "elk.randomSeed": "1",
  };
  const finalColumn = Math.max(...nodes.filter(({ kind }) => kind !== "external").map(({ col }) => col));
  // Keep dependencies beside scroll-only graphs so a horizontally offscreen
  // dependency doesn't reserve a blank band. Compact wide graphs trade that
  // extra column for a row below the boundary without reducing text size.
  const right = !narrow && !compactWide && !downWide && external.size > 0 && (variant === "wide-scroll" ||
    nodes.some(({ id, kind, col }) => kind === "external" && col > finalColumn &&
      edges.some(({ from, to }) => (to === id && !external.has(from)) || (from === id && !external.has(to)))));
  const below = !narrow && !downWide && external.size > 0 && !right;
  const compact = !narrow && (compactWide || downWide || finalColumn >= 3 || right);
  const nodeWidth = compact ? 176 : 232;
  const boxes = nodes.map((node) => makeBox(node, nodeWidth));
  const flow = edges.map((edge, i) => {
    // Place external dependencies downstream of the compound node, even for
    // inbound flows. Restore the semantic direction before drawing the arrow.
    const reverse = external.has(edge.from) && !external.has(edge.to);
    const from = reverse ? edge.to : edge.from;
    const to = reverse ? edge.from : edge.to;
    const label = makeLabel(edge, narrow ? 176 : compact ? 80 : 91);
    const id = `label:${i}`;
    const link: ElkExtendedEdge = { id: `flow:${i}`, sources: [nodeId(from)], targets: [nodeId(to)] };
    // A narrow label occupies a layer of its own, otherwise ELK can stack
    // several labels across a single layer and make the diagram too wide.
    const inlineNode: ElkNode = {
      id, width: label.w, height: label.h,
      layoutOptions: { "elk.portConstraints": "FIXED_SIDE" },
      ports: [
        { id: `${id}:in`, width: 0, height: 0, layoutOptions: { "elk.port.side": "NORTH" } },
        { id: `${id}:out`, width: 0, height: 0, layoutOptions: { "elk.port.side": "SOUTH" } },
      ],
    };
    const withLabel: ElkExtendedEdge = { ...link, labels: [{
      id, text: label.lines.map(({ text }) => text).join("\n"), width: label.w, height: label.h,
      layoutOptions: { "elk.edgeLabels.placement": "CENTER", "elk.edgeLabels.inline": "true" },
    }] };
    const internal = !external.has(from) && !external.has(to);
    const links: ElkExtendedEdge[] = narrow ? [
      { ...link, targets: [`${id}:in`] },
      { id: `continuation:${i}`, sources: [`${id}:out`], targets: link.targets },
    ] : [withLabel];
    // The wide boundary stays RIGHT; dependencies are layered below it in
    // the outer graph. A shared south port joins their two routed sections.
    const port: ElkPort | undefined = below && !external.has(from) && external.has(to)
      ? { id: `exit:${i}`, width: 0, height: 0, layoutOptions: { "elk.port.side": "SOUTH" } } : undefined;
    const sourcePort: ElkPort | undefined = port
      ? { id: `exit-source:${i}`, width: 0, height: 0, layoutOptions: { "elk.port.side": "SOUTH" } } : undefined;
    const inner = port && sourcePort ? [{ ...link, id: `boundary:${i}`, sources: [sourcePort.id], targets: [port.id] }] : internal ? links : [];
    const outer = port ? [{ ...withLabel, sources: [port.id] }] : internal ? [] : links;
    return { inner, outer, inlineNode, label, reverse, internal, port, from, to, sourcePort };
  });

  const children = (outside: boolean): ElkNode[] => boxes
    .filter(({ node }) => external.has(node.id) === outside)
    .sort((a, b) => byPosition(a.node, b.node))
    .map(({ node, w, h }, i) => {
      const ports = flow.flatMap(({ from, sourcePort }) => from === node.id && sourcePort ? [sourcePort] : []);
      // In wide mode keep modeled entry points and terminal stores in the
      // first and last columns. The sweep still places other nodes.
      const layoutOptions: LayoutOptions = {};
      if (ports.length) layoutOptions["elk.portConstraints"] = "FIXED_SIDE";
      if ((i === 0 || !narrow) && node.col === 0 && !outside && !edges.some(({ from, to }) => to === node.id && !external.has(from))) {
        layoutOptions["elk.layered.layering.layerConstraint"] = "FIRST";
      } else if (!narrow && node.kind === "store" && node.col === finalColumn && !edges.some(({ from }) => from === node.id)) {
        layoutOptions["elk.layered.layering.layerConstraint"] = "LAST";
      }
      return { id: nodeId(node.id), width: w, height: h, ports, layoutOptions };
    });
  const titleAdvance = mono(16);
  let title = wrap(system, narrow ? 200 : 232, titleAdvance);
  const graph = (titleHeight: number): ElkNode => ({
    id: "diagram",
    layoutOptions: {
      ...options,
      ...(below ? { "elk.direction": "DOWN", "elk.layered.spacing.nodeNodeBetweenLayers": "26" } : {}),
      "elk.hierarchyHandling": "INCLUDE_CHILDREN",
      "elk.padding": "[top=2,left=2,bottom=2,right=2]",
    },
    children: [{
      id: "system",
      children: [...children(false), ...(narrow ? flow.filter(({ internal }) => internal).map(({ inlineNode }) => inlineNode) : [])],
      edges: flow.flatMap(({ inner }) => inner),
      ports: flow.flatMap(({ port }) => port ? [port] : []),
      layoutOptions: {
        ...options,
        "elk.hierarchyHandling": below ? "SEPARATE_CHILDREN" : "INCLUDE_CHILDREN",
        ...(below ? { "elk.portConstraints": "FIXED_SIDE" } : {}),
        "elk.padding": `[top=${28 + titleHeight},left=${boundaryInset},bottom=${boundaryInset},right=${boundaryInset}]`,
      },
    }, ...children(true), ...(narrow ? flow.filter(({ internal }) => !internal).map(({ inlineNode }) => inlineNode) : [])],
    edges: flow.flatMap(({ outer }) => outer),
  });
  const place = async (lineCount: number) => {
    const result = await elk.layout(structuredClone(graph(lineCount * titlePitch)));
    const compound = result.children?.find(({ id }) => id === "system");
    if (!compound) throw new Error("ELK did not place the architecture boundary");
    return { result, compound, boundary: shape(compound) };
  };
  let { result, compound, boundary } = await place(title.length);
  if (title.some((line) => measure(line, titleAdvance) > boundary.w - 2 * boundaryInset)) {
    // At least one internal node fits between the boundary insets. Use its
    // width as a lower bound that still holds after ELK reserves more height.
    const fitted = wrap(system, nodeWidth, titleAdvance);
    if (fitted.length !== title.length) ({ result, compound, boundary } = await place(fitted.length));
    title = fitted;
  }
  const systemLines = title.map((text, i): Line => ({ text, style: "system", x: boundary.x + boundaryInset, y: boundary.y + 27 + i * titlePitch }));
  const zero = { x: 0, y: 0 };
  const located = new Map<string, Rect>();
  for (const [items, origin] of [[compound.children, boundary], [result.children, zero]] as const) {
    for (const item of items ?? []) {
      const rect = shape(item);
      located.set(item.id, { ...rect, ...offset(origin, rect) });
    }
  }
  const placedEdges = new Map([...(compound.edges ?? []), ...(result.edges ?? [])].map((link) => [link.id, link]));
  const routePoints = ({ id }: ElkExtendedEdge, origin: Point) => {
    const sections = placedEdges.get(id)?.sections;
    if (!sections?.length) throw new Error(`ELK did not route architecture edge ${id}`);
    // Follow compound sections in order so the arrow points to the real target.
    const byId = new Map(sections.map((section) => [section.id, section]));
    const points: Point[] = [];
    for (let section = sections.find(({ incomingSections }) => !incomingSections?.length); section;
      section = byId.get(section.outgoingSections?.[0] ?? "")) {
      points.push(...[section.startPoint, ...section.bendPoints ?? [], section.endPoint].map((p) => offset(origin, p)));
    }
    return points;
  };
  const routes = flow.map(({ inner, outer, inlineNode, label, reverse }) => {
    const points = [...inner.flatMap((link) => routePoints(link, boundary)), ...outer.flatMap((link) => routePoints(link, zero))];
    const placed = placedEdges.get((outer[0] ?? inner[0])!.id)?.labels?.[0];
    const origin = outer.length ? zero : boundary;
    const rect = placed && shape(placed);
    const labelBox = rect ? { ...rect, ...offset(origin, rect) } : located.get(inlineNode.id);
    if (!labelBox) throw new Error(`ELK did not place architecture label ${inlineNode.id}`);
    const lines = label.lines.map(({ text, style }, i): Line => ({
      text, style, x: labelBox.x + labelBox.w / 2, y: labelBox.y + labelInset + 12 + i * labelPitch,
    }));
    return { points: reverse ? points.reverse() : points, labelBox, lines };
  });
  if (right) {
    const adjacent = (result.children ?? []).filter((item) => item !== compound).map(shape);
    // Align the drawn bottom edges without moving routes or enclosing any
    // external node. A low port can otherwise leave a band under the system.
    if (adjacent.every(({ x }) => x >= boundary.x + boundary.w)) {
      const rowBottom = Math.max(...adjacent.map(({ y, h }) => y + h), ...routes.map(({ labelBox }) => labelBox.y + labelBox.h));
      boundary.h = Math.max(boundary.h, rowBottom - boundary.y);
    }
  }
  return {
    width: Math.ceil(result.width ?? 0), height: Math.ceil(result.height ?? 0), boundary, systemLines, routes,
    bends: routes.reduce((total, { points }) => total + countBends(points), 0),
    boxes: boxes.map((box) => {
      const position = located.get(nodeId(box.node.id));
      if (!position) throw new Error(`ELK did not place architecture node ${box.node.id}`);
      return { ...box, ...position };
    }),
  };
}

// Single-column narrow layout for high fan-in hubs (e.g. 4 clients -> 1 API):
// pairs each client directly above its label and routes non-adjacent edges down
// dedicated nested side rails with zero crossings and zero zig-zags.
function layoutPairedNarrow(
  { nodes, edges, system }: Architecture,
  external: Set<string>,
  internalInDegree: Map<string, number>,
) {
  const nodeWidth = 224;
  const railGap = 10;
  const vGap = 16;
  const boxes = nodes.map((node) => makeBox(node, nodeWidth));
  const boxById = new Map(boxes.map((box) => [box.node.id, box]));
  const flows = edges.map((edge, i) => {
    const reverse = external.has(edge.from) && !external.has(edge.to);
    const from = reverse ? edge.to : edge.from;
    const to = reverse ? edge.from : edge.to;
    const internal = !external.has(from) && !external.has(to);
    return { index: i, from, to, reverse, internal, label: makeLabel(edge, 168), labelId: `label:${i}` };
  });

  const internalNodes = boxes.filter(({ node }) => !external.has(node.id)).sort((a, b) => byPosition(a.node, b.node));
  const positionRank = new Map(internalNodes.map(({ node }, i) => [node.id, i]));
  const hasExternalOut = new Set(flows.filter(({ internal }) => !internal).map(({ from }) => from));
  const internalOut = new Map<string, typeof flows>();
  const internalIn = new Map<string, typeof flows>();
  for (const item of flows) {
    if (!item.internal) continue;
    internalOut.set(item.from, [...(internalOut.get(item.from) ?? []), item]);
    internalIn.set(item.to, [...(internalIn.get(item.to) ?? []), item]);
  }

  const remainingIn = new Map(internalNodes.map(({ node }) => [node.id, (internalIn.get(node.id) ?? []).length]));
  const emittedLabels = new Set<string>();
  const innerOrder: ({ kind: "node"; id: string } | { kind: "label"; index: number })[] = [];
  const ready = internalNodes.filter(({ node }) => remainingIn.get(node.id) === 0).map(({ node }) => node.id);
  const sortReady = () => ready.sort((a, b) => {
    const aSrc = (internalInDegree.get(a) ?? 0) === 0 ? 0 : 1;
    const bSrc = (internalInDegree.get(b) ?? 0) === 0 ? 0 : 1;
    if (aSrc !== bSrc) return aSrc - bSrc;
    if (aSrc === 0) {
      const aExt = hasExternalOut.has(a) ? 1 : 0;
      const bExt = hasExternalOut.has(b) ? 1 : 0;
      if (aExt !== bExt) return aExt - bExt;
      return (positionRank.get(b) ?? 0) - (positionRank.get(a) ?? 0);
    }
    return (positionRank.get(a) ?? 0) - (positionRank.get(b) ?? 0);
  });
  while (ready.length) {
    sortReady();
    const id = ready.shift()!;
    for (const incoming of internalIn.get(id) ?? []) {
      if (!emittedLabels.has(incoming.labelId)) {
        emittedLabels.add(incoming.labelId);
        innerOrder.push({ kind: "label", index: incoming.index });
      }
    }
    innerOrder.push({ kind: "node", id });
    const isSource = (internalInDegree.get(id) ?? 0) === 0;
    for (const outgoing of internalOut.get(id) ?? []) {
      if (isSource && !emittedLabels.has(outgoing.labelId)) {
        emittedLabels.add(outgoing.labelId);
        innerOrder.push({ kind: "label", index: outgoing.index });
      }
      const next = (remainingIn.get(outgoing.to) ?? 1) - 1;
      remainingIn.set(outgoing.to, next);
      if (next === 0) ready.push(outgoing.to);
    }
  }

  const innerPos = new Map<string, number>();
  innerOrder.forEach((item, i) => {
    if (item.kind === "node") innerPos.set(item.id, i);
  });
  const externalNodes = boxes
    .filter(({ node }) => external.has(node.id))
    .sort((a, b) => {
      const aSrc = Math.max(...flows.filter(({ internal, to }) => !internal && to === a.node.id).map(({ from }) => innerPos.get(from) ?? -1));
      const bSrc = Math.max(...flows.filter(({ internal, to }) => !internal && to === b.node.id).map(({ from }) => innerPos.get(from) ?? -1));
      return bSrc - aSrc || byPosition(a.node, b.node);
    });
  const outerOrder: ({ kind: "node"; id: string } | { kind: "label"; index: number })[] = [];
  for (const { node } of externalNodes) {
    for (const item of flows) {
      if (!item.internal && item.to === node.id) outerOrder.push({ kind: "label", index: item.index });
    }
    outerOrder.push({ kind: "node", id: node.id });
  }

  // Classify non-adjacent edges into upper fan-in right rails, lower right rails,
  // and left rails (external edges leaving a non-hub internal node).
  const fullOrder = [...innerOrder, ...outerOrder];
  const slotOf = (kind: "node" | "label", key: string | number) =>
    fullOrder.findIndex((item) => (item.kind === "node" ? kind === "node" && item.id === key : kind === "label" && item.index === key));
  const isAdjacent = (flow: (typeof flows)[number]) => {
    const f = slotOf("node", flow.from);
    const l = slotOf("label", flow.index);
    const t = slotOf("node", flow.to);
    return l === f + 1 && t === l + 1;
  };
  const hubId = [...internalInDegree.entries()].sort((a, b) => b[1] - a[1])[0]![0];
  const upperRight = flows
    .filter((f) => f.internal && f.to === hubId && !isAdjacent(f))
    .sort((a, b) => slotOf("node", b.from) - slotOf("node", a.from));
  const lowerRight = flows
    .filter((f) => f.from === hubId && !isAdjacent(f))
    .sort((a, b) => slotOf("node", a.to) - slotOf("node", b.to));
  const leftRails = flows
    .filter((f) => !isAdjacent(f) && f.to !== hubId && f.from !== hubId)
    .sort((a, b) => slotOf("node", a.to) - slotOf("node", b.to));

  const leftMargin = leftRails.length ? 8 + leftRails.length * railGap : 0;
  const rightTrackCount = Math.max(upperRight.length, lowerRight.length);
  const rightMargin = rightTrackCount ? 8 + rightTrackCount * railGap : 0;
  const totalWidth = 4 + 2 * boundaryInset + leftMargin + nodeWidth + rightMargin;
  const boxX = 2 + boundaryInset + leftMargin;
  const centerX = boxX + nodeWidth / 2;

  const titleAdvance = mono(16);
  const title = wrap(system, totalWidth - 4 - 2 * boundaryInset, titleAdvance);
  const titleHeight = title.length * titlePitch;

  const nodeRects = new Map<string, Rect>();
  const labelRects = new Map<number, Rect>();
  let y = 2 + 28 + titleHeight;
  for (const item of innerOrder) {
    if (item.kind === "node") {
      const box = boxById.get(item.id)!;
      nodeRects.set(item.id, { x: boxX, y, w: box.w, h: box.h });
      y += box.h + vGap;
    } else {
      const { label } = flows[item.index]!;
      labelRects.set(item.index, { x: centerX - label.w / 2, y, w: label.w, h: label.h });
      y += label.h + vGap;
    }
  }
  const boundary: Rect = { x: 2, y: 2, w: totalWidth - 4, h: y - vGap + boundaryInset - 2 };
  const systemLines = title.map((text, i): Line => ({
    text, style: "system", x: boundary.x + boundaryInset, y: boundary.y + 27 + i * titlePitch,
  }));

  let outerY = boundary.y + boundary.h + vGap + 4;
  for (const item of outerOrder) {
    if (item.kind === "node") {
      const box = boxById.get(item.id)!;
      nodeRects.set(item.id, { x: boxX, y: outerY, w: box.w, h: box.h });
      outerY += box.h + vGap;
    } else {
      const { label } = flows[item.index]!;
      labelRects.set(item.index, { x: centerX - label.w / 2, y: outerY, w: label.w, h: label.h });
      outerY += label.h + vGap;
    }
  }
  const totalHeight = Math.ceil(outerY - vGap + 6);

  const upperTrack = new Map(upperRight.map((f, i) => [f.index, i]));
  const lowerTrack = new Map(lowerRight.map((f, i) => [f.index, i]));
  const leftTrack = new Map(leftRails.map((f, i) => [f.index, i]));

  const routes = flows.map((flow) => {
    const fromRect = nodeRects.get(flow.from)!;
    const toRect = nodeRects.get(flow.to)!;
    const labelBox = labelRects.get(flow.index)!;
    const labelMidY = labelBox.y + labelBox.h / 2;
    let points: Point[];

    if (isAdjacent(flow)) {
      points = [
        { x: centerX, y: fromRect.y + fromRect.h },
        { x: centerX, y: toRect.y },
      ];
    } else if (upperTrack.has(flow.index)) {
      const track = upperTrack.get(flow.index)!;
      const railX = boxX + nodeWidth + 10 + track * railGap;
      const portSpan = Math.max(12, Math.min(20, Math.floor((toRect.h * 0.45) / Math.max(1, upperRight.length))));
      const portY = toRect.y + 18 + track * portSpan;
      points = [
        { x: centerX, y: fromRect.y + fromRect.h },
        { x: centerX, y: labelMidY },
        { x: railX, y: labelMidY },
        { x: railX, y: portY },
        { x: toRect.x + toRect.w, y: portY },
      ];
    } else if (lowerTrack.has(flow.index)) {
      const track = lowerTrack.get(flow.index)!;
      const railX = boxX + nodeWidth + 10 + track * railGap;
      // Outer tracks exit higher on the hub's right edge so horizontal exits never cross inner vertical rails.
      const portY = fromRect.y + fromRect.h - 14 - track * 16;
      points = [
        { x: fromRect.x + fromRect.w, y: portY },
        { x: railX, y: portY },
        { x: railX, y: labelMidY },
        { x: centerX, y: labelMidY },
        { x: centerX, y: toRect.y },
      ];
    } else {
      const track = leftTrack.get(flow.index) ?? 0;
      const railX = boxX - 10 - track * railGap;
      const portY = fromRect.y + fromRect.h / 2;
      points = [
        { x: fromRect.x, y: portY },
        { x: railX, y: portY },
        { x: railX, y: labelMidY },
        { x: centerX, y: labelMidY },
        { x: centerX, y: toRect.y },
      ];
    }
    const lines = flow.label.lines.map(({ text, style }, i): Line => ({
      text, style, x: labelBox.x + labelBox.w / 2, y: labelBox.y + labelInset + 12 + i * labelPitch,
    }));
    return { points: flow.reverse ? points.reverse() : points, labelBox, lines };
  });

  const placedBoxes = boxes.map((box) => ({ ...box, ...nodeRects.get(box.node.id)! }));
  for (const [i, { points }] of routes.entries()) {
    const { from, to } = edges[i]!;
    for (let k = 0; k < points.length - 1; k++) {
      const p1 = points[k]!, p2 = points[k + 1]!;
      for (const box of placedBoxes) {
        if (box.node.id === from || box.node.id === to) continue;
        const hitH = Math.abs(p1.y - p2.y) < 1e-4 && p1.y > box.y + 1 && p1.y < box.y + box.h - 1 && Math.max(p1.x, p2.x) > box.x + 1 && Math.min(p1.x, p2.x) < box.x + box.w - 1;
        const hitV = Math.abs(p1.x - p2.x) < 1e-4 && p1.x > box.x + 1 && p1.x < box.x + box.w - 1 && Math.max(p1.y, p2.y) > box.y + 1 && Math.min(p1.y, p2.y) < box.y + box.h - 1;
        if (hitH || hitV) return undefined;
      }
    }
  }
  return {
    width: Math.ceil(totalWidth),
    height: totalHeight,
    boundary,
    systemLines,
    routes,
    bends: routes.reduce((total, { points }) => total + countBends(points), 0),
    boxes: placedBoxes,
  };
}
