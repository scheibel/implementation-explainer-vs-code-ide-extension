const { comparePositions } = require('./conceptReport');
const { escapeText } = require('./explanationView');

const mapLocationCommand = 'implementationExplainer.mapLocation';

// Interleaving endpoints force two arcs on the same side of a line to cross.
function crosses(a, b) {
  return (a.low < b.low && b.low < a.high && a.high < b.high) ||
    (b.low < a.low && a.low < b.high && b.high < a.high);
}

function layoutMap(concepts, relations) {
  const ordered = [...concepts].sort((a, b) =>
    comparePositions(a.instances[0].range.start, b.instances[0].range.start) || a.id.localeCompare(b.id));
  const neighbors = new Map(ordered.map(node => [node.id, []]));
  const pairs = new Map();
  for (const relation of relations) {
    const { from, to } = relation;
    const key = JSON.stringify([from, to].sort());
    if (!pairs.has(key)) {
      pairs.set(key, { from, to, relations: [] });
      neighbors.get(from).push({ id: to, key });
      neighbors.get(to).push({ id: from, key });
    }
    pairs.get(key).relations.push(relation);
  }

  // A DFS preorder puts each subtree in one contiguous interval. Its forest
  // therefore fits on one side of the spine, including disconnected components.
  const positions = new Map();
  const forest = new Set();
  for (const root of ordered) {
    const stack = [{ id: root.id }];
    while (stack.length) {
      const { id, key } = stack.pop();
      if (positions.has(id)) continue;
      positions.set(id, positions.size);
      if (key) forest.add(key);
      for (const neighbor of neighbors.get(id)) stack.push(neighbor);
    }
  }
  const edges = Array.from(pairs, ([key, pair]) => {
    const a = positions.get(pair.from), b = positions.get(pair.to);
    return { ...pair, low: Math.min(a, b), high: Math.max(a, b), tree: forest.has(key) };
  });
  edges.sort((a, b) => Number(b.tree) - Number(a.tree) || (a.high - a.low) - (b.high - b.low));
  const banks = { left: [], right: [] };
  const overflow = [];
  for (const edge of edges) {
    if (edge.tree || !banks.left.some(other => crosses(edge, other))) edge.side = 'left';
    else if (!banks.right.some(other => crosses(edge, other))) edge.side = 'right';
    else { overflow.push(edge); continue; }
    banks[edge.side].push(edge);
  }
  // Route the exceptions last so they cannot displace any crossing-free edge.
  for (const edge of overflow) {
    const conflicts = bank => bank.filter(other => crosses(edge, other)).length;
    edge.side = conflicts(banks.left) <= conflicts(banks.right) ? 'left' : 'right';
    edge.crossing = true;
    banks[edge.side].push(edge);
  }
  return { nodes: ordered.sort((a, b) => positions.get(a.id) - positions.get(b.id)), edges };
}

function mapLink(report, location) {
  const args = [{ uri: report.documentUri, version: report.documentVersion, ...location }];
  return 'command:' + mapLocationCommand + '?' + encodeURIComponent(JSON.stringify(args));
}

const style = `
  body { font: var(--vscode-font-size)/1.45 var(--vscode-font-family); color: var(--vscode-foreground); }
  main { max-width: 46rem; margin: auto; } h1 { font-size: 1.25rem; overflow-wrap: anywhere; }
  .graph { position: relative; margin: 0 auto; } svg { position: absolute; inset: 0; width: 100%; height: 100%; }
  path.edge { fill: none; stroke: var(--vscode-descriptionForeground); stroke-width: 1.5; }
  .crossing { stroke-dasharray: 4 4; } marker path { fill: var(--vscode-descriptionForeground); }
  .node { position: absolute; left: 22%; width: 56%; box-sizing: border-box; height: 40px;
    display: flex; align-items: center; padding: 0 .65rem; background: var(--vscode-editor-background);
    border: 1px solid var(--vscode-descriptionForeground); border-radius: 4px; text-decoration: none; }
  .node span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .node small { margin-left: auto; padding-left: .4rem; flex-shrink: 0; color: var(--vscode-descriptionForeground); }
  a { color: var(--vscode-textLink-foreground); } a:hover { text-decoration: underline; }
  a:focus-visible { outline: 2px solid var(--vscode-focusBorder); } li { margin: .4rem 0; }
  summary { cursor: pointer; }
  @media (max-width: 400px) {
    .node { padding: 0 .35rem; }
    .node span { white-space: normal; overflow-wrap: anywhere; display: -webkit-box;
      -webkit-line-clamp: 2; -webkit-box-orient: vertical; line-height: 1.15; }
    ul { padding-inline-start: 1.25rem; overflow-wrap: anywhere; }
  } `;

