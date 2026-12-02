const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildReport } = require('../src/conceptReport');
const { layoutMap, mapLocationCommand } = require('../src/conceptMap');
const { registerConceptEditor } = require('../src/conceptEditor');

const anchor = (line, quote) => ({ line, quote, occurrence: 0 });
const range = (line, start = 0, end = 5) => ({ start: { line, character: start }, end: { line, character: end } });
const concept = (id, line) => ({ id, name: id, category: 'computing', instances: [{ range: range(line) }] });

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

test('layout keeps a crossing-free connected backbone, routes a nonplanar graph, and retains isolated nodes', () => {
  const concepts = ['a', 'b', 'c', 'd', 'e', 'isolated'].map(concept);
  const relations = [];
  for (let i = 0; i < 5; i++) {
    for (let j = i + 1; j < 5; j++) relations.push({ from: concepts[i].id, to: concepts[j].id });
  }
  relations.push({ from: 'b', to: 'a' });
  const result = layoutMap(concepts, relations);
  assert.deepEqual(layoutMap(concepts, relations), result);
  assert.equal(result.nodes.length, 6);
  assert.equal(result.edges.length, 10);
  assert.equal(result.edges.flatMap(edge => edge.relations).length, relations.length);
  assert.equal(result.edges.filter(e => e.tree && !e.crossing).length, 4);
  assert.ok(result.edges.some(e => e.crossing));
  const planar = result.edges.filter(e => !e.crossing);
  for (const a of planar) {
    for (const b of planar.filter(b => b.side === a.side)) {
      assert.ok(!(a.low < b.low && b.low < a.high && a.high < b.high));
    }
  }
  assert.ok(layoutMap(concepts, relations.slice(0, 4)).edges.every(edge => !edge.crossing));
});

function fixture() {
  const uri = { path: '/test/a.js', toString: () => 'file:///test/a.js' };
  const document = { uri, version: 3 };
  const a = concept('a', 1), b = concept('b', 1);
  a.name = 'A <value>';
  a.instances.push({ range: range(2) });
  b.instances[0].range = range(1, 2, 4);
  const report = { path: 'a.js', documentUri: uri.toString(), documentVersion: 3, concepts: [a, b],
    relations: [{ from: 'a', to: 'b', label: 'supplies input for', evidence: { range: range(2) } }] };
  const state = { phase: 'discovering' };
  const analysis = { getState: doc => doc === document && state, getReport: doc => doc === document && state.report,
    onDidChange(fn) { this.changed = () => fn(document); return disposable; } };
  const disposable = { dispose() {} };
  const status = { ...disposable, show() { this.visible = true; }, hide() { this.visible = false; } };
  const panel = { webview: {}, onDidDispose() {}, ...disposable };
  const commands = new Map(), executed = [], selections = [], markers = [];
  const editor = { document, viewColumn: 1, selection: { active: { line: 2, character: 0 } },
    setDecorations: (_decoration, ranges) => markers.push(ranges), revealRange() {} };
  const window = {
    visibleTextEditors: [editor], activeTextEditor: editor, createStatusBarItem: () => status,
    createTextEditorDecorationType: () => disposable, onDidChangeVisibleTextEditors: () => disposable,
    onDidChangeActiveTextEditor(fn) { this.activeChanged = fn; return disposable; },
    createWebviewPanel(_id, _title, _column, options) {
      assert.deepEqual(options.enableCommandUris, [mapLocationCommand]);
      assert.equal(options.enableScripts, false);
      return panel;
    },
    showTextDocument: async (_doc, opts) => { selections.push(opts.selection); return editor; }
  };
  const vscode = { window, workspace: { textDocuments: [document] }, Uri: { joinPath: () => uri, from: value => value },
    Range: class { constructor(line, col, end, endCol) { this.start = { line, character: col }; this.end = { line: end, character: endCol }; } },
    StatusBarAlignment: { Right: 1 }, TextEditorRevealType: { InCenterIfOutsideViewport: 2 }, ViewColumn: { Beside: -2 },
    commands: { registerCommand(id, fn) { commands.set(id, fn); return disposable; },
      executeCommand: (...args) => executed.push(args) },
    Disposable: class { constructor(dispose) { this.dispose = dispose; } } };
  registerConceptEditor(vscode, { subscriptions: [], extensionUri: uri }, analysis);
  return { uri, document, report, state, analysis, status, panel, commands, executed, selections, markers, editor, window };
}

test('discovery count opens a local map, node links reveal the first instance, and stale links expire', async () => {
  const f = fixture();
  assert.match(f.status.text, /spin.*Discovering.*a\.js/);
  f.state.phase = 'reviewing';
  f.state.report = f.report;
  f.analysis.changed();
  assert.match(f.status.text, /spin.*Reviewing/);
  assert.equal(f.markers.at(-1).length, 2);
  assert.deepEqual(f.executed.at(-1).at(-1), [2, 3]);
  f.state.phase = undefined;
  f.analysis.changed();
  assert.match(f.status.text, /2 concepts/);
  const { command, arguments: args } = f.status.command;
  f.commands.get(command)(...args);
  assert.ok(f.executed.every(([id]) => id === 'setContext'));
  const html = f.panel.webview.html;
  assert.match(html, /A &lt;value&gt;/);
  const links = [...html.matchAll(/href="command:implementationExplainer\.mapLocation\?([^"]+)"/g)]
    .map(match => JSON.parse(decodeURIComponent(match[1]))[0]);
  assert.equal(links.length, 3);
  const click = f.commands.get(mapLocationCommand);
  await click(links.find(link => link.id === 'a'));
  assert.deepEqual(f.selections[0].start, range(1).start);
  assert.deepEqual(f.executed.at(-1), ['implementationExplainer.explain',
    { uri: f.report.documentUri, version: 3, id: 'a', span: '1,0,1,5' }]);
  await click(links.find(link => link.from));
  assert.deepEqual(f.selections[1].start, range(2).start);
  assert.equal(f.executed.filter(([id]) => id.endsWith('.explain')).length, 1);
  f.document.version++;
  f.state.report = undefined;
  f.state.phase = 'updating';
  f.analysis.changed();
  await click(links[0]);
  assert.equal(f.selections.length, 2);
  assert.doesNotMatch(f.panel.webview.html, /class="node"/);
  assert.equal(f.markers.at(-1).length, 0);
  f.state.report = { ...f.report, documentVersion: 4, concepts: [], relations: [] };
  f.state.phase = undefined;
  f.analysis.changed();
  assert.match(f.status.text, /0 concepts/);
  assert.match(f.panel.webview.html, /No concepts/);
  f.window.activeTextEditor = undefined;
  f.window.activeChanged();
  assert.equal(f.status.visible, false);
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
