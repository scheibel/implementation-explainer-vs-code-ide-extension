const vscode = require('vscode');
const { registerConceptAnalysis } = require('./conceptAnalysis');
const { registerExplanations } = require('./explanations');
const { registerConceptEditor } = require('./conceptEditor');
const { createProfileStore } = require('./profile');
const { registerProfileView } = require('./profileView');
const { registerDemoCache } = require('./demoCache');

let demoCache;

function activate(context) {
  const hint = new vscode.TreeItem('Click a comment icon in the gutter to choose a concept');
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('implementationExplainer.explorer', {
      getChildren: parent => parent ? [] : [hint],
      getTreeItem: element => element
    })
  );
  const expertiseChanges = new vscode.EventEmitter();
  context.subscriptions.push(expertiseChanges);
  const profile = createProfileStore(context.workspaceState, () => expertiseChanges.fire());
  registerProfileView(vscode, context, profile);
  demoCache = registerDemoCache(vscode, context);
  const analysis = registerConceptAnalysis(vscode, context, profile.get, demoCache);
  registerExplanations(vscode, context, analysis.getReport, profile.get, demoCache);
  registerConceptEditor(vscode, context, analysis, profile.get, expertiseChanges.event, demoCache);
}

function deactivate() { return demoCache?.flush(); }

module.exports = { activate, deactivate };
