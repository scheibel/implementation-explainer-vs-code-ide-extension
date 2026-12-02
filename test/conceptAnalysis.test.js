const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { registerConceptAnalysis } = require('../src/conceptAnalysis');
const { readProfile } = require('../src/profile');
const { buildReport, isSourceFile } = require('../src/conceptReport');
const { extractConcepts } = require('../src/terra');

const anchor = (line, quote, occurrence = 0) => ({ line, quote, occurrence });
const controller = new AbortController();
const apiOutput = concepts => ({
  ok: true,
  json: async () => ({ status: 'completed', output: [
    { type: 'reasoning' },
    { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ concepts }) }] }
  ] })
});

test('real parser finds event registrations across receiver and callback changes', async () => {
  const file = 'src/view.js';
  const lines = [
    "canvas.addEventListener('webglcontextlost', handleLoss);",
    "button.addEventListener('click', event => {",
    "  draw(event);",
    "});",
    "canvas.addEventListener('wheel', handleZoom, { passive: true });"
  ];
  const rule = { pattern: '$TARGET.addEventListener($$$ARGS)' };
  const report = await buildReport({
    file, lines, version: 1, astLanguage: 'javascript', signal: controller.signal,
    concepts: [{ id: 'event-listener', name: 'Event listener', rule, anchors: [
      anchor(0, "'webglcontextlost'")
    ] }]
  });
  const [concept] = report.concepts;
  assert.deepEqual(concept.matcher, { kind: 'ast-grep', language: 'javascript', rule });
  assert.equal(concept.instances.length, 3);
  for (const { path, range } of concept.instances) {
    assert.equal(path, file);
    assert.match(lines[range.start.line].slice(range.start.character), /^\w+\.addEventListener/);
    assert.equal(lines[range.end.line][range.end.character - 1], ')');
  }
});

test('AST ranges use UTF-16 and exact source evidence survives an invalid or inapplicable rule', async () => {
  const lines = ['label = "🦊"; print(label); print(label)', 'value = (', '    label)'];
  const secondCall = anchor(0, 'print(label)', 1);
  const report = await buildReport({
    file: 'sample.py', lines, version: 3, astLanguage: 'python', signal: controller.signal,
    concepts: [
      { id: 'api.python.print', name: 'Print', rule: { pattern: 'print($ARG)' }, anchors: [secondCall] },
      { id: 'abstraction', name: 'Abstraction', rule: { kind: 'imaginary_node' }, anchors: [secondCall] },
      { id: 'composition', name: 'Composition', rule: { pattern: 'print($ARG)' }, anchors: [anchor(1, 'value = (\n    label)')] },
      { id: 'memoization', name: 'Memoization', rule: null, anchors: [anchor(1, 'missing')] }
    ]
  });
  const [print, rejectedKind, rejectedPattern] = report.concepts;
  assert.equal(report.concepts.length, 3);
  assert.equal(print.instances.length, 2);
  assert.equal(print.instances[0].range.start.character, lines[0].indexOf('print'));
  assert.deepEqual(print.instances[1].range, {
    start: { line: 0, character: lines[0].lastIndexOf('print') },
    end: { line: 0, character: lines[0].length }
  });
  assert.equal(rejectedKind.matcher, null);
  assert.deepEqual(rejectedKind.instances, [print.instances[1]]);
  assert.equal(rejectedPattern.matcher, null);
  assert.deepEqual(rejectedPattern.instances[0].range.end, { line: 2, character: 10 });
});

test('source filters exclude credentials even when VS Code assigns a programming language', () => {
  for (const name of ['OpenAPI-token.secret', '.env.local', 'private.pem', '.aws/credentials']) {
    assert.equal(isSourceFile({ scheme: 'file', path: '/repo/' + name }, 'shellscript'), false);
  }
  assert.equal(isSourceFile({ scheme: 'file', path: '/repo/Example.md' }, 'markdown'), false);
  assert.equal(isSourceFile({ scheme: 'git', path: '/repo/show.js' }, 'javascript'), false);
  assert.equal(isSourceFile({ scheme: 'file', path: '/repo/show.r' }, 'r'), true);
  const grammarLanguages = new Set(['robotics-dsl', 'json']);
  assert.equal(isSourceFile({ scheme: 'file', path: '/repo/arm.robot' }, 'robotics-dsl', grammarLanguages), true);
  assert.equal(isSourceFile({ scheme: 'file', path: '/repo/data.json' }, 'json', grammarLanguages), false);
});

