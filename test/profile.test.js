const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readProfile, explanationProfile, createProfileStore } = require('../src/profile');
const { registerProfileView } = require('../src/profileView');
const manifest = require('../package.json');

function workspaceState() {
  const values = new Map();
  return { get: key => values.get(key), update: async (key, value) => values.set(key, value) };
}

test('workspace profiles restore valid fields, merge rapid edits and recover after a failed save', async () => {
  const state = workspaceState();
  const store = createProfileStore(state);
  await Promise.all([store.set('expertise', 'domainKnowledge', 'novice'), store.set('request', 'effort', 'high')]);
  const restored = createProfileStore(state).get();
  assert.equal(restored.expertise.domainKnowledge, 'novice');
  assert.equal(restored.request.effort, 'high');
  assert.equal(createProfileStore(workspaceState()).get().expertise.domainKnowledge, 'experienced');
  assert.deepEqual(readProfile({ request: { mode: 'unknown', timeoutSeconds: -2, verbosity: 'high' } }).request,
    { ...readProfile().request, verbosity: 'high' });
  await assert.rejects(store.set('request', 'maxOutputTokens', 128001), /Invalid/);
  const update = state.update;
  state.update = async () => { throw new Error('Storage unavailable'); };
  await assert.rejects(store.set('request', 'effort', 'none'), /Storage/);
  assert.equal(store.get().request.effort, 'high');
  state.update = update;
  await store.set('request', 'effort', 'low');
  assert.equal(createProfileStore(state).get().request.effort, 'low');
});

test('the primary sidebar form saves selections and validates custom numeric values', async () => {
  const store = createProfileStore(workspaceState());
  const view = { webview: {}, onDidDispose() {} };
  const commands = new Map();
  let customInput;
  const vscode = {
    commands: { registerCommand(id, command) { commands.set(id, command); } },
    window: {
      registerWebviewViewProvider(id, provider) {
        const container = manifest.contributes.viewsContainers.activitybar.find(item =>
          manifest.contributes.views[item.id].some(item => item.id === id));
        assert.equal(container.title, 'Explainer Profile');
        provider.resolveWebviewView(view);
      },
      showInputBox: async options => {
        assert.match(options.validateInput('0.5'), /whole number/);
        assert.equal(options.validateInput('9000'), undefined);
        return customInput;
      }
    }
  };
  registerProfileView(vscode, { subscriptions: [] }, store);
  const handle = commands.get('implementationExplainer.setProfileField');
  assert.equal(view.webview.options.enableScripts, false);
  assert.match(view.webview.html, /Project-specific technologies/);
  const actions = [...view.webview.html.matchAll(/href="command:implementationExplainer\.setProfileField\?([^"]+)"/g)]
    .map(match => JSON.parse(decodeURIComponent(match[1]))[0]);
  await handle(actions.find(action => action.key === 'programmingTheory' && action.value === 'expert'));
  assert.equal(store.get().expertise.programmingTheory, 'expert');
  assert.match(view.webview.html, /Programming theory<\/span><strong>Expert/);
  const custom = actions.find(action => action.custom && action.key === 'maxOutputTokens');
  await handle(custom);
  assert.equal(store.get().request.maxOutputTokens, 8192);
  customInput = '9000';
  await handle(custom);
  assert.equal(store.get().request.maxOutputTokens, 9000);
  await handle({ section: 'request', key: 'maxOutputTokens', value: -1 });
  assert.equal(store.get().request.maxOutputTokens, 9000);
});

