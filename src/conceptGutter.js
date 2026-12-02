const { choicesByMarkedLine } = require('./explanations');
const { explanationProfile, readerLevel } = require('./profile');

const colors = ['blue', 'yellow', 'red'];
const gapLabels = ['matches your level', '1 level above your rating', '2 levels above your rating'];

function registerConceptGutter(vscode, context, analysis, getProfile) {
  const controller = vscode.comments.createCommentController('implementationExplainer.concepts', 'Implementation Explainer');
  const icons = colors.map(color => vscode.Uri.joinPath(context.extensionUri, 'media', 'concept-' + color + '.svg'));
  const decorations = icons.map(gutterIconPath =>
    vscode.window.createTextEditorDecorationType({ gutterIconPath, gutterIconSize: 'contain' }));
  const documents = new Map();
  let expertise = explanationProfile(getProfile()).expertise;

  function commentFor(choices, assessments, gap) {
    const body = new vscode.MarkdownString();
    body.isTrusted = { enabledCommands: ['implementationExplainer.explain'] };
    for (const { label, detail, target } of choices) {
      const args = encodeURIComponent(JSON.stringify([target])).replace(/\(/g, '%28').replace(/\)/g, '%29');
      body.appendMarkdown('- [');
      body.appendText(label);
      body.appendMarkdown('](command:implementationExplainer.explain?' + args + ') · ');
      body.appendText(detail);
      const rating = assessments.get(target.id);
      if (rating.gap !== undefined) body.appendText(' · concept level ' + rating.level + ', your level ' + rating.reader);
      body.appendMarkdown('\n');
    }
    return { body, author: { name: 'Implementation Explainer', iconPath: icons[gap] }, mode: vscode.CommentMode.Preview };
  }

  function paint(editor) {
    const visible = vscode.workspace.getConfiguration('comments', editor.document.uri).get('visible', true);
    const ranges = documents.get(editor.document)?.ranges;
    decorations.forEach((decoration, gap) => editor.setDecorations(decoration, visible && ranges ? ranges[gap] : []));
  }

  function update(document, force = false) {
    const report = analysis.getReport(document);
    const previous = documents.get(document);
    if (!force && previous?.report === report) return;
    if (!report) {
      for (const thread of previous?.threads.values() ?? []) thread.dispose();
      documents.delete(document);
    } else {
      documents.set(document, buildMarkers(document, report, previous?.threads));
    }
    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document === document) paint(editor);
    }
  }

  function buildMarkers(document, report, threads = new Map()) {
    const assessments = new Map(report.concepts.map(concept => {
      const reader = readerLevel(concept, document.languageId, expertise);
      const gap = reader && [1, 2, 3].includes(concept.level) ? concept.level - reader : undefined;
      return [concept.id, { level: concept.level, reader, gap }];
    }));
    const ranges = colors.map(() => []);
    const marked = new Set();
    for (const [line, choices] of choicesByMarkedLine(report)) {
      const gap = choices.reduce((max, choice) => Math.max(max, assessments.get(choice.target.id).gap ?? -1), -1);
      if (gap < 0) continue;
      const range = new vscode.Range(line, 0, line, 0);
      ranges[gap].push(range);
      marked.add(line);
      const comment = commentFor(choices, assessments, gap);
      let thread = threads.get(line);
      if (!thread) {
        thread = controller.createCommentThread(document.uri, range, [comment]);
        thread.canReply = false;
        thread.collapsibleState = vscode.CommentThreadCollapsibleState.Collapsed;
        threads.set(line, thread);
      } else if (thread.comments[0].body.value !== comment.body.value) thread.comments = [comment];
      thread.label = 'Concepts on line ' + (line + 1) + ' · ' + gapLabels[gap];
    }
    for (const [line, thread] of threads) {
      if (!marked.has(line)) { thread.dispose(); threads.delete(line); }
    }
    return { report, threads, ranges, markedLines: Array.from(marked, line => line + 1) };
  }

  context.subscriptions.push(analysis.onDidChange(update), controller, ...decorations,
    vscode.window.onDidChangeVisibleTextEditors(editors => editors.forEach(paint)),
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('comments.visible')) vscode.window.visibleTextEditors.forEach(paint);
    }));
  for (const { document } of vscode.window.visibleTextEditors) update(document);
  return {
    markedLines: document => documents.get(document)?.markedLines,
    refreshProfile() {
      expertise = explanationProfile(getProfile()).expertise;
      for (const document of documents.keys()) update(document, true);
    }
  };
}

module.exports = { registerConceptGutter };
