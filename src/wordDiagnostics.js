const vscode = require('vscode');

function registerWordDiagnostics(context) {
  const collection = vscode.languages.createDiagnosticCollection('implementationExplainer');
  const highlight = vscode.window.createTextEditorDecorationType({
    backgroundColor: new vscode.ThemeColor('editor.wordHighlightBackground')
  });
  const words = new Intl.Segmenter(undefined, { granularity: 'word' });
  let activeEditor;
  let pendingEdit;

  function refresh() {
    if (!activeEditor) return;
    const { document } = activeEditor;
    const findings = [];
    for (let line = 0; line < document.lineCount; line++) {
      for (const { index, segment, isWordLike } of words.segment(document.lineAt(line).text)) {
        if (!isWordLike) continue;
        const range = new vscode.Range(line, index, line, index + segment.length);
        const finding = new vscode.Diagnostic(
          range,
          `Example finding for “${segment}”.`,
          vscode.DiagnosticSeverity.Information
        );
        finding.source = 'Implementation Explainer';
        findings.push(finding);
      }
    }
    collection.set(document.uri, findings);
    // VS Code caps the diagnostics it displays per file. Decorate every word as well.
    activeEditor.setDecorations(highlight, findings.map(finding => finding.range));
  }

  function switchEditor(editor) {
    clearTimeout(pendingEdit);
    if (activeEditor) {
      collection.delete(activeEditor.document.uri);
      if (vscode.window.visibleTextEditors.includes(activeEditor)) {
        activeEditor.setDecorations(highlight, []);
      }
    }
    activeEditor = editor;
    refresh();
  }

  context.subscriptions.push(
    collection,
    highlight,
    vscode.window.onDidChangeActiveTextEditor(switchEditor),
    vscode.workspace.onDidChangeTextDocument(event => {
      if (event.document === activeEditor?.document && event.contentChanges.length) {
        clearTimeout(pendingEdit);
        pendingEdit = setTimeout(refresh, 100);
      }
    }),
    new vscode.Disposable(() => clearTimeout(pendingEdit))
  );
  switchEditor(vscode.window.activeTextEditor);
}

module.exports = { registerWordDiagnostics };