test('one concept with multiple syntactic forms has one reusable rule and distinct occurrences', async () => {
  const file = 'view.js';
  const lines = ['for (;;) {}', 'while (running) {}'];
  const rules = [{ kind: 'for_statement' }, { kind: 'while_statement' }];
  const proposals = rules.map((rule, line) => ({
    id: 'iteration', name: 'Iteration', rule, anchors: [anchor(line, lines[line])]
  }));
  const { concepts } = await buildReport({
    file, lines, version: 1, astLanguage: 'javascript', signal: controller.signal,
    concepts: [...proposals, proposals[0]]
  });
  assert.equal(concepts.length, 1);
  assert.deepEqual(concepts[0].matcher.rule, { any: rules });
  assert.equal(concepts[0].instances.length, 2);
});

function editorFixture(original = '// 🦊\r\nconst read = x => x;\r\n') {
  const listeners = {};
  const events = new EventEmitter();
  const findings = new Map();
  const listen = name => fn => { listeners[name] = fn; return { dispose() {} }; };
  const uri = path => ({ scheme: 'file', path, toString: () => 'file://' + path });
  const folder = { uri: uri('/workspace') };
  const key = 'synthetic-test-key';
  let text = original;
  const document = {
    uri: uri('/workspace/src/show.js'), languageId: 'javascript', version: 7,
    getText: () => text
  };
  const editor = { document };
  const other = { document: { ...document, uri: uri('/workspace/OpenAPI-token.secret') } };
  class TabInputText { constructor(uri) { this.uri = uri; } }
  const tab = { input: new TabInputText(document.uri) };
  const window = {
    visibleTextEditors: [editor, other],
    onDidChangeVisibleTextEditors: listen('visible'),
    showErrorMessage: message => events.emit('notification', message),
    showWarningMessage: message => events.emit('warning', message),
    tabGroups: { all: [{ tabs: [tab] }], onDidChangeTabs: listen('tabs') }
  };
  const vscode = {
    window, extensions: { all: [] }, TabInputText, Disposable: class { constructor(dispose) { this.dispose = dispose; } },
    EventEmitter: class {
      bus = new EventEmitter();
      event = fn => { this.bus.on('change', fn); return { dispose: () => this.bus.off('change', fn) }; };
      fire(document) { this.bus.emit('change', document); }
      dispose() { this.bus.removeAllListeners(); }
    },
    Uri: { joinPath: (base, name) => uri(base.path + '/' + name) },
    workspace: {
      getWorkspaceFolder: () => folder, onDidOpenTextDocument: listen('open'), onDidCloseTextDocument: listen('close'),
      onDidChangeTextDocument: listen('change'),
      fs: { readFile: async location => {
        assert.equal(location.path, '/workspace/OpenAPI-token.secret');
        return Buffer.from(key + '\n');
      } }
    }
  };
  const context = { extensionUri: uri('/extension'), subscriptions: [] };
  function edit(newText) {
    text = newText;
    document.version++;
    listeners.change({ document, contentChanges: [{ text }] });
  }
  function start(getProfile, demo) {
    const analysis = registerConceptAnalysis(vscode, context, getProfile, demo);
    analysis.onDidChange(doc => {
      const report = analysis.getReport(doc);
      if (!report) findings.delete(doc.uri);
      else if (report !== findings.get(doc.uri)) {
        findings.set(doc.uri, report);
        events.emit('published', doc.uri, report.concepts);
      }
    });
    return analysis;
  }
  return { listeners, events, findings, key, original, document, editor, tab, window, vscode, uri, context, start, edit };
}

