const { routeEdges } = require('./mapRouting');

const nodeWidth = 128, nodeHeight = 64;
const columnPitch = nodeWidth + 80, rowPitch = nodeHeight + 80;

// Enumerate rectangular rows of cards for each area, then pack adjacent areas
// beside or below one another. Only nondominated footprints can improve a parent.
function packAreas(groups) {
  const memo = new Map();
  function candidates(start, end) {
    const key = start + ',' + end;
    if (memo.has(key)) return memo.get(key);
    const byWidth = new Map();
    function offer(shape) {
      const prev = byWidth.get(shape.cols);
      if (!prev || shape.rows < prev.rows || (shape.rows === prev.rows && shape.penalty < prev.penalty)) {
        byWidth.set(shape.cols, shape);
      }
    }
    if (end === start + 1) {
      const group = groups[start], n = group.indices.length;
      for (let cols = 1; cols <= n; cols++) {
        const rows = Math.ceil(n / cols);
        const ratio = cols * columnPitch / (rows * rowPitch);
        offer({ cols, rows, group, penalty: cols * rows - n + Math.abs(Math.log(ratio)) });
      }
    } else {
      for (let split = start + 1; split < end; split++) {
        for (const a of candidates(start, split)) {
          for (const b of candidates(split, end)) {
            const penalty = a.penalty + b.penalty;
            offer({ cols: a.cols + b.cols, rows: Math.max(a.rows, b.rows), a, b, sideBySide: true, penalty });
            offer({ cols: Math.max(a.cols, b.cols), rows: a.rows + b.rows, a, b, sideBySide: false, penalty });
          }
        }
      }
    }
    let rows = Infinity;
    const frontier = [...byWidth.values()].sort((a, b) => a.cols - b.cols).filter(shape => {
      if (shape.rows >= rows) return false;
      rows = shape.rows;
      return true;
    });
    memo.set(key, frontier);
    return frontier;
  }
  function cost(s) {
    const aspect = s.cols * columnPitch / (s.rows * rowPitch);
    return s.cols * s.rows * (1 + 0.3 * Math.abs(Math.log(aspect / 0.9))) + s.penalty * 0.05;
  }
  return candidates(0, groups.length).reduce((best, s) => cost(s) < cost(best) ? s : best);
}

function placeNodes(cards) {
  const byArea = new Map();
  cards.forEach((card, index) => {
    const area = card.area ?? 'unassigned';
    if (!byArea.has(area)) byArea.set(area, { area, indices: [] });
    byArea.get(area).indices.push(index);
  });
  const nodes = [], regions = [];
  if (!cards.length) return { nodes, regions, width: columnPitch, height: rowPitch };
  const root = packAreas([...byArea.values()]);
  function place(shape, col, row) {
    if (!shape.group) {
      place(shape.a, col, row);
      place(shape.b, col + (shape.sideBySide ? shape.a.cols : 0), row + (shape.sideBySide ? 0 : shape.a.rows));
      return;
    }
    const { area, indices } = shape.group;
    const x = col * columnPitch + 4, y = row * rowPitch + 4;
    const width = shape.cols * columnPitch - 8, height = shape.rows * rowPitch - 8;
    const heading = { x: x + 10, y: y + 6, width: Math.min(width - 20, 188), height: 18 };
    regions.push({ area, indices, x, y, width, height, heading });
    indices.forEach((index, i) => {
      nodes[index] = { x: (col + i % shape.cols + .5) * columnPitch,
        y: (row + Math.floor(i / shape.cols) + .5) * rowPitch };
    });
  }
  place(root, 0, 0);
  return { nodes, regions, width: root.cols * columnPitch, height: root.rows * rowPitch };
}

function layoutMap(input) {
  const packing = placeNodes(input.nodes);
  return { ...packing, edges: routeEdges(input.edges, packing, nodeWidth, nodeHeight) };
}

module.exports = { layoutMap, nodeWidth, nodeHeight, columnPitch, rowPitch };
