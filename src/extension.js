const vscode = require('vscode');
const { registerConceptAnalysis } = require('./conceptAnalysis');
const { registerExplanations } = require('./explanations');
const { registerConceptEditor } = require('./conceptEditor');
const { createProfileStore } = require('./profile');
const { registerProfileView } = require('./profileView');

function activate(context) {
  const hint = new vscode.TreeItem('Click a comment icon in the gutter to choose a concept');
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('implementationExplainer.explorer', {
      getChildren: parent => parent ? [] : [hint],
      getTreeItem: element => element
    })
  );
  const profile = createProfileStore(context.workspaceState);
  registerProfileView(vscode, context, profile);
  const analysis = registerConceptAnalysis(vscode, context, profile.get);
  registerExplanations(vscode, context, analysis.getReport, profile.get);
  registerConceptEditor(vscode, context, analysis);
}

module.exports = { activate };
