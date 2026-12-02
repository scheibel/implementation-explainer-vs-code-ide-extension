const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const { registerConceptAnalysis } = require('../src/conceptAnalysis');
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

test('opening a source editor publishes concept diagnostics and refreshes verified rules locally', async t => {
  const listeners = {};
  const events = new EventEmitter();
  const findings = new Map();
  const log = t.mock.method(console, 'log', () => {});
  const errorLog = t.mock.method(console, 'error', () => {});
  const listen = name => fn => { listeners[name] = fn; return { dispose() {} }; };
  const uri = path => ({ scheme: 'file', path, toString: () => 'file://' + path });
  const folder = { uri: uri('/workspace') };
  const key = 'synthetic-test-key';
  const original = '// 🦊\r\nconst read = x => x;\r\n';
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
    tabGroups: { all: [{ tabs: [tab] }], onDidChangeTabs: listen('tabs') }
  };
  const vscode = {
    window, extensions: { all: [] }, TabInputText, Disposable: class { constructor(dispose) { this.dispose = dispose; } },
    Range: class {
      constructor(line, character, endLine, endCharacter) {
        this.start = { line, character };
        this.end = { line: endLine, character: endCharacter };
      }
    },
    DiagnosticSeverity: { Information: 2 },
    Diagnostic: class {
      constructor(range, message, severity) { Object.assign(this, { range, message, severity }); }
    },
    languages: { createDiagnosticCollection: () => ({
      set(uri, items) { findings.set(uri, items); events.emit('published', uri, items); },
      delete: uri => findings.delete(uri),
      dispose: () => findings.clear()
    }) },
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
  const explanation = 'This arrow expression defines an inline function.';
  function edit(newText) {
    text = newText;
    document.version++;
    listeners.change({ document, contentChanges: [{ text }] });
  }
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    assert.equal(options.headers.Authorization, 'Bearer ' + key);
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'gpt-6.1-terra');
    assert.equal(body.text.format.strict, true);
    assert.equal(body.input.includes(key), false);
    assert.deepEqual(JSON.parse(body.input).lines[1], [1, 'const read = x => x;']);
    return apiOutput([
      { id: 'lambda', name: 'Lambda', explanation, rule: { kind: 'arrow_function' }, anchors: [anchor(1, 'x => x')] },
      { id: 'abstraction', name: 'Abstraction', rule: null, anchors: [anchor(1, 'read')] }
    ]);
  });
  const first = once(events, 'published');
  registerConceptAnalysis(vscode, context);
  listeners.visible([editor, editor]);
  listeners.open(document);
  listeners.open({ ...document, uri: uri('/workspace/background.js') });
  const [publishedUri, initial] = await first;
  assert.equal(publishedUri, document.uri);
  assert.equal(initial.length, 2);
  const [lambda, abstraction] = initial;
  assert.equal(lambda.message, 'Lambda — ' + explanation);
  assert.equal(lambda.code, 'lambda');
  assert.equal(lambda.source, 'Implementation Explainer');
  assert.equal(lambda.severity, vscode.DiagnosticSeverity.Information);
  assert.deepEqual(lambda.range.start, { line: 1, character: 13 });
  assert.deepEqual(lambda.range.end, { line: 1, character: 19 });
  assert.equal(abstraction.message, 'Abstraction');
  assert.deepEqual(abstraction.range.start, { line: 1, character: 6 });
  assert.equal(findings.size, 1);
  const refreshed = once(events, 'published');
  edit('\n' + original + 'const next = y => y * 2;');
  assert.equal(findings.has(document.uri), false);
  const [, local] = await refreshed;
  assert.deepEqual(local.map(d => d.range.start.line), [2, 3]);
  assert.ok(local.every(d => d.code === 'lambda' && d.message === lambda.message));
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
  // An edit during extraction must not resurrect locations from the open snapshot.
  text = original;
  const reopened = once(events, 'published');
  listeners.visible([editor]);
  edit('\n' + original);
  assert.deepEqual((await reopened)[1].map(d => d.range.start.line), [2]);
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

test('API failures produce actionable errors without echoing provider content', async t => {
  const input = { token: 'test', languageId: 'go', astLanguage: 'go', lines: ['package main'], signal: controller.signal };
  const mock = t.mock.method(globalThis, 'fetch', async () => ({ ok: false, status: 401 }));
  await assert.rejects(extractConcepts(input), /HTTP 401/);
  mock.mock.mockImplementation(async () => ({ ok: true, json: async () => ({ status: 'incomplete' }) }));
  await assert.rejects(extractConcepts(input), /did not complete/);
  mock.mock.mockImplementation(async () => ({ ok: true, json: async () => ({
    status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'private' }] }]
  }) }));
  await assert.rejects(extractConcepts(input), /declined/);
});
