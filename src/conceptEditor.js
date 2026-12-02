const path = require('node:path');
const { choicesOnLine, span } = require('./explanations');
const { renderMap, mapLocationCommand } = require('./conceptMap');

const openMapCommand = 'implementationExplainer.openMap';
const pickLineCommand = 'implementationExplainer.pickLineConcept';

function registerConceptEditor(vscode, context, analysis) {
  const { window, workspace, commands } = vscode;
  const status = window.createStatusBarItem('implementationExplainer.discovery', vscode.StatusBarAlignment.Right, 30);
  status.name = 'Implementation Explainer discovery';
  const gutter = window.createTextEditorDecorationType({
    gutterIconPath: vscode.Uri.joinPath(context.extensionUri, 'media', 'concept.svg'), gutterIconSize: 'contain'
  });
  const panels = new Map();
  const painted = new WeakMap();
  const marks = new WeakMap();
  let activeReport;

  function markers(report) {
    if (!marks.has(report)) {
      const starts = new Set(report.concepts.flatMap(concept => concept.instances.map(({ range }) => range.start.line)));
      const lines = [...starts].sort((a, b) => a - b);
      marks.set(report, {
        numbers: lines.map(line => line + 1),
        ranges: lines.map(line => new vscode.Range(line, 0, line, 0))
      });
    }
    return marks.get(report);
  }

  function decorate(editor) {
    const report = analysis.getReport(editor.document);
    if (painted.get(editor) === report) return;
    editor.setDecorations(gutter, report ? markers(report).ranges : []);
    painted.set(editor, report);
  }

  function updateStatus() {
    const document = window.activeTextEditor?.document;
    const state = document && analysis.getState(document);
    const report = state?.report;
    if (activeReport !== report) {
      activeReport = report;
      void commands.executeCommand('setContext', 'implementationExplainer.markedLines', report ? markers(report).numbers : []);
    }
    status.command = undefined;
    if (state?.phase) {
      const label = { discovering: 'Discovering concepts', reviewing: 'Reviewing coverage', updating: 'Updating concepts' }[state.phase];
      status.text = '$(sync~spin) ' + label + ' · ' + path.posix.basename(document.uri.path);
      status.tooltip = label + ' in ' + document.uri.path;
    } else if (report) {
      const count = report.concepts.length;
      status.text = '$(type-hierarchy) ' + count + (count === 1 ? ' concept' : ' concepts');
      status.tooltip = 'Open the concept map for ' + report.path;
      status.command = { command: openMapCommand, title: 'Open File Concept Map',
        arguments: [report.documentUri, report.documentVersion] };
    } else {
      status.hide();
      return;
    }
    status.show();
  }

  function updateMap(document, view) {
    const state = analysis.getState(document);
    if (!state) { view.panel.dispose(); return; }
    const message = state.phase ? 'Updating concept locations…' : 'Discovery could not finish for this file.';
    if (view.report === state.report && (state.report || view.message === message)) return;
    view.report = state.report;
    view.message = message;
    view.panel.webview.html = renderMap(state.report, message);
  }

  function openMap(uri, version) {
    const editor = window.activeTextEditor;
    const document = editor?.document;
    const report = document && analysis.getReport(document);
    if (!report || (uri && (report.documentUri !== uri || report.documentVersion !== version))) return;
    const existing = panels.get(document);
    if (existing) { existing.panel.reveal(); return; }
    const panel = window.createWebviewPanel('implementationExplainer.fileMap', 'Concepts · ' + path.posix.basename(report.path),
      vscode.ViewColumn.Beside, { enableScripts: false, enableCommandUris: [mapLocationCommand], localResourceRoots: [] });
    const view = { panel, sourceColumn: editor.viewColumn };
    panels.set(document, view);
    panel.onDidDispose(() => panels.delete(document));
    updateMap(document, view);
  }

  async function navigate(document, report, range, conceptId, column) {
    const current = () => analysis.getReport(document)?.documentVersion === report.documentVersion;
    if (!current()) return;
    const { start, end } = range;
    const selection = new vscode.Range(start.line, start.character, end.line, end.character);
    const sourceEditor = window.visibleTextEditors.find(editor => editor.document === document);
    const editor = await window.showTextDocument(document, { viewColumn: sourceEditor?.viewColumn ?? column, selection });
    if (!current()) return;
    editor.revealRange(selection, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    if (conceptId) await commands.executeCommand('implementationExplainer.explain',
      { uri: report.documentUri, version: report.documentVersion, id: conceptId, span: span(range) });
  }

  function mapLocation(target) {
    const document = workspace.textDocuments.find(doc => doc.uri.toString() === target?.uri);
    const view = panels.get(document);
    const report = document && analysis.getReport(document);
    if (!view || !report || report.documentVersion !== target.version) return;
    if (target.id) {
      const concept = report.concepts.find(item => item.id === target.id);
      if (concept) return navigate(document, report, concept.instances[0].range, concept.id, view.sourceColumn);
    } else {
      const relation = report.relations.find(r => r.from === target.from && r.to === target.to &&
        r.label === target.label && JSON.stringify(r.evidence.range) === JSON.stringify(target.range));
      if (relation) return navigate(document, report, relation.evidence.range, undefined, view.sourceColumn);
    }
  }

  async function pickLine(location) {
    const uri = location?.uri && vscode.Uri.from(location.uri).toString();
    const editor = location ? window.visibleTextEditors.find(item => item.document.uri.toString() === uri) : window.activeTextEditor;
    if (!editor) return;
    const report = analysis.getReport(editor.document);
    const line = location ? location.lineNumber - 1 : editor.selection.active.line;
    const choices = choicesOnLine(report, line);
    if (!choices.length) return;
    const choice = await window.showQuickPick(choices, { title: 'Explain a concept on line ' + (line + 1),
      matchOnDescription: true, matchOnDetail: true });
    if (choice) await navigate(editor.document, report, choice.range, choice.target.id, editor.viewColumn);
  }

  context.subscriptions.push(status, gutter,
    commands.registerCommand(openMapCommand, openMap),
    commands.registerCommand(mapLocationCommand, mapLocation),
    commands.registerCommand(pickLineCommand, pickLine),
    analysis.onDidChange(document => {
      for (const editor of window.visibleTextEditors) if (editor.document === document) decorate(editor);
      if (document === window.activeTextEditor?.document) updateStatus();
      const view = panels.get(document);
      if (view) updateMap(document, view);
    }),
    window.onDidChangeVisibleTextEditors(editors => editors.forEach(decorate)),
    window.onDidChangeActiveTextEditor(updateStatus),
    new vscode.Disposable(() => { for (const { panel } of panels.values()) panel.dispose(); })
  );
  window.visibleTextEditors.forEach(decorate);
  updateStatus();
}

module.exports = { registerConceptEditor };
