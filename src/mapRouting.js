// Orthogonal tracks run through the gutters of the fixed packing. The lattice
// includes card ports and leaves an exterior track on each side of the diagram.
const step = 16, inset = step / 2;

class Frontier {
  constructor() { this.items = []; }
  push(entry) {
    const heap = this.items;
    let i = heap.length;
    heap.push(entry);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heap[parent].rank <= entry.rank) break;
      heap[i] = heap[parent];
      i = parent;
    }
    heap[i] = entry;
  }
  pop() {
    const heap = this.items, first = heap[0], last = heap.pop();
    if (heap.length) {
      let i = 0, child = 1;
      while (child < heap.length) {
        if (child + 1 < heap.length && heap[child + 1].rank < heap[child].rank) child++;
        if (last.rank <= heap[child].rank) break;
        heap[i] = heap[child];
        i = child;
        child = 2 * i + 1;
      }
      heap[i] = last;
    }
    return first;
  }
}

function routingGrid(packing, obstacles) {
  const cols = packing.width / step, rows = packing.height / step;
  const blocked = new Uint8Array(cols * rows);
  for (const box of obstacles) {
    const left = Math.max(0, Math.ceil((box.x - 3 - inset) / step));
    const top = Math.max(0, Math.ceil((box.y - 3 - inset) / step));
    const right = Math.min(cols - 1, Math.floor((box.x + box.width + 3 - inset) / step));
    const bottom = Math.min(rows - 1, Math.floor((box.y + box.height + 3 - inset) / step));
    for (let y = top; y <= bottom; y++) blocked.fill(1, y * cols + left, y * cols + right + 1);
  }
  return { cols, blocked, occupied: new Uint16Array(blocked.length),
    cell: (x, y) => (y - inset) / step * cols + (x - inset) / step,
    point: cell => ({ x: cell % cols * step + inset, y: Math.floor(cell / cols) * step + inset }) };
}

function ports(node, grid, w, h) {
  const result = [];
  for (const axis of [0, 1]) {
    for (const side of [-1, 1]) {
      for (const offset of [0, -step, step]) {
        const x = node.x + (axis === 0 ? side * w / 2 : offset);
        const y = node.y + (axis === 1 ? side * h / 2 : offset);
        const cell = grid.cell(x + (axis === 0 ? side * step : 0), y + (axis === 1 ? side * step : 0));
        if (!grid.blocked[cell]) result.push({ cell, axis, tip: { x, y }, cost: Math.abs(offset) / 2 });
      }
    }
  }
  return result;
}

function simplify(points) {
  const result = [];
  for (const p of points) {
    const a = result.at(-2), b = result.at(-1);
    if (a && ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y))) result.pop();
    result.push(p);
  }
  return result;
}

function route(grid, starts, ends, target, region, w, h) {
  const { cols, blocked, occupied } = grid;
  const costs = new Float64Array(2 * blocked.length).fill(Infinity);
  const parent = new Int32Array(costs.length).fill(-1);
  const queue = new Frontier();
  const destinations = new Map(ends.map(port => [port.cell, port]));
  function offer(cell, axis, cost, previous) {
    const state = 2 * cell + axis;
    if (cost >= costs[state]) return;
    costs[state] = cost;
    parent[state] = previous;
    const p = grid.point(cell);
    const remaining = Math.max(0, Math.abs(p.x - target.x) - w / 2 - step) +
      Math.max(0, Math.abs(p.y - target.y) - h / 2 - step);
    queue.push({ state, cost, rank: cost + remaining });
  }
  for (const p of starts) offer(p.cell, p.axis, p.cost + occupied[p.cell] * 320, -1);
  let best = Infinity, finish;
  while (queue.items.length) {
    const { state, cost, rank } = queue.pop();
    if (rank >= best) break;
    if (cost !== costs[state]) continue;
    const cell = state >> 1, axis = state & 1, end = destinations.get(cell);
    if (end) {
      const total = cost + end.cost + (axis === end.axis ? 0 : 20);
      if (total < best) { best = total; finish = state; }
    }
    for (const delta of [-1, 1, -cols, cols]) {
      const next = cell + delta, nextAxis = Math.abs(delta) === 1 ? 0 : 1;
      if (next < 0 || next >= blocked.length || blocked[next]) continue;
      if (!nextAxis && Math.floor(cell / cols) !== Math.floor(next / cols)) continue;
      if (region) {
        const p = grid.point(next);
        if (p.x < region.x || p.x > region.x + region.width || p.y < region.y || p.y > region.y + region.height) continue;
      }
      offer(next, nextAxis, cost + step + (axis === nextAxis ? 0 : 20) + occupied[next] * 320, state);
    }
  }
  if (finish === undefined) throw new Error('No track connects the two concept cards.');
  const cells = [];
  let first = finish;
  for (let state = finish; state >= 0; state = parent[state]) { cells.push(state >> 1); first = state; }
  cells.reverse();
  const start = starts.find(p => 2 * p.cell + p.axis === first);
  const end = destinations.get(finish >> 1);
  const crossing = cells.some(cell => occupied[cell] > 0);
  for (const cell of cells) occupied[cell]++;
  return { points: simplify([start.tip, ...cells.map(grid.point), end.tip]), crossing };
}