function renderMap(report, message) {
  let content = '<p role="status">' + escapeText(message ?? '') + '</p>';
  if (report) {
    const { nodes, edges } = layoutMap(report.concepts, report.relations);
    const rows = new Map(nodes.map((node, i) => [node.id, i]));
    const spacing = 54, width = 500, height = Math.max(1, nodes.length) * spacing;
    const y = i => spacing * (i + 0.5);
    const maxSpan = edges.reduce((max, edge) => Math.max(max, edge.high - edge.low), 1);
    const paths = edges.map(({ low, high, side, crossing, relations }) => {
      const left = side === 'left', x = left ? 110 : 390;
      const radius = 100 * Math.sqrt((high - low) / maxSpan);
      const d = 'M ' + x + ' ' + y(low) + ' A ' + radius + ' ' + ((y(high) - y(low)) / 2) +
        ' 0 0 ' + (left ? 0 : 1) + ' ' + x + ' ' + y(high);
      const start = relations.some(r => rows.get(r.to) === low) ? ' marker-start="url(#arrow)"' : '';
      const end = relations.some(r => rows.get(r.to) === high) ? ' marker-end="url(#arrow)"' : '';
      return '<path class="edge' + (crossing ? ' crossing' : '') + '" d="' + d + '"' + start + end +
        '><title>' + relations.map(r => escapeText(r.label)).join(' · ') + '</title></path>';
    }).join('');
    const cards = nodes.map(({ id, name, instances }, i) => {
      const line = instances[0].range.start.line + 1;
      const title = escapeText(name).replace(/"/g, '&quot;') + ' · Explain first occurrence on line ' + line;
      return '<a class="node" title="' + title + '" href="' + mapLink(report, { id }) + '" style="top:' + (y(i) - 20) +
        'px"><span>' + escapeText(name) + '</span><small>L' + line + '</small></a>';
    }).join('');
    content = '<h1>' + escapeText(report.path) + '</h1>';
    if (!nodes.length) content += '<p>No concepts found in this file.</p>';
    else content += '<div class="graph" style="height:' + height + 'px"><svg aria-hidden="true" viewBox="0 0 ' +
      width + ' ' + height + '" preserveAspectRatio="none"><defs><marker id="arrow" markerWidth="7" markerHeight="7" ' +
      'refX="7" refY="3.5" orient="auto-start-reverse"><path d="M0 0 L7 3.5 L0 7z"/></marker></defs>' + paths +
      '</svg>' + cards + '</div>';
    if (edges.some(edge => edge.crossing)) content += '<p>Dashed links cross other relationships.</p>';
    if (edges.length) {
      const names = new Map(nodes.map(node => [node.id, escapeText(node.name)]));
      content += '<details open><summary>Relationships (' + report.relations.length + ')</summary><ul>' +
        report.relations.map(({ from, to, label, evidence }) => '<li>' + names.get(from) + ' ' + escapeText(label) +
          ' ' + names.get(to) + ' · <a href="' + mapLink(report, { from, to, label, range: evidence.range }) +
          '">Line ' + (evidence.range.start.line + 1) + '</a></li>').join('') + '</ul></details>';
    }
  }
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">' +
    '<title>File concept map</title><style>' + style + '</style></head><body><main>' + content + '</main></body></html>';
}

module.exports = { layoutMap, renderMap, mapLocationCommand };
