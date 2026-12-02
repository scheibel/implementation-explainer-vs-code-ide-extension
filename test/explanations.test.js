const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate: tick } = require('node:timers/promises');
const { registerExplanations } = require('../src/explanations');

function fixture(t) {
  const uri = { toString: () => 'file:///sample.js' };
  const document = { uri, languageId: 'javascript', version: 1, getText: () => 'const f = x => x;\nf(1);' };
  const range = { start: { line: 0, character: 10 }, end: { line: 0, character: 16 } };
  const report = { documentUri: uri.toString(), documentVersion: 1, path: 'sample.js', concepts:
    ['lambda', 'callback'].map(id => ({ id, name: id, category: 'language', instances: [{ range }] })) };
  const commands = new Map();
  const listeners = {};
  const focus = [];
  const notices = [];
  const view = { webview: {}, onDidDispose() {} };
  const disposable = { dispose() {} };
  const listen = key => fn => { listeners[key] = fn; return disposable; };
  const vscode = {
    commands: {
      registerCommand(id, fn) { commands.set(id, fn); return disposable; },
      async executeCommand(id) {
        if (id.endsWith('.focus')) {
          focus.push(id);
          listeners.provider.resolveWebviewView(view);
        }
      }
    },
    MarkdownString: class {
      value = '';
      appendText(text) { this.value += text; }
      appendMarkdown(text) { this.value += text; }
    },
    Hover: class { constructor(contents) { this.contents = contents; } },
    Disposable: class { constructor(dispose) { this.dispose = dispose; } },
    Uri: { joinPath: () => uri },
    workspace: {
      textDocuments: [document], getWorkspaceFolder: () => undefined,
      fs: { readFile: async () => Buffer.from('synthetic-secret') },
      onDidChangeTextDocument: listen('change'), onDidCloseTextDocument: listen('close')
    },
    languages: { registerHoverProvider(_selector, provider) { return listen('hover')(provider); } },
    window: {
      registerWebviewViewProvider(_id, provider) { return listen('provider')(provider); },
      activeTextEditor: { document, selection: { active: range.start } },
      showQuickPick: async choices => choices[1],
      showInformationMessage: message => notices.push(message)
    }
  };
  const context = { extensionUri: uri, subscriptions: [] };
  registerExplanations(vscode, context, doc => doc.version === report.documentVersion ? report : undefined);
  t.after(() => context.subscriptions.forEach(item => item.dispose()));
  const requests = [];
  t.mock.method(globalThis, 'fetch', (_url, options) => new Promise(resolve => {
    requests.push({
      body: JSON.parse(options.body), signal: options.signal,
      finish(explanation = 'A function <value>.') {
        resolve({ ok: true, json: async () => ({ status: 'completed', output: [
          { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ explanation, walkthrough: 'Follow x through f.' }) }] }
        ] }) });
      },
      fail() { resolve({ ok: false, status: 429 }); }
    });
  }));
  const hover = () => listeners.hover.provideHover(document, range.start).contents;
  const links = () => [...hover().value.matchAll(/command:implementationExplainer\.explain\?([^)]*)/g)]
    .map(match => JSON.parse(decodeURIComponent(match[1]))[0]);
  return { document, report, range, view, focus, notices, requests, listeners, hover, links,
    explain: commands.get('implementationExplainer.explain'), cancel: commands.get('implementationExplainer.cancelExplanation') };
}

