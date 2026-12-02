const { fields, findField, accepts } = require('./profile');
const { escapeText } = require('./explanationView');

const command = 'implementationExplainer.setProfileField';
const optionNames = new Map([
  ['default', 'Standard'], ['auto', 'API project default'], ['fast', 'Fast (premium)'], ['pro', 'Pro (higher cost)'],
  ['xhigh', 'Extra high'], ['max', 'Maximum']
]);

function displayName(value) {
  if (typeof value === 'number') return value.toLocaleString('en-US');
  return optionNames.get(value) ?? value[0].toUpperCase() + value.slice(1);
}

function fieldControl(section, field, selected) {
  const options = field.options ?? [...new Set([...field.presets, selected])].sort((a, b) => a - b);
  function link(label, args, current = false) {
    const query = encodeURIComponent(JSON.stringify([{ section, key: field.key, ...args }]));
    return '<li><a href="command:' + command + '?' + query + '"' + (current ? ' aria-current="true"' : '') + '>' +
      escapeText(label) + '</a></li>';
  }
  const choices = options.map(value => link(displayName(value), { value }, value === selected));
  if (!field.options) choices.push(link('Enter a value…', { custom: true }));
  return '<details name="setting"><summary><span>' + field.label + '</span><strong>' +
    escapeText(displayName(selected)) + '</strong></summary><ul aria-label="' + field.label + '">' +
    choices.join('') + '</ul></details>';
}

function registerProfileView(vscode, context, store) {
  let view;
  function render(notice = '') {
    if (!view) return;
    const profile = store.get();
    const group = section => fields[section].map(field => fieldControl(section, field, profile[section][field.key])).join('');
    view.webview.html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
      <meta name="viewport" content="width=device-width, initial-scale=1"><title>Explainer Profile</title><style>
      body { color:var(--vscode-foreground); font:var(--vscode-font-size)/1.45 var(--vscode-font-family); padding:0 12px; }
      p { color:var(--vscode-descriptionForeground); }
      fieldset { margin:1.1em 0; border:0; padding:0; min-width:0; }
      legend { font-weight:600; padding:0 0 .4em; }
      details { border-bottom:1px solid var(--vscode-panel-border); }
      summary { cursor:pointer; padding:.45em 0; }
      summary strong { color:var(--vscode-textLink-foreground); font-weight:normal; margin-left:.55em; }
      ul { list-style:none; margin:0 0 .5em 1em; padding:0; display:flex; flex-wrap:wrap; gap:.3em .7em; }
      a { color:var(--vscode-textLink-foreground); display:inline-block; padding:.15em 0; }
      a[aria-current] { color:var(--vscode-foreground); font-weight:600; }
      a[aria-current]::before { content:'✓ '; }
      :focus-visible { outline:1px solid var(--vscode-focusBorder); outline-offset:2px; }
      </style></head><body><main><p>Changes save for this workspace and apply to the next analysis or explanation.</p>
      <form aria-label="Explainer Profile"><fieldset><legend>Developer expertise</legend>${group('expertise')}</fieldset>
      <fieldset><legend>Model requests</legend>${group('request')}</fieldset></form>
      <p role="status">${escapeText(notice)}</p></main></body></html>`;
  }
  async function setField(action) {
    const section = action?.section;
    const field = findField(section, action?.key);
    if (!field) return;
    let value = action.value;
    if (action.custom && !field.options) {
      const input = await vscode.window.showInputBox({
        title: field.label, value: String(store.get()[section][field.key]),
        validateInput: text => accepts(field, Number(text)) ? undefined :
          'Enter a whole number from ' + field.min + ' to ' + field.max + '.'
      });
      if (input === undefined) return;
      value = Number(input);
    }
    if (!accepts(field, value)) return;
    try {
      await store.set(section, field.key, value);
      render('Saved ' + field.label.toLowerCase() + '.');
    } catch {
      render('Could not save this setting. Please try again.');
    }
  }
  context.subscriptions.push(
    vscode.commands.registerCommand(command, setField),
    vscode.window.registerWebviewViewProvider('implementationExplainer.profile', {
      resolveWebviewView(resolved) {
        view = resolved;
        resolved.webview.options = { enableScripts: false, enableCommandUris: [command], localResourceRoots: [] };
        resolved.onDidDispose(() => { if (view === resolved) view = undefined; });
        render();
      }
    })
  );
}

module.exports = { registerProfileView };
