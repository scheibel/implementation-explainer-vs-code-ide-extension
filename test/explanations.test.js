const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate: tick } = require('node:timers/promises');
const { registerExplanations } = require('../src/explanations');
const { readProfile, createProfileStore } = require('../src/profile');

function fixture(t, getProfile, demo) {
  const uri = { toString: () => 'file:///sample.js' };
  let source = 'const f = x => x;\nf(1);';
  const document = {
    uri, languageId: 'javascript', version: 1,
    getText(range) { return range ? source.slice(this.offsetAt(range.start), this.offsetAt(range.end)) : source; },
    offsetAt({ line, character }) {
      return source.split('\n').slice(0, line).reduce((offset, text) => offset + text.length + 1, character);
    }
  };
  const range = { start: { line: 0, character: 10 }, end: { line: 0, character: 16 } };
  const report = { documentUri: uri.toString(), documentVersion: 1, path: 'sample.js', concepts:
    ['lambda', 'callback'].map(id => ({ id, name: id, category: 'language', instances: [{ range }] })) };
  const commands = new Map();
  const listeners = {};
  const focus = [];
  const reveals = [];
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
    Range: class {
      constructor(line, character, endLine, endCharacter) {
        this.start = { line, character };
        this.end = { line: endLine, character: endCharacter };
      }
    },
    Disposable: class { constructor(dispose) { this.dispose = dispose; } },
    Uri: { joinPath: () => uri },
    workspace: {
      textDocuments: [document], getWorkspaceFolder: () => undefined,
      fs: { readFile: async () => Buffer.from('synthetic-secret') },
      onDidChangeTextDocument: listen('change'), onDidCloseTextDocument: listen('close')
    },
    window: {
      registerWebviewViewProvider(_id, provider) { return listen('provider')(provider); },
      visibleTextEditors: [{ document, viewColumn: 1 }],
      async showTextDocument(doc, options) { reveals.push({ doc, ...options }); },
      activeTextEditor: { document, selection: { active: range.start } },
      showQuickPick: async choices => choices[1],
      showInformationMessage: message => notices.push(message)
    }
  };
  const context = { extensionUri: uri, subscriptions: [] };
  registerExplanations(vscode, context, doc => doc.version === report.documentVersion ? report : undefined, getProfile, demo);
  t.after(() => context.subscriptions.forEach(item => item.dispose()));
  const requests = [];
  t.mock.method(globalThis, 'fetch', (_url, options) => new Promise(resolve => {
    requests.push({
      body: JSON.parse(options.body), signal: options.signal,
      finish(explanation = 'A function <value>.', rich = {}) {
        resolve({ ok: true, json: async () => ({ status: 'completed', output: [
          { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ explanation, walkthrough: 'Follow x through f.', table: null, diagram: null, related: [], ...rich }) }] }
        ] }) });
      },
      fail() { resolve({ ok: false, status: 429 }); }
    });
  }));
  const target = (id, occurrence = range) => ({
    uri: uri.toString(), version: report.documentVersion, id,
    span: [occurrence.start.line, occurrence.start.character, occurrence.end.line, occurrence.end.character].join(',')
  });
  return { document, report, range, view, focus, notices, requests, listeners, target, reveals, setSource(text) { source = text; },
    navigate: commands.get('implementationExplainer.navigateExplanation'),
    explain: commands.get('implementationExplainer.explain'), cancel: commands.get('implementationExplainer.cancelExplanation') };
}

