const path = require('node:path');
const { astLanguages, isSourceFile, buildReport } = require('./conceptReport');
const { extractConcepts } = require('./terra');
const { snapshotKey, SessionCache } = require('./sessionCache');
const { readProfile } = require('./profile');

async function sourceToken(vscode, document, extensionUri, source) {
  const folder = vscode.workspace.getWorkspaceFolder(document.uri);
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
    if (source.includes(token)) throw new Error('Source contains the configured API key. Analysis skipped.');
    return token;
  }
  throw new Error('Place the API key in OpenAPI-token.secret in the workspace or extension folder.');
}

function registerConceptAnalysis(vscode, context, getProfile = readProfile, demoCache) {
  const { window, workspace } = vscode;
  const changes = new vscode.EventEmitter();
  const opened = new Map();
  const discoveryCache = new SessionCache(32, 'discovery', demoCache);
  const grammarLanguages = new Set(vscode.extensions.all.flatMap(extension =>
    (extension.packageJSON.contributes?.grammars ?? [])
      .filter(grammar => grammar.language && grammar.scopeName?.startsWith('source.'))
      .map(grammar => grammar.language)));

  function publish(document, report) {
    if (document.version !== report.documentVersion) return;
    opened.get(document).report = report;
    changes.fire(document);
  }

  function showFailure(file, error) {
    void window.showErrorMessage('Implementation Explainer could not analyze ' + file + '. ' + error.message);
  }

  async function refresh(document, state) {
    state.timer = undefined;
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
    } finally {
      if (state.refresh === controller) {
        state.refresh = undefined;
        if (!controller.signal.aborted) changes.fire(document);
      }
    }
  }

  function applyReport(document, state, report) {
    if (state.controller.signal.aborted) return;
    clearTimeout(state.timer);
    state.timer = undefined;
    state.refresh?.abort();
    state.rules = report.concepts.flatMap(({ id, name, category, level, expertiseArea, subject, matcher }) => {
      if (!matcher) return [];
      return (matcher.rule.any ?? [matcher.rule]).map(rule => ({ id, name, category, level, expertiseArea, subject, rule, anchors: [] }));
    });
    if (document.version === report.documentVersion) publish(document, report);
    else void refresh(document, state);
  }

  async function analyze(document) {
    const { uri, languageId, version } = document;
    if (!isSourceFile(uri, languageId, grammarLanguages) || opened.has(document)) return;
    const folder = workspace.getWorkspaceFolder(uri);
    const file = folder ? path.posix.relative(folder.uri.path, uri.path) : path.posix.basename(uri.path);
    const astLanguage = astLanguages.get(languageId) ?? null;
    const target = { file, documentUri: uri.toString(), languageId, astLanguage };
    const controller = new AbortController();
    const state = { controller, target, phase: 'discovering' };
    opened.set(document, state);
    changes.fire(document);
    try {
      const source = document.getText();
      const { request: settings } = getProfile();
      const key = JSON.stringify([snapshotKey(document, source), settings]);
      const cached = discoveryCache.get(key) ?? await discoveryCache.restore(key);
      controller.signal.throwIfAborted();
      if (cached) {
        discoveryCache.remember(key, cached);
        applyReport(document, state, { ...cached, documentVersion: version });
        return;
      }
      const lines = source.split(/\r\n|\r|\n/);
      if (!source.trim()) {
        applyReport(document, state, await buildReport({ ...target, concepts: [], lines, version, signal: controller.signal }));
        return;
      }
      let token;
      async function requestPass(signal, review) {
        token ??= await sourceToken(vscode, document, context.extensionUri, source);
        signal.throwIfAborted();
        return extractConcepts({ token, languageId, astLanguage, lines, settings, signal, review });
      }
      const passSignal = () => AbortSignal.any([controller.signal, AbortSignal.timeout(settings.timeoutSeconds * 1000)]);
      const firstPass = await demoCache?.read('first-pass', key);
      controller.signal.throwIfAborted();
      const signal = passSignal();
      const concepts = firstPass ?? await requestPass(signal);
      signal.throwIfAborted();
      // Both passes examine the same immutable buffer, so shared rules only need one AST search.
      const snapshot = { ...target, version, lines, matchesByRule: new Map() };
      const report = await buildReport({ ...snapshot, concepts, signal });
      applyReport(document, state, report);
      if (controller.signal.aborted || document.version !== version) return;

      const { coveredLines, substantiveLines, uncoveredLines } = report.coverage;
      const syntaxOnly = substantiveLines > 1 && report.concepts.every(concept => concept.category === 'language');
      if (coveredLines >= substantiveLines * 0.9 && !syntaxOnly) {
        await discoveryCache.set(key, report);
        return;
      }
      state.phase = 'reviewing';
      changes.fire(document);
      // A failed or interrupted review can retry using the already verified first response.
      if (!firstPass) await demoCache?.save('first-pass', key, concepts);
      controller.signal.throwIfAborted();
      if (document.version !== version) return;
      const review = { uncoveredLines, existingConcepts: report.concepts.map(({ id, category }) => ({ id, category })) };
      const reviewSignal = passSignal();
      const additions = await requestPass(reviewSignal, review);
      reviewSignal.throwIfAborted();
      if (additions.length) {
        const expanded = await buildReport({ ...snapshot, concepts: concepts.concat(additions), signal: reviewSignal });
        if (controller.signal.aborted) return;
        applyReport(document, state, expanded);
        await discoveryCache.set(key, expanded);
      } else if (!controller.signal.aborted) await discoveryCache.set(key, report);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (state.phase === 'reviewing') void window.showWarningMessage('Implementation Explainer could not finish the coverage review for ' + file + '. ' + error.message);
      else showFailure(file, error);
    } finally {
      if (!controller.signal.aborted) {
        state.phase = undefined;
        changes.fire(document);
      }
    }
  }

  function forget(document) {
    const state = opened.get(document);
    if (!state) return;
    state.controller.abort();
    state.refresh?.abort();
    clearTimeout(state.timer);
    opened.delete(document);
    changes.fire(document);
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
      state.report = undefined;
      state.refresh?.abort();
      clearTimeout(state.timer);
      if (state.rules) state.timer = setTimeout(() => refresh(document, state), 100);
      changes.fire(document);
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
      changes.dispose();
    })
  );
  analyzeVisible(window.visibleTextEditors);
  function getReport(document) {
    const report = opened.get(document)?.report;
    return report?.documentVersion === document.version ? report : undefined;
  }
  function getState(document) {
    const state = opened.get(document);
    if (!state) return;
    const report = getReport(document);
    const phase = state.timer || state.refresh ? 'updating' : state.phase;
    return { phase, report };
  }
  return { getReport, getState, onDidChange: changes.event };
}

module.exports = { registerConceptAnalysis, sourceToken };