test('hover is free, explicit selection shares one request, and the panel reuses cached text', async t => {
  const f = fixture(t);
  const [lambda, callback] = f.links();
  assert.deepEqual(f.hover().isTrusted, { enabledCommands: ['implementationExplainer.explain'] });
  assert.deepEqual([lambda.id, callback.id], ['lambda', 'callback']);
  assert.equal(f.requests.length, 0);
  const one = f.explain(lambda);
  const duplicate = f.explain(lambda);
  await tick();
  assert.equal(f.requests.length, 1);
  assert.match(f.view.webview.html, /Generating explanation/);
  assert.match(f.view.webview.html, /sample\.js:1:11/);
  const { body } = f.requests[0];
  assert.equal(body.text.format.name, 'concept_explanation');
  assert.deepEqual(JSON.parse(body.input), { languageId: 'javascript', source: f.document.getText(),
    concept: { id: 'lambda', name: 'lambda', category: 'language' }, range: f.range });
  f.requests[0].finish();
  await Promise.all([one, duplicate]);
  assert.match(f.view.webview.html, /A function &lt;value&gt;/);
  assert.match(f.view.webview.html, /Follow x through f/);
  await f.explain(lambda);
  assert.equal(f.requests.length, 1);
  assert.ok(f.focus.every(id => id === 'implementationExplainer.explanation.focus'));
  const another = f.explain(); // Command Palette resolves overlapping occurrences through the picker.
  await tick();
  assert.equal(JSON.parse(f.requests[1].body.input).concept.id, 'callback');
  f.requests[1].finish();
  await another;
});

test('cancellation, failed requests and edits cannot publish stale text or poison the cache', async t => {
  const f = fixture(t);
  const [a, b] = f.links();
  const first = f.explain(a);
  await tick();
  const second = f.explain(b);
  await tick();
  assert.ok(f.requests[0].signal.aborted);
  f.requests[0].finish('Superseded answer');
  f.requests[1].fail();
  await Promise.all([first, second]);
  assert.match(f.view.webview.html, /HTTP 429/);
  assert.doesNotMatch(f.view.webview.html, /Superseded answer/);
  const retry = f.explain(b);
  await tick();
  f.cancel();
  assert.ok(f.requests[2].signal.aborted);
  f.requests[2].finish('Late response');
  await retry;
  assert.match(f.view.webview.html, /canceled/);
  const success = f.explain(b);
  await tick();
  f.requests[3].finish();
  await success;
  f.document.version++;
  f.document.getText = () => 'const f = x => x;\nf(2);';
  f.listeners.change({ document: f.document, contentChanges: [{}] });
  assert.match(f.view.webview.html, /Source changed/);
  await f.explain(b);
  assert.equal(f.requests.length, 4);
  assert.match(f.notices[0], /occurrence has changed/);
  f.report.documentVersion = f.document.version;
  const fresh = f.explain(f.links()[1]);
  await tick();
  assert.equal(f.requests.length, 5);
  f.requests[4].finish('Current version');
  await fresh;
  assert.match(f.view.webview.html, /Current version/);
});

test('two instances of one concept have separate explanations and edits cancel an in-flight walkthrough', async t => {
  const f = fixture(t);
  f.document.getText = () => 'const a = x => x;\nconst b = x => -x;';
  const otherRange = { start: { line: 1, character: 10 }, end: { line: 1, character: 17 } };
  f.report.concepts[0].instances.push({ range: otherRange });
  const original = f.explain(f.links()[0]);
  await tick();
  f.requests[0].finish('The identity function');
  await original;
  assert.equal(f.listeners.hover.provideHover(f.document, otherRange.end), undefined);
  const hover = f.listeners.hover.provideHover(f.document, otherRange.start);
  const encoded = hover.contents.value.match(/command:implementationExplainer\.explain\?([^)]*)/)[1];
  const [target] = JSON.parse(decodeURIComponent(encoded));
  const second = f.explain(target);
  await tick();
  assert.equal(f.requests.length, 2);
  assert.deepEqual(JSON.parse(f.requests[1].body.input).range, otherRange);
  f.document.version++;
  f.listeners.change({ document: f.document, contentChanges: [{}] });
  assert.ok(f.requests[1].signal.aborted);
  f.requests[1].finish('Old second occurrence');
  await second;
  assert.match(f.view.webview.html, /Source changed/);
  assert.doesNotMatch(f.view.webview.html, /Old second occurrence/);
});