test('opening a source editor publishes a concept report and refreshes verified rules locally', async t => {
  const { listeners, events, findings, key, original, document, editor, tab, window, uri, context, start, edit } = editorFixture();
  const log = t.mock.method(console, 'log', () => {});
  const errorLog = t.mock.method(console, 'error', () => {});
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    assert.equal(options.headers.Authorization, 'Bearer ' + key);
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'gpt-6.1-terra');
    assert.deepEqual(body.reasoning, { effort: 'low', mode: 'standard' });
    assert.equal(body.text.verbosity, 'low');
    assert.equal(body.max_output_tokens, 8192);
    assert.equal(body.service_tier, 'default');
    assert.equal(JSON.parse(body.input).developerExpertise, undefined);
    assert.equal(body.text.format.strict, true);
    assert.equal(body.text.format.name, 'source_concepts');
    assert.ok(!body.text.format.schema.properties.concepts.items.properties.explanation);
    assert.ok(!body.text.format.schema.properties.concepts.items.properties.walkthrough);
    const shape = body.text.format.schema.properties.concepts.items;
    assert.deepEqual(shape.properties.level.enum, [1, 2, 3]);
    assert.ok(['level', 'expertiseArea', 'subject'].every(key => shape.required.includes(key)));
    assert.equal(body.input.includes(key), false);
    assert.deepEqual(JSON.parse(body.input).lines[1], [1, 'const read = x => x;']);
    return apiOutput([
      { id: 'lambda', name: 'Lambda', category: 'language', level: 2, expertiseArea: 'programmingLanguages', subject: 'javascript',
        rule: { kind: 'arrow_function' }, anchors: [anchor(1, 'x => x')] },
      { id: 'abstraction', name: 'Abstraction', rule: null, anchors: [anchor(1, 'read')] }
    ]);
  });
  const first = once(events, 'published');
  start();
  listeners.visible([editor, editor]);
  listeners.open(document);
  listeners.open({ ...document, uri: uri('/workspace/background.js') });
  const [publishedUri, initial] = await first;
  assert.equal(publishedUri, document.uri);
  assert.equal(initial.length, 2);
  const [lambda, abstraction] = initial;
  assert.equal(lambda.name, 'Lambda');
  assert.equal(lambda.id, 'lambda');
  assert.deepEqual([lambda.level, lambda.expertiseArea, lambda.subject], [2, 'programmingLanguages', 'javascript']);
  assert.deepEqual(lambda.instances[0].range.start, { line: 1, character: 13 });
  assert.deepEqual(lambda.instances[0].range.end, { line: 1, character: 19 });
  assert.equal(abstraction.name, 'Abstraction');
  assert.deepEqual(abstraction.instances[0].range.start, { line: 1, character: 6 });
  assert.equal(findings.size, 1);
  const refreshed = once(events, 'published');
  edit('\n' + original + 'const next = y => y * 2;');
  assert.equal(findings.has(document.uri), false);
  const [, local] = await refreshed;
  assert.deepEqual(local[0].instances.map(d => d.range.start.line), [2, 3]);
  assert.ok(local.length === 1 && local[0].id === 'lambda');
  assert.deepEqual([local[0].level, local[0].expertiseArea, local[0].subject], [2, 'programmingLanguages', 'javascript']);
  const cleared = once(events, 'published');
  edit('const value = 0;');
  assert.deepEqual((await cleared)[1], []);
  assert.equal(fetchMock.mock.callCount(), 1);
  // Closing one split keeps the analysis, closing the last tab allows a fresh open.
  listeners.tabs({ closed: [tab] });
  listeners.visible([editor]);
  assert.equal(findings.has(document.uri), true);
  window.tabGroups.all[0].tabs = [];
  listeners.tabs({ closed: [tab] });
  assert.equal(findings.size, 0);
  // The same content can reuse discovery after a close and reopen.
  edit(original);
  const reopened = once(events, 'published');
  listeners.visible([editor]);
  assert.deepEqual((await reopened)[1], initial);
  assert.equal(fetchMock.mock.callCount(), 1);
  listeners.close(document);
  // A new snapshot is discovered again. Editing it in flight must not resurrect stale ranges.
  edit(original + ' ');
  const updated = once(events, 'published');
  listeners.visible([editor]);
  edit('\n' + original);
  assert.deepEqual((await updated)[1][0].instances.map(d => d.range.start.line), [2]);
  assert.equal(fetchMock.mock.callCount(), 2);
  listeners.close(document);
  const failed = once(events, 'notification');
  fetchMock.mock.mockImplementation(async () => ({ ok: false, status: 401 }));
  listeners.visible([editor]);
  assert.match((await failed)[0], /src\/show\.js.*HTTP 401/);
  assert.equal(findings.size, 0);
  assert.equal(log.mock.callCount(), 0);
  assert.equal(errorLog.mock.callCount(), 0);
  for (const disposable of context.subscriptions) disposable.dispose();
});

