const vscode = require('vscode');
const { registerWordDiagnostics } = require('./wordDiagnostics');

function activate(context) {
  const hint = new vscode.TreeItem('Hover over a highlighted word');
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('implementationExplainer.explorer', {
      getChildren: parent => parent ? [] : [hint],
      getTreeItem: element => element
    })
  );
  registerWordDiagnostics(context);
}

module.exports = { activate };
