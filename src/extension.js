const vscode = require('vscode');
const { registerConceptAnalysis } = require('./conceptAnalysis');
const { registerExplanations } = require('./explanations');
const { registerConceptEditor } = require('./conceptEditor');

function activate(context) {
  const hint = new vscode.TreeItem('Right-click a marked line number to choose a concept');
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('implementationExplainer.explorer', {
      getChildren: parent => parent ? [] : [hint],
      getTreeItem: element => element
    })
  );
  const analysis = registerConceptAnalysis(vscode, context);
  registerExplanations(vscode, context, analysis.getReport);
  registerConceptEditor(vscode, context, analysis);
}

module.exports = { activate };
