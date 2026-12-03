const path = require('node:path');
const { choicesOnLine, span } = require('./explanations');
const { renderMap, mapLocationCommand } = require('./conceptMap');
const { graphInput } = require('./mapPresentation');
const { createLayoutCache } = require('./mapLayoutCache');
const { registerConceptGutter } = require('./conceptGutter');

const openMapCommand = 'implementationExplainer.openMap';
const mapViewId = 'implementationExplainer.fileMap';
const pickLineCommand = 'implementationExplainer.pickLineConcept';

function registerConceptEditor(vscode, context, analysis, getProfile, onDidChangeExpertise, demoCache) {
  const { window, commands } = vscode;
  const status = window.createStatusBarItem('implementationExplainer.discovery', vscode.StatusBarAlignment.Right, 30);
  status.name = 'Implementation Explainer discovery';
  const gutter = registerConceptGutter(vscode, context, analysis, getProfile);
  const getLayout = createLayoutCache(demoCache);
  let mapView;
  let layingOut = false;
  let activeLines;

  function updateStatus() {
    const document = window.activeTextEditor?.document;
    const state = document && analysis.getState(document);
    const report = state?.report;
    const lines = gutter.markedLines(document);
    if (activeLines !== lines) {
      activeLines = lines;
      void commands.executeCommand('setContext', 'implementationExplainer.markedLines', lines ?? []);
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

  function updateMap() {
    if (!mapView) return;
    const document = window.activeTextEditor?.document;
    const state = document && analysis.getState(document);
    const report = state?.report;
    let message;
    if (!state) message = 'Open a supported source file to see its concept map.';
    else if (!report) message = state.phase ? 'Updating concept locations…' : 'Discovery could not finish for this file.';
    if (mapView.report === report && mapView.message === message) return;
    mapView.report = report;
    mapView.message = message;
    mapView.webview.html = renderMap(report, message);
    if (!layingOut) void prepareFigure();
  }

  async function prepareFigure() {
    const current = mapView;
    const report = current?.report;
    if (!report?.concepts.length) return;
    layingOut = true;
    let figure;
    try {
      const input = graphInput(report);
      figure = { input, drawing: await getLayout(input) };
    } catch {
      figure = { failed: true };
    } finally {
      layingOut = false;
    }
    if (mapView !== current || current.report !== report) {
      return prepareFigure();
    }
    const document = window.activeTextEditor?.document;
    if (document && analysis.getReport(document) === report) {
      current.webview.html = renderMap(report, undefined, figure);
    }
  }

  function openMap(uri, version) {
    if (uri) {
      const document = window.activeTextEditor?.document;
      const report = document && analysis.getReport(document);
      if (!report || report.documentUri !== uri || report.documentVersion !== version) return;
    }
    return commands.executeCommand(mapViewId + '.focus');
  }

  async function navigate(document, report, range, conceptId, column) {
    const current = () => analysis.getReport(document)?.documentVersion === report.documentVersion;
    if (!current()) return;
    const { start, end } = range;
    const selection = new vscode.Range(start.line, start.character, end.line, end.character);
    const sourceEditor = window.visibleTextEditors.find(editor => editor.document === document);
    const editor = await window.showTextDocument(document, { viewColumn: column ?? sourceEditor?.viewColumn, selection });
    if (!current()) return;
    editor.revealRange(selection, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    if (conceptId) await commands.executeCommand('implementationExplainer.explain',
      { uri: report.documentUri, version: report.documentVersion, id: conceptId, span: span(range) });
  }

  function mapLocation(target) {
    const editor = window.activeTextEditor;
    const document = editor?.document;
    const report = document && analysis.getReport(document);
    if (!report || mapView?.report !== report || target?.uri !== report.documentUri || report.documentVersion !== target.version) return;
    if (target.id) {
      const concept = report.concepts.find(item => item.id === target.id);
      if (concept) return navigate(document, report, concept.instances[0].range, concept.id, editor.viewColumn);
    } else {
      const relation = report.relations.find(r => r.from === target.from && r.to === target.to &&
        r.label === target.label && JSON.stringify(r.evidence.range) === JSON.stringify(target.range));
      if (relation) return navigate(document, report, relation.evidence.range, undefined, editor.viewColumn);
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

  context.subscriptions.push(status,
    window.registerWebviewViewProvider(mapViewId, {
      resolveWebviewView(view) {
        const current = { webview: view.webview };
        mapView = current;
        view.webview.options = { enableScripts: true, enableCommandUris: [mapLocationCommand], localResourceRoots: [] };
        view.onDidDispose(() => { if (mapView === current) mapView = undefined; });
        updateMap();
      }
    }),
    onDidChangeExpertise(() => {
      gutter.refreshProfile();
      updateStatus();
    }),
    commands.registerCommand(openMapCommand, openMap),
    commands.registerCommand(mapLocationCommand, mapLocation),
    commands.registerCommand(pickLineCommand, pickLine),
    analysis.onDidChange(document => {
      if (document === window.activeTextEditor?.document) {
        updateStatus();
        updateMap();
      }
    }),
    window.onDidChangeActiveTextEditor(() => {
      updateStatus();
      updateMap();
    })
  );
  updateStatus();
}

module.exports = { registerConceptEditor };
