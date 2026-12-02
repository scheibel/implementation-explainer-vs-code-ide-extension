const viewId = 'implementationExplainer.explanation';

const style = `
  body {
    font: var(--vscode-font-size) / 1.55 var(--vscode-font-family);
    color: var(--vscode-foreground);
    padding: 4px 16px;
    overflow-wrap: anywhere;
  }
  h1 { font-size: 1.4em; line-height: 1.25; }
  h2 { font-size: 1em; margin-top: 1.5em; }
  header p, [role=status] { color: var(--vscode-descriptionForeground); }
  p { white-space: pre-wrap; }`;

function escapeText(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function registerExplanationView(vscode, context) {
  let view;
  let selection;

  function render() {
    if (!view) return;
    let content = '<p>Choose Explain on a concept in the editor.</p>';
    if (selection) {
      const { name, location, message, result } = selection;
      content = '<header><h1>' + escapeText(name) + '</h1><p>' + escapeText(location) + '</p></header>';
      if (message) content += '<p role="status">' + escapeText(message) + '</p>';
      if (result) {
        content += '<p>' + escapeText(result.explanation) + '</p><h2>In this code</h2><p>' +
          escapeText(result.walkthrough) + '</p>';
      }
    }
    view.webview.html = '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">' +
      '<meta name="viewport" content="width=device-width, initial-scale=1"><title>Concept explanation</title>' +
      '<style>' + style + '</style>' +
      '</head><body><main>' + content + '</main></body></html>';
  }

  context.subscriptions.push(vscode.window.registerWebviewViewProvider(viewId, {
    resolveWebviewView(resolved) {
      view = resolved;
      view.webview.options = { enableScripts: false, localResourceRoots: [] };
      resolved.onDidDispose(() => { if (view === resolved) view = undefined; });
      render();
    }
  }));
  return {
    focus: () => vscode.commands.executeCommand(viewId + '.focus'),
    show(value) { selection = value; render(); }
  };
}

module.exports = { registerExplanationView, escapeText };
