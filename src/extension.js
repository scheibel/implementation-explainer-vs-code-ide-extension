const vscode = require('vscode');
const { registerConceptAnalysis } = require('./conceptAnalysis');

function activate(context) {
  const hint = new vscode.TreeItem('Hover over a marked concept to read its explanation');
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('implementationExplainer.explorer', {
      getChildren: parent => parent ? [] : [hint],
      getTreeItem: element => element
    })
  );
  registerConceptAnalysis(vscode, context);
}

module.exports = { activate };
