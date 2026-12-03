const { randomBytes } = require('node:crypto');
const { initializeMapViewport } = require('./mapViewport');
const { conceptsByArea, areaLabels, iconPaths } = require('./mapPresentation');
const { nodeWidth, nodeHeight } = require('./mapLayout');
const { escapeText } = require('./explanationView');

const mapLocationCommand = 'implementationExplainer.mapLocation';

function mapLink(report, location) {
  const args = [{ uri: report.documentUri, version: report.documentVersion, ...location }];
  return 'command:' + mapLocationCommand + '?' + encodeURIComponent(JSON.stringify(args));
}

function conceptLink(report, { id, name, instances }) {
  const line = instances[0].range.start.line + 1;
  const title = escapeText(name).replace(/"/g, '&quot;') + ' · Explain first occurrence on line ' + line;
  return '<a class="node" title="' + title + '" href="' + mapLink(report, { id }) + '"' +
    '><span>' + escapeText(name) + '</span><small>L' + line + '</small></a>';
}

function renderHierarchy(report) {
  let html = '';
  for (const [area, concepts] of conceptsByArea(report.concepts)) {
    html += '<details class="area" open><summary>' + areaLabels.get(area) +
      ' (' + concepts.length + ')</summary><ul>' +
      concepts.map(concept => '<li>' + conceptLink(report, concept) + '</li>').join('') + '</ul></details>';
  }
  return '<section class="hierarchy" aria-label="Concepts by expertise area">' + html + '</section>';
}

const style = `
  body { font: var(--vscode-font-size)/1.45 var(--vscode-font-family); color: var(--vscode-foreground); }
  main { max-width: 46rem; margin: auto; } h1 { font-size: 1.25rem; overflow-wrap: anywhere; }
  body:has(#relations:checked) { margin-block: 0; }
  main:has(#relations:checked) { max-width: none; height: 100dvh; display: flex; flex-direction: column; }
  main:has(#relations:checked) .map-heading { display: flex; flex-wrap: wrap; align-items: center; gap: .25rem .8rem; padding-block: .2rem; }
  main:has(#relations:checked) .map-heading h1 { margin: 0; }
  main:has(#relations:checked) .layout { margin: 0; }
  .relations { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; }
  .relations details { flex: 0 0 auto; max-height: 35%; overflow: auto; margin-block: .4rem; }
  .relations p { margin-block: .3rem; }
  .canvas { position: relative; flex: 1 1 0; min-height: 24px; overflow: clip; cursor: grab; touch-action: none; user-select: none; }
  .canvas.panning, .canvas.panning * { cursor: grabbing; }
  .plot { position: absolute; inset: 0; width: 100%; height: 100%; }
  .map-controls { display: flex; gap: .3rem; justify-content: flex-end; margin-left: auto; }
  .map-controls button { font: inherit; color: var(--vscode-foreground); background: transparent; padding: 2px 6px;
    min-width: 24px; cursor: pointer; border: 1px solid var(--vscode-widget-border, var(--vscode-descriptionForeground)); border-radius: 3px; }
  .map-controls button:hover { background: var(--vscode-toolbar-hoverBackground); }
  .edge { fill: none; stroke: var(--vscode-descriptionForeground); stroke-width: 1.5; }
  .crossing { stroke-dasharray: 4 4; } marker path { fill: var(--vscode-descriptionForeground); }
  .verb { fill: var(--vscode-foreground); stroke: var(--vscode-sideBar-background); stroke-width: 5px;
    paint-order: stroke; stroke-linejoin: round; font-size: 11px; text-anchor: middle; }
  .card { display: flex; position: relative; text-decoration: none; box-sizing: border-box; width: 100%; height: 100%; border-radius: 8px;
    border: 1px solid var(--vscode-descriptionForeground); background: var(--vscode-editor-background);
    padding: 2px 6px; flex-direction: column; align-items: center; justify-content: center; gap: 1px;
    text-align: center; color: var(--vscode-foreground); font-size: 12px; line-height: 14px; font-weight: 600; }
  .card:hover, .card:focus-visible { background: var(--vscode-list-hoverBackground); border-color: var(--vscode-focusBorder); }
  .card:focus-visible { outline-offset: -3px; }
  .card span { overflow-wrap: anywhere; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .card svg { flex: none; color: var(--vscode-textLink-foreground); }
  .region { color: var(--vscode-descriptionForeground); pointer-events: none; }
  .region.programmingLanguages { color: var(--vscode-charts-blue, var(--vscode-textLink-foreground)); }
  .region.programmingTheory { color: var(--vscode-charts-purple, var(--vscode-textLink-foreground)); }
  .region.domainKnowledge { color: var(--vscode-charts-green, var(--vscode-textLink-foreground)); }
  .region.projectTechnologies { color: var(--vscode-charts-orange, var(--vscode-textLink-foreground)); }
  .region rect { fill: currentColor; fill-opacity: .07; stroke: currentColor; stroke-opacity: .65; }
  .region text { fill: var(--vscode-foreground); font-size: 11px; font-weight: 600; }
  .node { display: flex; align-items: center; padding: .3rem .5rem; text-decoration: none; }
  .node small { margin-left: auto; padding-left: .4rem; flex-shrink: 0; color: var(--vscode-descriptionForeground); }
  a { color: var(--vscode-textLink-foreground); } a:hover { text-decoration: underline; }
  :focus-visible { outline: 2px solid var(--vscode-focusBorder); } li { margin: .4rem 0; }
  summary { cursor: pointer; }
  .area { margin: .7rem 0; }
  .area summary { font-weight: 600; }
  .area ul { list-style: none; padding: 0; margin: .3rem 0 0 .4rem; }
  .area li { position: relative; margin: 0; padding-left: .8rem; }
  .area li::before, .area li::after { content: ''; position: absolute; left: 0; width: .75rem; top: 0;
    height: 50%; border-left: 1px solid var(--vscode-tree-indentGuidesStroke); }
  .area li::before { border-bottom: 1px solid var(--vscode-tree-indentGuidesStroke); }
  .area li::after { top: 50%; } .area li:last-child::after { display: none; }
  .area .node span { overflow-wrap: anywhere; }
  .area .node:hover { background: var(--vscode-list-hoverBackground); }
  .layout { border: 0; margin: 0 0 .8rem; padding: 0; display: flex; flex-wrap: wrap; gap: .3rem .75rem; }
  .layout label { cursor: pointer; display: inline-flex; align-items: center; gap: .25rem; }
  .layout input { margin: 0; accent-color: var(--vscode-focusBorder); }
  main:has(#areas:checked) .map-controls, main:has(#areas:checked) .relations, main:has(#relations:checked) .hierarchy { display: none; }
  @media (max-height: 200px) and (max-width: 500px) {
    main:has(#relations:checked) h1 { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  }
  @media (max-width: 400px) {
    ul { padding-inline-start: 1.25rem; overflow-wrap: anywhere; }
  } `;

function renderFigure(report, input, drawing) {
  const regions = drawing.regions.map(({ area, indices, x, y, width, height, heading }) =>
    '<g class="region ' + area + '" aria-hidden="true"><rect x="' + x + '" y="' + y + '" width="' + width +
    '" height="' + height + '" rx="8"/><text x="' + heading.x + '" y="' + (heading.y + 13) + '">' +
    areaLabels.get(area) + ' · ' + indices.length + '</text></g>');
  const paths = [], labels = [];
  drawing.edges.forEach(({ points, label, crossing }, i) => {
    const d = points.map((p, i) => (i ? 'L' : 'M') + p.x + ' ' + p.y).join(' ');
    const verb = escapeText(input.edges[i].verb);
    paths.push('<path class="edge' + (crossing ? ' crossing' : '') + '" d="' + d + '" marker-end="url(#arrow)"/>');
    labels.push('<text class="verb" x="' + label.x + '" y="' + (label.y + 4) + '">' + verb + '</text>');
  });
  const concepts = new Map(report.concepts.map(c => [c.id, c]));
  const cards = input.nodes.map(({ id, label, icon }, i) => {
    const { x, y } = drawing.nodes[i], concept = concepts.get(id);
    const title = 'Open ' + concept.name + ' on line ' + (concept.instances[0].range.start.line + 1);
    const attr = escapeText(title).replace(/"/g, '&quot;');
    return '<foreignObject x="' + (x - nodeWidth / 2) + '" y="' + (y - nodeHeight / 2) + '" width="' + nodeWidth +
      '" height="' + nodeHeight + '"><a xmlns="http://www.w3.org/1999/xhtml" class="card" title="' + attr +
      '" aria-label="' + attr + '" href="' + mapLink(report, { id }) + '">' +
      '<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="' + iconPaths[icon] + '"/></svg>' +
      '<span>' + escapeText(label) + '</span></a></foreignObject>';
  });
  const groupedCards = drawing.regions.map(({ area, indices }) =>
    '<g role="group" aria-label="' + areaLabels.get(area) + '">' + indices.map(i => cards[i]).join('') + '</g>');
  return '<div class="canvas" tabindex="0" role="region" aria-label="Relationship diagram" ' +
    'aria-description="Scroll to zoom, drag or use the arrow keys to pan. Home resets the view."><svg class="plot" role="group" ' +
    'aria-label="Directed concept map" width="' + drawing.width + '" height="' + drawing.height + '" viewBox="0 0 ' +
    drawing.width + ' ' + drawing.height + '"><defs><marker id="arrow" markerWidth="7" markerHeight="7" ' +
    'refX="7" refY="3.5" orient="auto"><path d="M0 0 L7 3.5 L0 7z"/></marker></defs>' +
    regions.join('') + paths.join('') + labels.join('') + groupedCards.join('') + '</svg></div>' +
    (drawing.edges.some(edge => edge.crossing) ? '<p>Dashed links meet or cross another route.</p>' : '');
}

function renderRelationships(report, figure) {
  let content = figure?.drawing ? renderFigure(report, figure.input, figure.drawing) :
    '<p role="status">' + (figure?.failed ? 'The diagram could not be drawn.' : 'Laying out relationships…') + '</p>';
  const names = new Map(report.concepts.map(node => [node.id, escapeText(node.name)]));
  if (report.relations.length) content += '<details><summary>Relationships (' + report.relations.length + ')</summary><ul>' +
    report.relations.map(({ from, to, label, evidence }) => '<li>' + names.get(from) + ' ' + escapeText(label) +
      ' ' + names.get(to) + ' · <a href="' + mapLink(report, { from, to, label, range: evidence.range }) +
      '">Line ' + (evidence.range.start.line + 1) + '</a></li>').join('') + '</ul></details>';
  return '<section class="relations" aria-label="Concept relationships">' + content + '</section>';
}

function renderMap(report, message, figure) {
  let content = '<p role="status">' + escapeText(message ?? '') + '</p>';
  if (report) {
    content = '<header class="map-heading"><h1>' + escapeText(report.path) + '</h1>';
    if (report.concepts.length) {
      content += '<fieldset class="layout" aria-label="Map view">' +
        '<label><input id="areas" type="radio" name="layout" checked>Expertise areas</label>' +
        '<label><input id="relations" type="radio" name="layout"' +
        (figure ? '>Relationships' : ' disabled>Relationships (loading…)') + '</label></fieldset>';
    }
    if (figure?.drawing) {
      content += '<div class="map-controls" role="group" aria-label="Map navigation">' +
        '<button type="button" id="zoom-out" aria-label="Zoom out" title="Zoom out (−)">−</button>' +
        '<button type="button" id="zoom-in" aria-label="Zoom in" title="Zoom in (+)">+</button>' +
        '<button type="button" id="zoom-reset" title="Show the whole graph (Home)">Reset view</button></div>';
    }
    content += '</header>';
    if (!report.concepts.length) content += '<p>No concepts found in this file.</p>';
    else {
      content += renderHierarchy(report);
      content += renderRelationships(report, figure);
    }
  }
  const nonce = figure?.drawing ? randomBytes(18).toString('base64') : undefined;
  const scriptPolicy = nonce ? "; script-src 'nonce-" + nonce + "'" : '';
  const script = nonce ? '<script nonce="' + nonce + '">(' + initializeMapViewport.toString() + ')()</script>' : '';
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'' + scriptPolicy + '">' +
    '<title>File concept map</title><style>' + style + '</style></head><body><main>' + content + '</main>' + script + '</body></html>';
}

module.exports = { renderMap, mapLocationCommand };