test('explicit selection shares one request and the panel reuses cached text', async t => {
  const f = fixture(t);
  const lambda = f.target('lambda');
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
    concept: { id: 'lambda', name: 'lambda', category: 'language' }, range: f.range, availableConcepts: [{ id: 'callback', name: 'callback', range: f.range }], relations: [], developerExpertise: readProfile().expertise });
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
  const a = f.target('lambda'), b = f.target('callback');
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
  f.setSource('const f = x => x;\nf(2);');
  f.listeners.change({ document: f.document, contentChanges: [{}] });
  assert.match(f.view.webview.html, /Source changed/);
  await f.explain(b);
  assert.equal(f.requests.length, 4);
  assert.match(f.notices[0], /occurrence has changed/);
  f.report.documentVersion = f.document.version;
  const fresh = f.explain(f.target('callback'));
  await tick();
  assert.equal(f.requests.length, 5);
  f.requests[4].finish('Current version');
  await fresh;
  assert.match(f.view.webview.html, /Current version/);
});

test('two instances of one concept have separate explanations and edits cancel an in-flight walkthrough', async t => {
  const f = fixture(t);
  f.setSource('const a = x => x;\nconst b = x => -x;');
  const otherRange = { start: { line: 1, character: 10 }, end: { line: 1, character: 17 } };
  f.report.concepts[0].instances.push({ range: otherRange });
  const original = f.explain(f.target('lambda'));
  await tick();
  f.requests[0].finish('The identity function');
  await original;
  const second = f.explain(f.target('lambda', otherRange));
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

function actions(view) {
  return [...view.webview.html.matchAll(/href="command:implementationExplainer\.navigateExplanation\?([^"]+)"/g)]
    .map(match => JSON.parse(decodeURIComponent(match[1]))[0]);
}

test('rich explanations link verified concepts and breadcrumbs restore the exact root occurrence', async t => {
  const f = fixture(t);
  const root = { start: { line: 2, character: 10 }, end: { line: 2, character: 20 } };
  const sibling = { start: { line: 3, character: 0 }, end: { line: 3, character: 6 } };
  f.setSource('const f = x => x;\nf(1);\nconst g = x => x < 3;\nrun(g);');
  f.report.concepts[0].instances.push({ range: root });
  f.report.concepts[1].instances.push({ range: sibling });
  const a = f.explain(f.target('lambda', root));
  await tick();
  const body = f.requests[0].body;
  assert.ok(body.text.format.schema.required.includes('table'));
  assert.ok(body.text.format.schema.required.includes('diagram'));
  assert.deepEqual(JSON.parse(body.input).availableConcepts[0].range, sibling);
  f.requests[0].finish('This function acts as a [[callback]].', {
    table: { caption: 'Values passed to g', columns: ['Input', 'Result'], rows: [['2', 'true']] },
    diagram: { caption: 'Control flow', steps: ['run(g)', 'g(2)', '2 < 3'] },
    related: [{ id: 'callback', reason: 'run calls the supplied function.' }, { id: 'invented', reason: 'unverified' }]
  });
  await a;
  const html = f.view.webview.html;
  assert.match(html, /<pre><code>x =&gt; x &lt; 3<\/code>/);
  assert.match(html, /<caption>Values passed to g<\/caption>/);
  assert.match(html, /<td>true<\/td>/);
  assert.match(html, /<svg role="img"/);
  assert.match(html, /<figcaption>Control flow<\/figcaption>/);
  assert.match(html, /2 &lt; 3/);
  assert.match(html, /This function acts as a <a href="command:[^"]+">callback<\/a>/);
  assert.doesNotMatch(html, /invented|unverified/);
  assert.deepEqual(f.view.webview.options.enableCommandUris, ['implementationExplainer.navigateExplanation']);
  const [next] = actions(f.view);
  await f.navigate({ ...next, related: 'invented' });
  assert.equal(f.requests.length, 1);
  const b = f.navigate(next);
  await tick();
  assert.equal(f.requests.length, 2);
  assert.deepEqual(JSON.parse(f.requests[1].body.input).range, sibling);
  assert.deepEqual(f.reveals[0].selection.start, sibling.start);
  assert.equal(f.reveals[0].viewColumn, 1);
  const [back] = actions(f.view);
  assert.equal(back.crumb, 0);
  await f.navigate(back);
  assert.ok(f.requests[1].signal.aborted);
  f.requests[1].finish('A superseded drill-down');
  await b;
  assert.equal(f.requests.length, 2);
  assert.deepEqual(f.reveals[1].selection.start, root.start);
  assert.deepEqual(f.reveals[1].selection.end, root.end);
  assert.match(f.view.webview.html, /This function acts/);
  assert.doesNotMatch(f.view.webview.html, /Explanation history|superseded/);
  await f.navigate(next);
  assert.equal(f.requests.length, 2);
});

test('multi-level breadcrumbs, cached links, cycles, and stale source navigation', async t => {
  const f = fixture(t);
  f.report.concepts.push({ ...f.report.concepts[0], id: 'closure', name: 'Closure' });
  async function complete(promise, related) {
    await tick();
    f.requests.at(-1).finish('Uses [[' + related + ']].', { related: [{ id: related, reason: 'Connected here.' }] });
    await promise;
  }
  const go = id => f.navigate(actions(f.view).find(action => action.related === id));
  await complete(f.explain(f.target('lambda')), 'callback');
  await complete(go('callback'), 'closure');
  await complete(go('closure'), 'lambda');
  assert.deepEqual(actions(f.view).filter(a => 'crumb' in a).map(a => a.crumb), [0, 1]);
  await go('lambda');
  assert.doesNotMatch(f.view.webview.html, /Explanation history/);
  await go('callback');
  await go('closure');
  assert.equal(f.requests.length, 3);
  await f.navigate(actions(f.view).find(action => action.crumb === 1));
  assert.match(f.view.webview.html, /<h1>callback<\/h1>/);
  assert.equal(actions(f.view).filter(a => 'crumb' in a).length, 1);
  const [old] = actions(f.view);
  f.document.version++;
  f.listeners.change({ document: f.document, contentChanges: [{}] });
  assert.deepEqual(actions(f.view), []);
  const visits = f.reveals.length;
  await f.navigate(old);
  assert.equal(f.reveals.length, visits);
  assert.equal(f.requests.length, 3);
});

test('invalid optional visuals leave the explanation usable and an independent selection starts a new trail', async t => {
  const f = fixture(t);
  const a = f.explain(f.target('lambda'));
  await tick();
  f.requests[0].finish('See [[callback]].', {
    table: { caption: 'Values', columns: ['Input', 'Output'], rows: [['incomplete']] },
    diagram: { caption: 'One step', steps: ['only one'] },
    related: [{ id: 'callback', reason: '<script>untrusted text</script>' }]
  });
  await a;
  assert.match(f.view.webview.html, /&lt;script&gt;untrusted text&lt;\/script&gt;/);
  assert.doesNotMatch(f.view.webview.html, /<table>|<svg|<script>/);
  const b = f.navigate(actions(f.view)[0]);
  await tick();
  f.requests[1].finish();
  await b;
  const [oldCrumb] = actions(f.view);
  assert.equal(oldCrumb.crumb, 0);
  await f.explain(f.target('callback'));
  assert.doesNotMatch(f.view.webview.html, /Explanation history/);
  await f.navigate(oldCrumb);
  assert.match(f.view.webview.html, /<h1>callback<\/h1>/);
  assert.equal(f.requests.length, 2);
});

test('expertise and model settings partition pending, cached and breadcrumb explanations', async t => {
  const store = createProfileStore({ get() {}, async update() {} });
  const f = fixture(t, store.get);
  const a = f.explain(f.target('lambda'));
  await tick();
  f.requests[0].finish('Initial reader', { related: [{ id: 'callback', reason: 'Used here.' }] });
  await a;
  const b = f.navigate(actions(f.view)[0]);
  await tick();
  f.requests[1].finish('Initial callback');
  await b;
  const [back] = actions(f.view);
  await store.set('expertise', 'domainKnowledge', 'novice');
  await store.set('expertise', 'programmingLanguages', 'expert');
  assert.equal(f.requests.length, 2);
  const tailored = f.navigate(back);
  await tick();
  const body = f.requests[2].body;
  assert.deepEqual(JSON.parse(body.input).developerExpertise, {
    programmingLanguages: 'expert', programmingTheory: 'experienced',
    domainKnowledge: 'novice', projectTechnologies: 'experienced'
  });
  assert.match(body.instructions, /Apply each rating independently/);
  await store.set('request', 'serviceTier', 'fast');
  await store.set('request', 'mode', 'pro');
  await store.set('request', 'maxOutputTokens', 10000);
  const revised = f.explain(f.target('lambda'));
  await tick();
  assert.ok(f.requests[2].signal.aborted);
  assert.equal(f.requests[3].body.service_tier, 'fast');
  assert.equal(f.requests[3].body.reasoning.mode, 'pro');
  assert.equal(f.requests[3].body.max_output_tokens, 10000);
  f.requests[2].finish('Superseded settings');
  f.requests[3].finish('Tailored walkthrough');
  await Promise.all([tailored, revised]);
  await f.explain(f.target('lambda'));
  assert.equal(f.requests.length, 4);
  assert.match(f.view.webview.html, /Tailored walkthrough/);
});

test('explanations use current named ratings and reuse the default explanation for an unrated inventory', async t => {
  const store = createProfileStore({ get() {}, async update() {} });
  const f = fixture(t, store.get);
  Object.assign(f.report.concepts[0], { level: 2, expertiseArea: 'programmingLanguages', subject: 'javascript' });
  const target = f.target('lambda');
  const first = f.explain(target);
  await tick();
  f.requests[0].finish('General expertise');
  await first;
  const js = { id: 'javascript', label: 'JavaScript' }, react = { id: 'npm:react', label: 'react' };
  await store.setInventory({ languages: [js], technologies: [react] });
  await f.explain(target);
  assert.equal(f.requests.length, 1);
  await store.set('languages', js.id, 'expert');
  await store.set('technologies', react.id, 'novice');
  const revised = f.explain(target);
  await tick();
  const { developerExpertise, concept } = JSON.parse(f.requests[1].body.input);
  assert.deepEqual([concept.level, concept.readerLevel], [2, 3]);
  assert.deepEqual(developerExpertise.languages, [{ ...js, level: 'expert' }]);
  assert.deepEqual(developerExpertise.technologies, [{ ...react, level: 'novice' }]);
  f.requests[1].finish('Specific expertise');
  await revised;
  await store.setInventory({ languages: [], technologies: [] });
  await f.explain(target);
  assert.equal(f.requests.length, 2);
  assert.match(f.view.webview.html, /General expertise/);
});

test('a fresh demo session replays all three rehearsed expertise levels and misses changed explanation inputs', async t => {
  const disk = new Map();
  const demo = { track() {}, read: (kind, key) => disk.get(kind + key),
    save: (kind, key, value) => disk.set(kind + key, structuredClone(value)) };
  const store = createProfileStore({ get() {}, async update() {} });
  const levels = ['novice', 'experienced', 'expert'];
  const rehearsal = fixture(t, store.get, demo);
  for (const level of levels) {
    await store.set('expertise', 'programmingLanguages', level);
    const done = rehearsal.explain(rehearsal.target('lambda'));
    await tick();
    rehearsal.requests.at(-1).finish('Walkthrough for ' + level);
    await done;
  }
  assert.equal(rehearsal.requests.length, 3);
  const replay = fixture(t, store.get, demo);
  for (const level of levels) {
    await store.set('expertise', 'programmingLanguages', level);
    await replay.explain(replay.target('lambda'));
    assert.ok(replay.view.webview.html.includes('Walkthrough for ' + level));
  }
  assert.equal(replay.requests.length, 0);
  replay.report.concepts[1].name = 'New related concept name';
  const changed = replay.explain(replay.target('lambda'));
  await tick();
  assert.equal(replay.requests.length, 1);
  replay.requests[0].fail();
  await changed;
  assert.equal(disk.size, 3);
});
