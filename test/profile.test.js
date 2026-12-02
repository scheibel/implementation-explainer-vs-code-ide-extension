const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readProfile, createProfileStore } = require('../src/profile');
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
  let handle, customInput;
  const vscode = {
    commands: { registerCommand(_id, command) { handle = command; } },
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
