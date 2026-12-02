const { createHash, randomUUID } = require('node:crypto');
const { modelId } = require('./terra');

// Bump the format when changing a prompt, output schema, or report matching semantics.
const format = 'demo-v1';
const hash = text => createHash('sha256').update(text).digest('hex');

function registerDemoCache(vscode, context) {
  const { fs } = vscode.workspace;
  const folder = context.storageUri && vscode.Uri.joinPath(context.storageUri, format);
  const sessions = new Map();
  let writes = Promise.resolve();
  let warned = false;
  function enabled() {
    return Boolean(folder) && vscode.workspace.getConfiguration('implementationExplainer').get('demoMode', false) === true;
  }
  function warn() {
    if (warned) return;
    warned = true;
    void vscode.window.showWarningMessage('Implementation Explainer could not access the demo cache. Results are still available for this session.');
  }
  function fileId(kind, key) {
    return hash(JSON.stringify([format, modelId, kind, key]));
  }
  async function read(kind, key) {
    if (!enabled()) return;
    const id = fileId(kind, key);
    try {
      await writes;
      if (!enabled()) return;
      const record = Buffer.from(await fs.readFile(vscode.Uri.joinPath(folder, id))).toString('utf8');
      const json = record.slice(65);
      if (enabled() && record.slice(0, 65) === hash(id + json) + '\n') return JSON.parse(json);
    } catch (error) {
      if (error.code !== 'FileNotFound' && error.code !== 'ENOENT') warn();
    }
  }
  function save(kind, key, value) {
    if (!enabled()) return;
    const id = fileId(kind, key);
    writes = writes.then(async () => {
      if (!enabled()) return;
      const json = JSON.stringify(value);
      await fs.createDirectory(folder);
      const temporary = vscode.Uri.joinPath(folder, randomUUID() + '.tmp');
      try {
        await fs.writeFile(temporary, Buffer.from(hash(id + json) + '\n' + json));
        await fs.rename(temporary, vscode.Uri.joinPath(folder, id), { overwrite: true });
      } catch (error) {
        await fs.delete(temporary).then(undefined, () => {});
        throw error;
      }
    }).catch(warn);
    return writes;
  }

  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(event => {
    if (!event.affectsConfiguration('implementationExplainer.demoMode') || !enabled()) return;
    // Let a presenter turn on demo mode after rehearsing in the current window.
    for (const [kind, entries] of sessions) {
      for (const [key, value] of entries) save(kind, key, value);
    }
  }));
  return { read, save, track: (kind, entries) => sessions.set(kind, entries), flush: () => writes };
}

module.exports = { registerDemoCache };