test('a broad function match leaves inner sidebar statements eligible for a focused coverage review', async t => {
  const source = await readFile(path.join(__dirname, '../examples/sidebar.js'), 'utf8');
  const lines = source.split(/\r?\n/);
  const at = quote => anchor(lines.findIndex(line => line.includes(quote)), quote);
  const { events, start, context } = editorFixture(source);
  const requests = [];
  const declaration = {
    id: 'concept.function-declaration', name: 'Function declaration', category: 'language',
    rule: { kind: 'function_declaration' }, anchors: [at('function render()')]
  };
  const hitTest = {
    id: 'concept.hit-testing', name: 'Hit testing', category: 'domain',
    rule: null, anchors: [at('renderer.idAt')]
  };
  const transform = {
    id: 'concept.coordinate-transformation', name: 'Coordinate transformation', category: 'computing',
    rule: null, anchors: [at('window.devicePixelRatio'), at('event.offsetX * scale')]
  };
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    requests.push(JSON.parse(JSON.parse(options.body).input));
    return apiOutput(requests.length === 1 ? [declaration] : [hitTest, transform]);
  });
  const first = once(events, 'published');
  start();
  t.after(() => context.subscriptions.forEach(subscription => subscription.dispose()));
  const [, initial] = await first;
  const [, expanded] = await once(events, 'published');
  assert.ok(initial.every(d => d.id === declaration.id));
  assert.equal(requests.length, 2);
  const review = requests[1].review;
  assert.deepEqual(review.existingConcepts, [{ id: declaration.id, category: 'language' }]);
  assert.ok(review.uncoveredLines.includes(at('renderer.idAt').line));
  assert.ok(review.uncoveredLines.includes(at('window.devicePixelRatio').line));
  assert.ok(!review.uncoveredLines.includes(at('function render()').line));
  assert.ok(!review.uncoveredLines.includes(at('// Wheel zoom').line));
  assert.deepEqual(new Set(expanded.map(d => d.id)), new Set([declaration.id, hitTest.id, transform.id]));
  const overlapping = expanded.filter(c => c.instances.some(d => d.range.start.line === at('renderer.idAt').line));
  assert.ok(overlapping.some(d => d.name === hitTest.name));
  assert.ok(overlapping.some(d => d.name === transform.name));
});

test('a syntax-only result triggers a depth review even at full coverage and survives a review failure', async t => {
  const { events, findings, document, start, context } = editorFixture('const a = 1;\nconst b = a;');
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    requests.push(JSON.parse(JSON.parse(options.body).input));
    if (requests.length > 1) return { ok: false, status: 429 };
    return apiOutput([{
      id: 'concept.variable-binding', name: 'Variable binding', category: 'language',
      rule: { kind: 'lexical_declaration' }, anchors: [anchor(0, 'const a')]
    }]);
  });
  const warned = once(events, 'warning');
  const analysis = start();
  const phases = [analysis.getState(document).phase];
  analysis.onDidChange(doc => phases.push(analysis.getState(doc)?.phase));
  t.after(() => context.subscriptions.forEach(subscription => subscription.dispose()));
  assert.match((await warned)[0], /coverage review.*HTTP 429/);
  assert.deepEqual(requests[1].review.uncoveredLines, []);
  assert.equal(findings.get(document.uri).concepts[0].instances.length, 2);
  assert.equal(phases[0], 'discovering');
  assert.ok(phases.includes('reviewing'));
  assert.equal(phases.at(-1), undefined);
});

test('coverage counts verified starting lines and skips standalone comments and delimiters', async () => {
  const lines = ['#include <math.h>', '', '/* about the calculation', '   continued */', 'int clamp(int x) {',
    '  return x < 0 ? 0 : x;', '}', '/* explanation */ int floor = 0;'];
  const report = await buildReport({
    file: 'sample.c', lines, version: 1, astLanguage: 'c', signal: controller.signal,
    concepts: [{ id: 'branching', name: 'Branching', rule: null, anchors: [anchor(5, 'x < 0'), anchor(7, 'missing')] }]
  });
  assert.deepEqual(report.coverage, { substantiveLines: 4, coveredLines: 1, uncoveredLines: [0, 4, 7] });
});

