const { choicesByMarkedLine } = require('./explanations');

function registerConceptGutter(vscode, context, analysis) {
  const controller = vscode.comments.createCommentController('implementationExplainer.concepts', 'Implementation Explainer');
  const author = { name: 'Implementation Explainer', iconPath: vscode.Uri.joinPath(context.extensionUri, 'media', 'concept.svg') };
  const documents = new Map();

  function commentFor(choices) {
    const body = new vscode.MarkdownString();
    body.isTrusted = { enabledCommands: ['implementationExplainer.explain'] };
    for (const { label, detail, target } of choices) {
      const args = encodeURIComponent(JSON.stringify([target])).replace(/\(/g, '%28').replace(/\)/g, '%29');
      body.appendMarkdown('- [');
      body.appendText(label);
      body.appendMarkdown('](command:implementationExplainer.explain?' + args + ') · ');
      body.appendText(detail);
      body.appendMarkdown('\n');
    }
    return { body, author, mode: vscode.CommentMode.Preview };
  }

  function update(document) {
    const report = analysis.getReport(document);
    const previous = documents.get(document);
    if (previous?.report === report) return;
    if (!report) {
      for (const thread of previous.threads.values()) thread.dispose();
      documents.delete(document);
      return;
    }

    const threads = previous?.threads ?? new Map();
    const lines = choicesByMarkedLine(report);
    for (const [line, thread] of threads) {
      if (!lines.has(line)) { thread.dispose(); threads.delete(line); }
    }
    for (const [line, choices] of lines) {
      const comment = commentFor(choices);
      const thread = threads.get(line);
      if (thread) {
        if (thread.comments[0].body.value !== comment.body.value) thread.comments = [comment];
      } else {
        const created = controller.createCommentThread(document.uri, new vscode.Range(line, 0, line, 0), [comment]);
        created.canReply = false;
        created.label = 'Concepts on line ' + (line + 1);
        created.collapsibleState = vscode.CommentThreadCollapsibleState.Collapsed;
        threads.set(line, created);
      }
    }
    documents.set(document, { report, threads });
  }

  context.subscriptions.push(analysis.onDidChange(update), controller);
  for (const { document } of vscode.window.visibleTextEditors) update(document);
  return document => Array.from(documents.get(document)?.threads.keys() ?? [], line => line + 1);
}

module.exports = { registerConceptGutter };
