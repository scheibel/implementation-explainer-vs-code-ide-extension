const { test } = require('node:test');
const { EventEmitter, once } = require('node:events');
const assert = require('node:assert/strict');
const { buildReport } = require('../src/conceptReport');
const { renderMap, mapLocationCommand } = require('../src/conceptMap');
const { layoutMap, nodeWidth, nodeHeight, columnPitch, rowPitch } = require('../src/mapLayout');
const { graphInput } = require('../src/mapPresentation');
const { createLayoutCache } = require('../src/mapLayoutCache');
const { registerConceptEditor } = require('../src/conceptEditor');
const { createProfileStore } = require('../src/profile');

const anchor = (line, quote) => ({ line, quote, occurrence: 0 });
const range = (line, start = 0, end = 5) => ({ start: { line, character: start }, end: { line, character: end } });
const concept = (id, line) => ({ id, name: id, category: 'computing', level: 2, expertiseArea: 'programmingTheory',
  subject: null, instances: [{ range: range(line) }] });

function mapTargets(html) {
  return [...html.matchAll(/href="command:implementationExplainer\.mapLocation\?([^"]+)"/g)]
    .map(match => JSON.parse(decodeURIComponent(match[1]))[0]);
}

test('the hierarchy groups each concept by its reported expertise area, including concepts without relationships', () => {
  const item = (id, line, expertiseArea) => ({ ...concept(id, line), expertiseArea });
  const report = { path: 'example.js', documentUri: 'file:///example.js', documentVersion: 5, relations: [], concepts: [
    item('react', 1, 'projectTechnologies'), item('closure', 3, 'programmingLanguages'),
    item('valuation', 0, 'domainKnowledge'), item('memoization', 3, 'programmingTheory'),
    item('old', 6, null), item('binding', 1, 'programmingLanguages'), item('unknown', 5, 'unknown-area'),
    item('arrow', 3, 'programmingLanguages')
  ] };
  const html = renderMap(report);
  const branches = [...html.matchAll(/<details class="area" open><summary>([^<]+)<\/summary><ul>(.*?)<\/ul><\/details>/gs)];
  assert.deepEqual(branches.map(([, title, list]) => [title, mapTargets(list).map(link => link.id)]), [
    ['Programming languages (3)', ['binding', 'arrow', 'closure']],
    ['Programming theory (1)', ['memoization']],
    ['Domain knowledge (1)', ['valuation']],
    ['Project-specific technologies (1)', ['react']],
    ['Unassigned (2)', ['unknown', 'old']]
  ]);
  assert.match(html, /id="relations"/);
  assert.ok(mapTargets(html).every(link => link.uri === report.documentUri && link.version === 5));
  const sparse = renderMap({ ...report, concepts: [report.concepts[0]] });
  assert.doesNotMatch(sparse, /Programming languages|Domain knowledge|Unassigned/);
});

test('relations require verified endpoints and an exact quote, and duplicates merge across discovery passes', async () => {
  const edge = { targetId: 'target', label: 'supplies input for', evidence: anchor(1, 'run(value)') };
  const proposal = { id: 'value', name: 'Value', rule: null, anchors: [anchor(0, 'value')], relations: [
    edge, { ...edge, targetId: 'unknown' }, { ...edge, evidence: anchor(0, 'wrong') }, { ...edge, targetId: 'value' }
  ] };
  const target = { id: 'target', name: 'Use', rule: null, anchors: [anchor(1, 'run')] };
  const report = await buildReport({ concepts: [proposal, target, proposal], file: 'a.js', documentUri: 'file:///a.js',
    version: 1, lines: ['const value = 2;', 'run(value);'], signal: new AbortController().signal });
  assert.deepEqual(report.relations, [{ from: 'value', to: 'target', label: edge.label,
    evidence: { path: 'a.js', range: range(1, 0, 10) } }]);
});

function completeGraph(n) {
  const edges = [];
  for (let from = 0; from < n; from++) {
    for (let to = from + 1; to < n; to++) edges.push({ from, to, verb: 'feeds' });
  }
  return { nodes: Array.from({ length: n + 1 }, (_, i) => ({ label: String(i) })), edges };
}