function overlaps(a, b) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function labelEdges(edges, links, packing, obstacles) {
  const labels = [];
  const paths = edges.map(({ points }) => points.slice(1).map((b, i) => {
    const a = points[i];
    return { a, b, x: Math.min(a.x, b.x) - 1, y: Math.min(a.y, b.y) - 1,
      width: Math.abs(b.x - a.x) + 2, height: Math.abs(b.y - a.y) + 2 };
  }));
  edges.forEach((edge, i) => {
    const width = Math.min(packing.width - 4, 10 + 7 * Array.from(links[i].verb).length), height = 16;
    let best, least = Infinity;
    function consider(x, y, cost) {
      x = Math.max(width / 2, Math.min(packing.width - width / 2, x));
      y = Math.max(height / 2, Math.min(packing.height - height / 2, y));
      const box = { x: x - width / 2, y: y - height / 2, width, height };
      if (cost >= least || obstacles.some(other => overlaps(box, other))) return;
      if (labels.some(other => overlaps(box, other))) cost += 1000;
      if (paths.some((segments, j) => i !== j && segments.some(s => overlaps(box, s)))) cost += 60;
      if (cost < least) { best = box; least = cost; }
    }
    for (const { a, b } of [...paths[i]].sort((s, t) => t.width + t.height - s.width - s.height)) {
      for (const t of [.5, .3, .7]) {
        for (const dy of [0, -12, 12, -32, 32, -52, 52]) {
          consider(a.x + t * (b.x - a.x), a.y + t * (b.y - a.y) + dy, Math.abs(dy) + Math.abs(t - .5));
        }
      }
      if (!least) break;
    }
    if (!best || least >= 1000) {
      // Short links and crowded junctions can need a label in a neighboring gutter.
      for (let y = inset; y < packing.height; y += step) {
        for (let x = inset; x < packing.width; x += step) {
          const distance = Math.min(...paths[i].map(s => Math.max(s.x - x, x - s.x - s.width, 0) +
            Math.max(s.y - y, y - s.y - s.height, 0)));
          consider(x, y, 42 + distance);
        }
      }
    }
    labels.push(best);
    edge.label = { x: best.x + width / 2, y: best.y + height / 2 };
  });
}

function routeEdges(links, packing, w, h) {
  if (!links.length) return [];
  const { nodes, regions } = packing;
  const obstacles = nodes.map(p => ({ x: p.x - w / 2, y: p.y - h / 2, width: w, height: h }));
  obstacles.push(...regions.map(r => r.heading));
  const grid = routingGrid(packing, obstacles);
  const terminals = nodes.map(p => ports(p, grid, w, h));
  const area = [];
  for (const r of regions) for (const i of r.indices) area[i] = r;
  // Give short links of a spanning forest first choice of tracks.
  const order = links.map(({ from, to }, i) => ({ i, from, to,
    length: Math.abs(nodes[from].x - nodes[to].x) + Math.abs(nodes[from].y - nodes[to].y) }));
  order.sort((a, b) => a.length - b.length || a.i - b.i);
  const roots = nodes.map((_, i) => i);
  function root(i) {
    while (i !== roots[i]) { roots[i] = roots[roots[i]]; i = roots[i]; }
    return i;
  }
  for (const e of order) {
    const a = root(e.from), b = root(e.to);
    e.tree = a !== b;
    roots[a] = b;
  }
  order.sort((a, b) => Number(b.tree) - Number(a.tree));
  const edges = [];
  for (const { i, from, to } of order) {
    edges[i] = route(grid, terminals[from], terminals[to], nodes[to], area[from] === area[to] ? area[from] : null, w, h);
  }
  labelEdges(edges, links, packing, obstacles);
  return edges;
}

module.exports = { routeEdges };