test('rescanning remembers individual ratings, inherits current defaults, and rejects stale choices', async () => {
  const state = workspaceState();
  const store = createProfileStore(state);
  const sql = { id: 'sql', label: 'SQL' }, js = { id: 'javascript', label: 'JavaScript' };
  const docker = { id: 'tool:docker', label: 'Docker' }, react = { id: 'npm:react', label: 'react' };
  const inventory = { languages: [sql, js], technologies: [docker, react] };
  await Promise.all([store.setInventory(inventory), store.set('languages', 'javascript', 'expert'),
    store.set('languages', 'sql', 'novice'), store.set('technologies', react.id, 'expert'),
    store.set('technologies', docker.id, 'novice'), store.set('expertise', 'projectTechnologies', 'novice')]);
  const tailored = explanationProfile(store.get());
  assert.deepEqual(tailored.expertise.languages, [{ ...js, level: 'expert' }, { ...sql, level: 'novice' }]);
  assert.deepEqual(tailored.expertise.technologies, [{ ...docker, level: 'novice' }, { ...react, level: 'expert' }]);
  const restored = createProfileStore(state);
  await restored.setInventory({ languages: [js], technologies: [] });
  assert.deepEqual(explanationProfile(restored.get()).expertise.languages, [{ ...js, level: 'expert' }]);
  assert.equal(explanationProfile(restored.get()).expertise.technologies, undefined);
  await assert.rejects(restored.set('technologies', react.id, 'experienced'), /Invalid/);
  await restored.setInventory(inventory);
  assert.deepEqual(explanationProfile(restored.get()), tailored);
  await restored.set('technologies', react.id, 'inherit');
  await restored.set('expertise', 'projectTechnologies', 'expert');
  const { expertise } = explanationProfile(restored.get());
  assert.deepEqual(expertise.technologies, [{ ...docker, level: 'novice' }]);
  assert.equal(expertise.projectTechnologies, 'expert');
});

test('the scan button searches only on demand, saves choices and reports failure without replacing the inventory', async () => {
  const store = createProfileStore(workspaceState());
  const root = { uri: { path: '/project' } };
  const commands = new Map();
  const view = { webview: {}, onDidDispose() {} };
  let searches = 0, finish;
  const vscode = {
    RelativePattern: class {},
    workspace: { workspaceFolders: [], textDocuments: [], getConfiguration: () => ({ get: () => ({}) }),
      findFiles() { searches++; return new Promise(resolve => { finish = resolve; }); } },
    extensions: { all: [{ packageJSON: { contributes: { languages: [
      { id: 'query', aliases: ['Queries "<test>"'], extensions: ['.q'] }
    ] } } }] },
    commands: { registerCommand(id, callback) { commands.set(id, callback); } },
    window: { registerWebviewViewProvider(_id, provider) { provider.resolveWebviewView(view); } }
  };
  registerProfileView(vscode, { subscriptions: [] }, store);
  const scan = commands.get('implementationExplainer.scanWorkspace');
  assert.match(view.webview.html, /href="command:implementationExplainer.scanWorkspace"/);
  assert.ok(view.webview.options.enableCommandUris.includes('implementationExplainer.scanWorkspace'));
  await scan();
  assert.match(view.webview.html, /Open a workspace folder/);
  assert.equal(searches, 0);
  vscode.workspace.workspaceFolders = [root];
  const pending = scan();
  await scan();
  assert.equal(searches, 1);
  assert.match(view.webview.html, /Scanning workspace/);
  finish(['example.q', 'Dockerfile', 'pnpm-lock.yaml'].map(name => ({ path: '/project/' + name, scheme: 'file' })));
  await pending;
  assert.match(view.webview.html, /1 language and 2 technologies/);
  assert.match(view.webview.html, /Queries &quot;&lt;test&gt;&quot;/);
  assert.doesNotMatch(view.webview.html, /<test>/);
  const select = commands.get('implementationExplainer.setProfileField');
  const actions = [...view.webview.html.matchAll(/href="command:implementationExplainer\.setProfileField\?([^"]+)"/g)]
    .map(match => JSON.parse(decodeURIComponent(match[1]))[0]);
  await select(actions.find(a => a.section === 'languages' && a.key === 'query' && a.value === 'expert'));
  await select(actions.find(a => a.section === 'technologies' && a.key === 'tool:docker' && a.value === 'novice'));
  assert.match(view.webview.html, /Docker<\/span><strong>Novice/);
  assert.equal(store.get().ratings.languages.query, 'expert');
  await select(actions.find(a => a.key === 'query' && a.value === 'inherit'));
  assert.equal(store.get().ratings.languages.query, undefined);
  assert.equal(searches, 1);
  vscode.workspace.findFiles = async () => { throw new Error('Unavailable'); };
  await scan();
  assert.match(view.webview.html, /Could not refresh/);
  assert.match(view.webview.html, /Docker<\/span><strong>Novice/);
});