function crosses(a, b, c, d) {
  const side = (p, q, r) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

function intersectsBox(a, b, rect) {
  return Math.min(a.x, b.x) < rect.x + rect.width && Math.max(a.x, b.x) > rect.x &&
    Math.min(a.y, b.y) < rect.y + rect.height && Math.max(a.y, b.y) > rect.y;
}

test('node packing is compact, deterministic and independent of the relationships', () => {
  const nodes = Array.from({ length: 19 }, (_, i) => ({ area: i < 10 ? 'programmingTheory' :
    i < 16 ? 'programmingLanguages' : i < 18 ? 'domainKnowledge' : 'unassigned' }));
  const bare = layoutMap({ nodes, edges: [] });
  const input = { nodes, edges: [{ from: 18, to: 0, verb: 'uses' }, { from: 4, to: 5, verb: 'stores' }] };
  const full = layoutMap(input);
  assert.deepEqual(full.nodes, bare.nodes);
  assert.deepEqual(full.regions, bare.regions);
  assert.deepEqual(full, layoutMap(input));
  assert.equal(full.nodes.length, nodes.length);
  assert.equal(nodeWidth / nodeHeight, 2);
  assert.equal(columnPitch - nodeWidth, rowPitch - nodeHeight);
  assert.ok(full.width * full.height <= 1.4 * nodes.length * columnPitch * rowPitch);
  assert.equal(new Set(full.nodes.map(p => p.x + ',' + p.y)).size, nodes.length);
  for (const [i, region] of full.regions.entries()) {
    for (const other of full.regions.slice(i + 1)) {
      assert.ok(region.x + region.width <= other.x || other.x + other.width <= region.x ||
        region.y + region.height <= other.y || other.y + other.height <= region.y);
    }
    for (const index of region.indices) {
      const p = full.nodes[index];
      assert.equal(nodes[index].area, region.area);
      assert.equal((p.x - columnPitch / 2) % columnPitch, 0);
      assert.equal((p.y - rowPitch / 2) % rowPitch, 0);
      assert.ok(p.x - nodeWidth / 2 > region.x && p.x + nodeWidth / 2 < region.x + region.width);
      assert.ok(p.y - nodeHeight / 2 > region.heading.y + region.heading.height &&
        p.y + nodeHeight / 2 < region.y + region.height);
    }
  }
});

test('directed routes attach to their cards and avoid all cards and region headings in the fixed packing', () => {
  const input = completeGraph(5);
  input.nodes.forEach((n, i) => { n.area = i < 3 ? 'domainKnowledge' : 'programmingTheory'; });
  input.edges.push({ from: 1, to: 0, verb: 'stores' }, { from: 0, to: 1, verb: 'uses' });
  const result = layoutMap(input);
  const obstacles = [...result.nodes.map(p => ({ x: p.x - nodeWidth / 2, y: p.y - nodeHeight / 2,
    width: nodeWidth, height: nodeHeight })), ...result.regions.map(r => r.heading)];
  function atBorder(p, node) {
    return Math.max(Math.abs(p.x - node.x) / (nodeWidth / 2), Math.abs(p.y - node.y) / (nodeHeight / 2)) === 1;
  }
  assert.equal(result.edges.length, input.edges.length);
  assert.ok(result.edges.some(e => e.crossing));
  for (const [i, edge] of result.edges.entries()) {
    assert.ok(atBorder(edge.points[0], result.nodes[input.edges[i].from]));
    assert.ok(atBorder(edge.points.at(-1), result.nodes[input.edges[i].to]));
    assert.ok(obstacles.every(r => !intersectsBox(edge.label, edge.label, r)));
    for (let j = 1; j < edge.points.length; j++) {
      const a = edge.points[j - 1], b = edge.points[j];
      assert.ok(a.x === b.x || a.y === b.y);
      assert.ok(obstacles.every(r => !intersectsBox(a, b, r)));
      for (const other of result.edges.slice(0, i)) {
        if (!edge.crossing) assert.ok(other.points.slice(1).every((d, k) => !crosses(a, b, other.points[k], d)));
      }
    }
  }
  assert.notDeepEqual(result.edges[0].points, result.edges.at(-1).points);
  assert.notDeepEqual(result.edges[0].points, [...result.edges.at(-2).points].reverse());
});

test('every concept has its own source link inside a visible expertise region, including aliases and isolated nodes', () => {
  const items = ['binding', 'closure', 'storage', 'cache', 'domain', 'legacy', 'unknown'].map(concept);
  for (const c of items.slice(0, 2)) c.expertiseArea = 'programmingLanguages';
  items[2].name = items[3].name = 'Store';
  items[4].expertiseArea = 'domainKnowledge';
  items[5].expertiseArea = null;
  items[6].expertiseArea = 'older-area';
  const pairs = [[0, 1, 'captures a value'], [0, 2, 'uses'], [1, 2, 'uses'], [2, 0, 'feeds'], [2, 0, 'feeds']];
  const report = { path: 'example.js', documentVersion: 1, documentUri: 'file:///example.js', concepts: items,
    relations: pairs.map(([a, b, label], i) => ({ from: items[a].id, to: items[b].id, label, evidence: { range: range(i) } })) };
  for (const relations of [report.relations, []]) {
    const current = { ...report, relations };
    const input = graphInput(current), drawing = layoutMap(input);
    assert.deepEqual(input.nodes.map(n => n.id), items.map(c => c.id));
    const html = renderMap(current, undefined, { input, drawing });
    const graph = html.split('<section class="relations"')[1];
    const groups = [...graph.matchAll(/<g role="group" aria-label="([^"]+)">(.*?)<\/g>/gs)];
    assert.deepEqual(groups.map(([, title, cards]) => [title, mapTargets(cards).map(t => t.id)]), [
      ['Programming languages', ['binding', 'closure']], ['Programming theory', ['storage', 'cache']],
      ['Domain knowledge', ['domain']], ['Unassigned', ['legacy', 'unknown']]
    ]);
    assert.equal((graph.match(/class="region /g) ?? []).length, 4);
    assert.doesNotMatch(html, /Expand all|Collapse all|group-card|Fit to pane/i);
    assert.equal(mapTargets(graph).filter(t => t.range).length, relations.length);
    assert.equal(drawing.edges.length, relations.length ? 4 : 0);
    if (relations.length) assert.match(graph, /class="verb"[^>]*>captures</);
    const nonce = html.match(/<script nonce="([^"]+)">/)?.[1];
    assert.ok(nonce && html.includes("script-src 'nonce-" + nonce + "'"));
  }
});

test('layouts share pending work, survive line moves and demo replay, and rebuild for changed verbs', async () => {
  const input = completeGraph(3), entries = new Map(), writes = [];
  const demo = { track() {}, save(kind, key, value) { writes.push(kind); entries.set(key, JSON.stringify(value)); },
    async read(kind, key) { return entries.has(key) ? JSON.parse(entries.get(key)) : undefined; } };
  let builds = 0;
  const build = graph => { builds++; return layoutMap(graph); };
  const get = createLayoutCache(demo, build);
  const [first, second] = await Promise.all([get(input), get(structuredClone(input))]);
  assert.equal(first, second);
  assert.equal(await get(input), first);
  const replay = createLayoutCache(demo, build);
  assert.deepEqual(await replay(input), first);
  assert.equal(builds, 1);
  input.edges[0].verb = 'derives';
  await replay(input);
  assert.equal(builds, 2);
  assert.deepEqual(writes, ['map-layout-v3', 'map-layout-v3']);
  const f = fixture();
  const moved = { ...f.report, documentVersion: 4, relations: f.report.relations.map(r => ({ ...r, evidence: {range: range(9)} })) };
  assert.deepEqual(graphInput(moved), graphInput(f.report));
  const html = renderMap(moved, undefined, { input: graphInput(moved), drawing: await layoutMap(graphInput(f.report)) });
  assert.ok(mapTargets(html).every(t => t.version === 4));
  assert.deepEqual(mapTargets(html).find(t => t.from).range, range(9));
});

function fixture() {
  const listeners = [];
  const uri = { path: '/test/a.js', toString: () => 'file:///test/a.js' };
  const document = { uri, languageId: 'javascript', version: 3 };
  const a = concept('a', 1), b = concept('b', 1);
  a.name = 'A <value>';
  a.instances.push({ range: range(2) });
  b.instances[0].range = range(1, 2, 4);
  const report = { path: 'a.js', documentUri: uri.toString(), documentVersion: 3, concepts: [a, b],
    relations: [{ from: 'a', to: 'b', label: 'supplies input for', evidence: { range: range(2) } }] };
  const state = { phase: 'discovering' };
  const states = new Map([[document, state]]);
  const analysis = { getState: doc => states.get(doc), getReport: doc => states.get(doc)?.report,
    onDidChange(fn) { listeners.push(fn); return disposable; },
    changed(doc = document) { listeners.forEach(fn => fn(doc)); } };
  const disposable = { dispose() {} };
  const status = { ...disposable, show() { this.visible = true; }, hide() { this.visible = false; } };
  const viewId = 'implementationExplainer.fileMap';
  const providers = new Map();
  const rendered = new EventEmitter();
  let webviewHtml;
  const view = { webview: { get html() { return webviewHtml; }, set html(value) {
    webviewHtml = value;
    if (value.includes('<svg class="plot"') || value.includes('could not be drawn')) rendered.emit('figure');
  } }, onDidDispose(fn) { this.dispose = fn; } };
  async function waitForFigure() {
    if (!webviewHtml?.includes('<svg class="plot"')) {
      await once(rendered, 'figure', { signal: AbortSignal.timeout(5000) });
    }
    assert.match(webviewHtml, /<svg class="plot"/);
  }
  const commands = new Map(), executed = [], selections = [], markers = [];
  const decorations = new Map();
  const editor = { document, viewColumn: 1, setDecorations(type, ranges) { decorations.set(type.icon, ranges.map(r => r.start.line)); },
    selection: { active: { line: 2, character: 0 } },
    revealRange() {} };
  const window = {
    visibleTextEditors: [editor], activeTextEditor: editor, createStatusBarItem: () => status,
    createTextEditorDecorationType: opts => ({ ...disposable, icon: opts.gutterIconPath }),
    onDidChangeVisibleTextEditors(fn) { this.visibleChanged = fn; return disposable; },
    onDidChangeActiveTextEditor(fn) { this.activeChanged = fn; return disposable; },
    registerWebviewViewProvider(id, provider) { providers.set(id, provider); return disposable; },
    showTextDocument: async (_doc, opts) => { selections.push(opts.selection); return editor; }
  };
  const workspace = { textDocuments: [document], commentsVisible: true, getConfiguration() { return { get: () => this.commentsVisible }; },
    onDidChangeConfiguration(fn) { this.configChanged = fn; return disposable; } };
  const vscode = { window, workspace, Uri: { joinPath: (_uri, _dir, name) => name, from: value => value },
    comments: { createCommentController() { return { ...disposable, createCommentThread(uri, range, comments) {
      const thread = { uri, range, comments, dispose() { markers.splice(markers.indexOf(this), 1); } };
      markers.push(thread);
      return thread;
    } }; } },
    CommentMode: { Preview: 0 }, CommentThreadCollapsibleState: { Collapsed: 0 },
    MarkdownString: class {
      value = '';
      appendText(text) { this.value += text; }
      appendMarkdown(markdown) { this.value += markdown; }
    },
    Range: class { constructor(line, col, end, endCol) { this.start = { line, character: col }; this.end = { line: end, character: endCol }; } },
    StatusBarAlignment: { Right: 1 }, TextEditorRevealType: { InCenterIfOutsideViewport: 2 }, ViewColumn: { Beside: -2 },
    commands: { registerCommand(id, fn) { commands.set(id, fn); return disposable; },
      executeCommand(...args) {
        executed.push(args);
        if (args[0] === viewId + '.focus' && !view.webview.html) providers.get(viewId).resolveWebviewView(view);
      } },
    Disposable: class { constructor(dispose) { this.dispose = dispose; } } };
  let expertiseChanged;
  const profile = createProfileStore({ get() {}, async update() {} }, () => expertiseChanged());
  registerConceptEditor(vscode, { subscriptions: [], extensionUri: uri }, analysis, profile.get,
    fn => { expertiseChanged = fn; return disposable; });
  return { uri, document, report, state, states, analysis, status, providers, view, viewId, commands, executed, selections, markers, editor, window,
    workspace, decorations, profile, waitForFigure };
}

test('discovery count opens a local map, node links reveal the first instance, and stale links expire', async () => {
  const f = fixture();
  assert.match(f.status.text, /spin.*Discovering.*a\.js/);
  f.state.phase = 'reviewing';
  f.state.report = f.report;
  f.analysis.changed();
  assert.match(f.status.text, /spin.*Reviewing/);
  assert.equal(f.markers.length, 2);
  assert.deepEqual(f.executed.at(-1).at(-1).sort(), [2, 3]);
  f.state.phase = undefined;
  f.analysis.changed();
  assert.match(f.status.text, /2 concepts/);
  const { command, arguments: args } = f.status.command;
  await f.commands.get(command)(...args);
  assert.equal(f.executed.at(-1)[0], f.viewId + '.focus');
  const { views, viewsContainers } = require('../package.json').contributes;
  assert.ok(viewsContainers.secondarySidebar.some(container =>
    views[container.id].some(view => view.id === f.viewId && view.type === 'webview') &&
    views[container.id].some(view => view.id === 'implementationExplainer.explanation')));
  assert.deepEqual(f.view.webview.options, { enableScripts: true, enableCommandUris: [mapLocationCommand], localResourceRoots: [] });
  await f.waitForFigure();
  const html = f.view.webview.html;
  assert.match(html, /A &lt;value&gt;/);
  assert.match(html, /name="layout" checked>Expertise areas/);
  const [hierarchy, relationships] = html.split('<section class="relations"');
  const links = mapTargets(hierarchy).filter(t => t.id);
  assert.deepEqual(links.map(link => link.id), ['a', 'b']);
  const graphLinks = mapTargets(relationships);
  const click = f.commands.get(mapLocationCommand);
  const conceptLinks = graphLinks.filter(link => link.id);
  assert.deepEqual(conceptLinks, links);
  assert.equal(f.selections.length, 0);
  await click(conceptLinks.find(link => link.id === 'a'));
  assert.deepEqual(f.selections[0].start, range(1).start);
  assert.deepEqual(f.executed.at(-1), ['implementationExplainer.explain',
    { uri: f.report.documentUri, version: 3, id: 'a', span: '1,0,1,5' }]);
  await click(graphLinks.find(link => link.from));
  assert.deepEqual(f.selections[1].start, range(2).start);
  assert.equal(f.executed.filter(([id]) => id.endsWith('.explain')).length, 1);
  f.document.version++;
  f.state.report = undefined;
  f.state.phase = 'updating';
  f.analysis.changed();
  await click(links[0]);
  assert.equal(f.selections.length, 2);
  assert.doesNotMatch(f.view.webview.html, /class="node"/);
  assert.equal(f.markers.length, 0);
  f.state.report = { ...f.report, documentVersion: 4, concepts: [], relations: [] };
  f.state.phase = undefined;
  f.analysis.changed();
  assert.match(f.status.text, /0 concepts/);
  assert.match(f.view.webview.html, /No concepts/);
  f.window.activeTextEditor = undefined;
  f.window.activeChanged();
  assert.equal(f.status.visible, false);
});

test('the sidebar map follows the active file and rejects links from a previous file or disposed view', async () => {
  const f = fixture();
  f.state.report = f.report;
  await f.commands.get('implementationExplainer.openMap')();
  const link = { uri: f.report.documentUri, version: 3, id: 'a' };
  const click = f.commands.get(mapLocationCommand);
  const uri = { path: '/test/b.js', toString: () => 'file:///test/b.js' };
  const document = { uri, version: 3 };
  const report = { ...f.report, documentUri: uri.toString(), path: 'b.js' };
  f.states.set(document, { report });
  f.window.activeTextEditor = { document, viewColumn: 2 };
  f.window.activeChanged();
  assert.match(f.view.webview.html, /<h1>b\.js<\/h1>/);
  f.analysis.changed(f.document);
  await f.waitForFigure();
  assert.ok(mapTargets(f.view.webview.html).every(link => link.uri === report.documentUri));
  assert.match(f.view.webview.html, /<h1>b\.js<\/h1>/);
  await click(link);
  assert.equal(f.selections.length, 0);
  await click({ ...link, uri: report.documentUri });
  assert.equal(f.executed.at(-1)[1].uri, report.documentUri);
  f.view.dispose();
  await click({ ...link, uri: report.documentUri });
  assert.equal(f.selections.length, 1);
  f.window.activeTextEditor = undefined;
  f.providers.get(f.viewId).resolveWebviewView(f.view);
  assert.match(f.view.webview.html, /Open a supported source file/);
});

test('line-number action lists intersecting occurrences on the clicked line and validates a delayed choice', async () => {
  const f = fixture();
  f.state.report = f.report;
  f.state.phase = undefined;
  const pick = f.commands.get('implementationExplainer.pickLineConcept');
  let chosen = 'b';
  f.window.showQuickPick = async (choices, opts) => {
    assert.match(opts.title, /line 2/);
    assert.deepEqual(choices.map(c => c.target.id), ['b', 'a']);
    return choices.find(c => c.target.id === chosen);
  };
  await pick({ uri: f.uri, lineNumber: 2 });
  assert.deepEqual(f.selections[0].start, range(1, 2).start);
  assert.equal(f.executed.at(-1)[1].id, 'b');
  chosen = undefined;
  await pick({ uri: f.uri, lineNumber: 2 });
  f.window.showQuickPick = async choices => { f.state.report = undefined; return choices[0]; };
  await pick({ uri: f.uri, lineNumber: 2 });
  assert.equal(f.selections.length, 1);
});

test('clickable gutter threads group exact occurrences, stay collapsed initially, and update in place', () => {
  const f = fixture();
  const wide = f.report.concepts[0].instances[0];
  wide.range = { start: range(0).start, end: range(2).start };
  f.report.concepts[0].instances.push({ range: range(1, 4, 6) });
  f.state.report = f.report;
  f.analysis.changed();
  const thread = f.markers.find(t => t.range.start.line === 1);
  function targets(t) {
    return [...t.comments[0].body.value.matchAll(/\]\(command:implementationExplainer\.explain\?([^)]*)\)/g)]
      .map(m => JSON.parse(decodeURIComponent(m[1]))[0]);
  }
  assert.equal(f.markers.length, 3);
  assert.equal(thread.canReply, false);
  assert.equal(thread.collapsibleState, 0);
  assert.deepEqual(thread.comments[0].body.isTrusted.enabledCommands, ['implementationExplainer.explain']);
  assert.deepEqual(targets(thread).map(t => [t.id, t.span]), [
    ['a', '1,4,1,6'], ['b', '1,2,1,4'], ['a', '0,0,2,0']
  ]);
  assert.deepEqual(targets(f.markers.find(t => t.range.start.line === 2)).map(t => t.span), ['2,0,2,5']);
  assert.ok(targets(thread).every(t => t.uri === f.uri.toString() && t.version === 3));
  assert.ok(f.executed.every(([id]) => id === 'setContext'));
  thread.collapsibleState = 1;
  f.state.report = { ...f.report, concepts: [f.report.concepts[1]] };
  f.analysis.changed();
  assert.deepEqual(f.markers, [thread]);
  assert.equal(thread.collapsibleState, 1);
  assert.deepEqual(targets(thread).map(t => t.id), ['b']);
  f.state.report = undefined;
  f.analysis.changed();
  assert.equal(f.markers.length, 0);
});

test('the gutter compares source difficulty with the active subject rating and repaints without rediscovery', async () => {
  const f = fixture();
  const rated = (id, line, level, expertiseArea, subject) => ({ ...concept(id, line), level, expertiseArea, subject });
  const items = [
    rated('language', 0, 3, 'programmingLanguages', null), rated('technology', 0, 3, 'projectTechnologies', 'npm:react'),
    rated('embedded', 1, 2, 'programmingLanguages', 'sql'), rated('theory', 2, 2, 'programmingTheory', null),
    rated('domain', 3, 1, 'domainKnowledge', null), rated('missing', 4, null, null, null)
  ];
  await f.profile.setInventory({ languages: [{ id: 'javascript', label: 'JavaScript' }, { id: 'sql', label: 'SQL' }],
    technologies: [{ id: 'npm:react', label: 'react' }] });
  await f.profile.set('languages', 'javascript', 'expert');
  await f.profile.set('languages', 'sql', 'novice');
  await f.profile.set('technologies', 'npm:react', 'novice');
  f.state.report = { ...f.report, concepts: items };
  f.analysis.changed();
  const lines = color => f.decorations.get('concept-' + color + '.svg');
  assert.deepEqual(lines('red'), [0]);
  assert.deepEqual(lines('yellow'), [1]);
  assert.deepEqual(lines('blue'), [2]);
  assert.equal(f.markers.length, 3);
  const thread = f.markers.find(t => t.range.start.line === 0);
  assert.match(thread.comments[0].body.value, /concept level 3, your level 1/);
  await f.profile.set('technologies', 'npm:react', 'expert');
  assert.deepEqual(lines('red'), []);
  assert.ok(lines('blue').includes(0));
  assert.equal(thread.comments[0].author.iconPath, 'concept-blue.svg');
  await f.profile.set('expertise', 'programmingTheory', 'expert');
  assert.equal(f.markers.length, 2);
  assert.deepEqual(f.executed.at(-1).at(-1).sort(), [1, 2]);
  assert.equal(f.state.report.concepts.length, 6);
  await f.profile.set('expertise', 'domainKnowledge', 'novice');
  assert.ok(lines('blue').includes(3));
  const split = new Map();
  f.window.visibleChanged([{ document: f.document, setDecorations(type, ranges) { split.set(type.icon, ranges.length); } }]);
  assert.equal(split.get('concept-blue.svg'), 2);
  f.workspace.commentsVisible = false;
  f.workspace.configChanged({ affectsConfiguration: () => true });
  assert.ok([...f.decorations.values()].every(ranges => !ranges.length));
  f.state.report = undefined;
  f.analysis.changed();
  assert.equal(f.markers.length, 0);
});