test('API failures produce actionable errors without echoing provider content', async t => {
  const input = { token: 'test', languageId: 'go', astLanguage: 'go', lines: ['package main'], signal: controller.signal };
  const mock = t.mock.method(globalThis, 'fetch', async () => ({ ok: false, status: 401 }));
  await assert.rejects(extractConcepts(input), /HTTP 401/);
  mock.mock.mockImplementation(async () => ({ ok: true, json: async () => ({ status: 'incomplete' }) }));
  await assert.rejects(extractConcepts(input), /did not complete/);
  mock.mock.mockImplementation(async () => ({ ok: true, json: async () => ({
    status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }
  }) }));
  await assert.rejects(extractConcepts(input), /output token limit.*Explainer Profile/);
  mock.mock.mockImplementation(async () => ({ ok: true, json: async () => ({
    status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'private' }] }]
  }) }));
  await assert.rejects(extractConcepts(input), /declined/);
});

test('both discovery passes use one request configuration and expertise does not partition discovery', async t => {
  const { start, listeners, context, editor, document } = editorFixture('f();\ng();');
  let profile = readProfile({ request: { effort: 'medium', verbosity: 'high', timeoutSeconds: 37, maxOutputTokens: 12345 } });
  const calls = [], timeouts = [];
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', ms => { timeouts.push(ms); return timeout(ms); });
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    calls.push(JSON.parse(options.body));
    return apiOutput([]);
  });
  const analysis = start(() => profile);
  t.after(() => context.subscriptions.forEach(subscription => subscription.dispose()));
  function completed() {
    return new Promise(resolve => {
      const listener = analysis.onDidChange(doc => {
        const state = analysis.getState(doc);
        if (state?.report && !state.phase) { listener.dispose(); resolve(); }
      });
    });
  }
  await completed();
  assert.equal(calls.length, 2);
  assert.deepEqual(timeouts, [37000, 37000]);
  assert.ok(calls.every(call => call.reasoning.effort === 'medium' && call.text.verbosity === 'high' &&
    call.max_output_tokens === 12345 && !Object.hasOwn(JSON.parse(call.input), 'developerExpertise')));
  async function reopen() {
    listeners.close(document);
    const ready = completed();
    listeners.visible([editor]);
    await ready;
  }
  profile = readProfile({ ...profile, expertise: { domainKnowledge: 'expert' },
    inventory: { technologies: [{ id: 'npm:private-subject', label: 'private-subject' }] },
    ratings: { technologies: { 'npm:private-subject': 'novice' } } });
  await reopen();
  assert.equal(calls.length, 2);
  profile = readProfile({ ...profile, request: { ...profile.request, effort: 'high' } });
  await reopen();
  assert.equal(calls.length, 4);
  assert.ok(calls.slice(2).every(call => call.reasoning.effort === 'high'));
  for (const [index, call] of calls.slice(2).entries()) {
    assert.equal(call.input, calls[index].input);
    assert.equal(call.instructions, calls[index].instructions);
    assert.ok(!JSON.stringify(call).includes('private-subject'));
  }
});

test('a demo restart resumes an interrupted review and replays completed discovery across expertise levels', async t => {
  const disk = new Map(), calls = [];
  const demo = { track() {}, read: (kind, key) => disk.get(kind + key),
    save: (kind, key, value) => disk.set(kind + key, structuredClone(value)) };
  let failReview = true;
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { review } = JSON.parse(JSON.parse(options.body).input);
    calls.push(review ? 'review' : 'discovery');
    if (review && failReview) return { ok: false, status: 429 };
    return apiOutput([{ id: review ? 'callback' : 'lambda', name: 'Function', category: 'computing',
      anchors: [anchor(review ? 1 : 0, review ? 'g()' : 'f()')], rule: null }]);
  });
  async function open(expertise, offline = false) {
    const f = editorFixture('f();\ng();');
    f.document.version = offline ? 42 : 1;
    if (offline) f.vscode.workspace.fs.readFile = async () => { throw new Error('Offline'); };
    const analysis = f.start(() => readProfile({ expertise: { programmingTheory: expertise } }), demo);
    await new Promise(resolve => analysis.onDidChange(doc => {
      if (doc === f.document && !analysis.getState(doc)?.phase) resolve();
    }));
    const report = analysis.getReport(f.document);
    f.context.subscriptions.forEach(d => d.dispose());
    return report;
  }
  assert.equal((await open('novice')).concepts.length, 1);
  failReview = false;
  assert.equal((await open('novice')).concepts.length, 2);
  const replay = await open('expert', true);
  assert.equal(replay.concepts.length, 2);
  assert.equal(replay.documentVersion, 42);
  assert.deepEqual(calls, ['discovery', 'review', 'review']);
});
