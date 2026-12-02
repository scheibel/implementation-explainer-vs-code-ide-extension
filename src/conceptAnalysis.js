const path = require('node:path');
const { astLanguages, isSourceFile, buildReport } = require('./conceptReport');
const { extractConcepts } = require('./terra');

async function readToken(vscode, folder, extensionUri) {
  const roots = [extensionUri];
  if (folder && folder.uri.toString() !== extensionUri.toString()) roots.unshift(folder.uri);
  for (const root of roots) {
    let bytes;
    try {
      bytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(root, 'OpenAPI-token.secret'));
    } catch (error) {
      if (error.code === 'FileNotFound' || error.code === 'ENOENT') continue;
      throw new Error('Could not read OpenAPI-token.secret.');
    }
    const token = Buffer.from(bytes).toString('utf8').trim();
    if (!token || /\s/.test(token)) throw new Error('OpenAPI-token.secret must contain a single API key.');
    return token;
  }
  throw new Error('Place the API key in OpenAPI-token.secret in the workspace or extension folder.');
}

function registerConceptAnalysis(vscode, context) {
  const { window, workspace } = vscode;
  const diagnostics = vscode.languages.createDiagnosticCollection('implementationExplainer');
  const opened = new Map();
  const grammarLanguages = new Set(vscode.extensions.all.flatMap(extension =>
    (extension.packageJSON.contributes?.grammars ?? [])
      .filter(grammar => grammar.language && grammar.scopeName?.startsWith('source.'))
      .map(grammar => grammar.language)));

  function publish(document, report) {
    if (document.version !== report.documentVersion) return;
    const findings = report.concepts.flatMap(({ id, name, explanation, instances }) =>
      instances.map(({ range: { start, end } }) => {
        const range = new vscode.Range(start.line, start.character, end.line, end.character);
        const message = explanation ? name + ' — ' + explanation : name;
        const finding = new vscode.Diagnostic(range, message, vscode.DiagnosticSeverity.Information);
        finding.source = 'Implementation Explainer';
        finding.code = id;
        return finding;
      }));
    diagnostics.set(document.uri, findings);
  }

  function showFailure(file, error) {
    void window.showErrorMessage('Implementation Explainer could not analyze ' + file + '. ' + error.message);
  }

  async function refresh(document, state) {
    if (!state.rules?.length) return;
    const controller = new AbortController();
    state.refresh = controller;
    try {
      const report = await buildReport({
        ...state.target, version: document.version, lines: document.getText().split(/\r\n|\r|\n/),
        concepts: state.rules, signal: controller.signal
      });
      if (!controller.signal.aborted) publish(document, report);
    } catch (error) {
      if (!controller.signal.aborted) showFailure(state.target.file, error);
    }
  }

  async function analyze(document) {
    const { uri, languageId, version } = document;
    if (!isSourceFile(uri, languageId, grammarLanguages) || opened.has(document)) return;
    const folder = workspace.getWorkspaceFolder(uri);
    const file = folder ? path.posix.relative(folder.uri.path, uri.path) : path.posix.basename(uri.path);
    const astLanguage = astLanguages.get(languageId) ?? null;
    const target = { file, documentUri: uri.toString(), astLanguage };
    const controller = new AbortController();
    const state = { controller, target };
    opened.set(document, state);
    try {
      const source = document.getText();
      const lines = source.split(/\r\n|\r|\n/);
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180_000)]);
      let concepts = [];
      if (source.trim()) {
        const token = await readToken(vscode, folder, context.extensionUri);
        signal.throwIfAborted();
        if (source.includes(token)) throw new Error('Source contains the configured API key. Analysis skipped.');
        concepts = await extractConcepts({ token, languageId, astLanguage, lines, signal });
      }
      const report = await buildReport({ ...target, concepts, version, lines, signal });
      if (controller.signal.aborted) return;
      // Only rules verified against the original snapshot can be reapplied after edits.
      state.rules = report.concepts.flatMap(({ id, name, explanation, matcher }) => {
        if (!matcher) return [];
        return (matcher.rule.any ?? [matcher.rule]).map(rule => ({ id, name, explanation, rule, anchors: [] }));
      });
      if (document.version === version) publish(document, report);
      else await refresh(document, state);
    } catch (error) {
      if (!controller.signal.aborted) showFailure(file, error);
    }
  }

  function forget(document) {
    const state = opened.get(document);
    if (!state) return;
    state.controller.abort();
    state.refresh?.abort();
    clearTimeout(state.timer);
    opened.delete(document);
    diagnostics.delete(document.uri);
  }

  function analyzeVisible(editors) {
    for (const { document } of editors) void analyze(document);
  }

  // Loading a document in the background (e.g. for Go to Definition) need not incur an API call.
  // A tab can close and reopen while VS Code still holds the same TextDocument in memory.
  context.subscriptions.push(
    window.onDidChangeVisibleTextEditors(analyzeVisible),
    workspace.onDidOpenTextDocument(document => {
      if (window.visibleTextEditors.some(editor => editor.document === document)) void analyze(document);
    }),
    workspace.onDidCloseTextDocument(forget),
    workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
      const state = opened.get(document);
      if (!state || !contentChanges.length) return;
      diagnostics.delete(document.uri);
      state.refresh?.abort();
      clearTimeout(state.timer);
      if (state.rules?.length) state.timer = setTimeout(() => refresh(document, state), 100);
    }),
    window.tabGroups.onDidChangeTabs(({ closed }) => {
      if (!closed.length) return;
      const openUris = new Set(window.tabGroups.all.flatMap(group => group.tabs)
        .filter(tab => tab.input instanceof vscode.TabInputText)
        .map(tab => tab.input.uri.toString()));
      for (const tab of closed) {
        if (!(tab.input instanceof vscode.TabInputText)) continue;
        const uri = tab.input.uri.toString();
        if (openUris.has(uri)) continue;
        for (const document of opened.keys()) {
          if (document.uri.toString() === uri) forget(document);
        }
      }
    }),
    new vscode.Disposable(() => {
      for (const document of opened.keys()) forget(document);
      diagnostics.dispose();
    })
  );
  analyzeVisible(window.visibleTextEditors);
}

module.exports = { registerConceptAnalysis };
