const { fields, subjectDefaults, subjectField, findField, accepts } = require('./profile');
const { scanWorkspace } = require('./profileScan');
const { escapeText } = require('./explanationView');

const command = 'implementationExplainer.setProfileField';
const scanCommand = 'implementationExplainer.scanWorkspace';
const settingsCommand = 'workbench.action.openSettings';
const demoSettingsLink = 'command:' + settingsCommand + '?' + encodeURIComponent(JSON.stringify(['@id:implementationExplainer.demoMode']));
const optionNames = new Map([
  ['default', 'Standard'], ['auto', 'API project default'], ['fast', 'Fast (premium)'], ['pro', 'Pro (higher cost)'],
  ['xhigh', 'Extra high'], ['max', 'Maximum']
]);

function displayName(value) {
  if (typeof value === 'number') return value.toLocaleString('en-US');
  return optionNames.get(value) ?? value[0].toUpperCase() + value.slice(1);
}

function fieldControl(section, field, selected, inherited) {
  const options = field.options ?? [...new Set([...field.presets, selected])].sort((a, b) => a - b);
  function link(label, args, current = false) {
    const query = encodeURIComponent(JSON.stringify([{ section, key: field.key, ...args }]));
    return '<li><a href="command:' + command + '?' + query + '"' + (current ? ' aria-current="true"' : '') + '>' +
      escapeText(label) + '</a></li>';
  }
  const name = value => value === 'inherit' ? 'Use default (' + displayName(inherited) + ')' : displayName(value);
  const choices = options.map(value => link(name(value), { value }, value === selected));
  if (!field.options) choices.push(link('Enter a value…', { custom: true }));
  return '<details name="setting"><summary><span>' + escapeText(field.label) + '</span><strong>' +
    escapeText(name(selected)) + '</strong></summary><ul aria-label="' + escapeText(field.label).replace(/"/g, '&quot;') + '">' +
    choices.join('') + '</ul></details>';
}

function registerProfileView(vscode, context, store) {
  let view;
  let scanning = false;
  let scanStatus = '';
  function render(notice = '') {
    if (!view) return;
    const profile = store.get();
    const group = section => fields[section].map(field => fieldControl(section, field, profile[section][field.key])).join('');
    function subjects(section, title) {
      const items = profile.inventory[section];
      if (!items.length) return '';
      const ratings = profile.ratings[section];
      return '<fieldset><legend>' + title + '</legend>' + items.map(item =>
        fieldControl(section, subjectField(section, item), Object.hasOwn(ratings, item.id) ? ratings[item.id] : 'inherit',
          profile.expertise[subjectDefaults[section]])).join('') + '</fieldset>';
    }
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
      .scan { background:var(--vscode-button-background); color:var(--vscode-button-foreground); padding:.4em .8em; text-decoration:none; }
      .scan:hover { background:var(--vscode-button-hoverBackground); }
      a[aria-current] { color:var(--vscode-foreground); font-weight:600; }
      a[aria-current]::before { content:'✓ '; }
      :focus-visible { outline:1px solid var(--vscode-focusBorder); outline-offset:2px; }
      </style></head><body><main><p>Changes save for this workspace and apply to the next analysis or explanation.</p>
      <form aria-label="Explainer Profile"><fieldset><legend>Developer expertise</legend>${group('expertise')}</fieldset>
      <a class="scan" ${scanning ? 'aria-disabled="true"' : 'href="command:' + scanCommand + '"'}>Scan languages and technologies</a>
      <p role="status">${escapeText(scanStatus)}</p>
      ${subjects('languages', 'Languages')}${subjects('technologies', 'Technologies')}
      <fieldset><legend>Model requests</legend>${group('request')}</fieldset></form>
      <a href="${demoSettingsLink}">Demo mode settings</a>
      <p role="status">${escapeText(notice)}</p></main></body></html>`;
  }
  async function scan() {
    if (scanning) return;
    const root = vscode.workspace.workspaceFolders?.[0];
    if (!root) {
      scanStatus = 'Open a workspace folder to scan its languages and technologies.';
      render();
      return;
    }
    scanning = true;
    scanStatus = 'Scanning workspace…';
    render();
    try {
      const { inventory, unreadable } = await scanWorkspace(vscode, root);
      await store.setInventory(inventory);
      const count = (n, singular, plural) => n + ' ' + (n === 1 ? singular : plural);
      scanStatus = 'Found ' + count(inventory.languages.length, 'language', 'languages') + ' and ' +
        count(inventory.technologies.length, 'technology', 'technologies') + '.';
      if (unreadable) scanStatus += ' Could not read ' + count(unreadable, 'manifest', 'manifests') + '.';
    } catch {
      scanStatus = 'Could not refresh workspace languages and technologies. Try scanning again.';
    } finally {
      scanning = false;
      render();
    }
  }
  async function setField(action) {
    const section = action?.section;
    const field = findField(section, action?.key, store.get());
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
    vscode.commands.registerCommand(scanCommand, scan),
    vscode.window.registerWebviewViewProvider('implementationExplainer.profile', {
      resolveWebviewView(resolved) {
        view = resolved;
        resolved.webview.options = { enableScripts: false, enableCommandUris: [command, scanCommand, settingsCommand], localResourceRoots: [] };
        resolved.onDidDispose(() => { if (view === resolved) view = undefined; });
        render();
      }
    })
  );
}

module.exports = { registerProfileView };
