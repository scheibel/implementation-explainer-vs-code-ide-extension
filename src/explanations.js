const { sourceToken } = require('./conceptAnalysis');
const { comparePositions } = require('./conceptReport');
const { explainOccurrence } = require('./terra');
const { snapshotKey, SessionCache } = require('./sessionCache');
const { registerExplanationView } = require('./explanationView');

const explainCommand = 'implementationExplainer.explain';

function span({ start, end }) {
  return [start.line, start.character, end.line, end.character].join(',');
}

function formatRange({ start, end }) {
  return (start.line + 1) + ':' + (start.character + 1) + '–' + (end.line + 1) + ':' + (end.character + 1);
}

function occurrenceChoices(report, matches) {
  if (!report) return [];
  return report.concepts.flatMap(({ id, name, category, instances }) => instances
    .filter(({ range }) => matches(range))
    .map(({ range }) => ({
      label: name, description: category, detail: formatRange(range), range,
      target: { uri: report.documentUri, version: report.documentVersion, id, span: span(range) }
    }))).sort((a, b) => comparePositions(b.range.start, a.range.start) || comparePositions(a.range.end, b.range.end));
}

function registerExplanations(vscode, context, getReport) {
  const { window, workspace, commands } = vscode;
  const panel = registerExplanationView(vscode, context);
  const cache = new SessionCache(128);
  let pending;
  let selection;

  function display(next) {
    selection = next;
    panel.show(next);
    void commands.executeCommand('setContext', 'implementationExplainer.explanationLoading', Boolean(pending));
  }

  function stop(message) {
    if (!pending) return;
    pending.controller.abort();
    pending = undefined;
    display({ ...selection, message });
  }

  async function generate(job, document, source, concept, range) {
    try {
      const signal = AbortSignal.any([job.controller.signal, AbortSignal.timeout(180_000)]);
      const token = await sourceToken(vscode, document, context.extensionUri, source);
      signal.throwIfAborted();
      const result = await explainOccurrence({ token, signal, source, languageId: document.languageId, concept, range });
      if (pending !== job) return;
      if (document.version !== selection.version) {
        stop('The source changed. Select a current occurrence to explain it.');
        return;
      }
      cache.set(job.key, result);
      pending = undefined;
      display({ ...selection, result, message: '' });
    } catch (error) {
      if (pending !== job) return;
      pending = undefined;
      display({ ...selection, message: error.message + ' Select Explain to try again.' });
    }
  }

  async function explain(target) {
    if (!target) {
      const editor = window.activeTextEditor;
      const choices = editor ? choicesAt(getReport(editor.document), editor.selection.active) : [];
      if (!choices.length) {
        void window.showInformationMessage('Place the cursor on a discovered concept to explain it.');
        return;
      }
      const choice = choices.length === 1 ? choices[0] :
        await window.showQuickPick(choices, { title: 'Explain a concept at the cursor' });
      if (!choice) return;
      target = choice.target;
    }
    // Resolve links against verified, current occurrences. A command argument never supplies source text.
    const document = workspace.textDocuments.find(doc => doc.uri.toString() === target.uri);
    const report = document && getReport(document);
    const concept = report?.concepts.find(item => item.id === target.id);
    const instance = concept?.instances.find(item => span(item.range) === target.span);
    if (!instance || report.documentVersion !== target.version) {
      void window.showInformationMessage('This occurrence has changed. Select a current concept in the editor.');
      return;
    }
    const source = document.getText();
    const key = JSON.stringify([snapshotKey(document, source), concept.id, target.span]);
    if (pending?.key === key) {
      await Promise.all([pending.done, panel.focus()]);
      return;
    }
    pending?.controller.abort();
    pending = undefined;
    const info = {
      uri: target.uri, version: target.version, name: concept.name,
      location: report.path + ':' + formatRange(instance.range)
    };
    const cached = cache.get(key);
    if (cached) {
      display({ ...info, result: cached });
      await panel.focus();
      return;
    }
    const job = { key, controller: new AbortController() };
    pending = job;
    display({ ...info, message: 'Generating explanation…' });
    const { id, name, category } = concept;
    job.done = generate(job, document, source, { id, name, category }, instance.range);
    await Promise.all([panel.focus(), job.done]);
  }

  context.subscriptions.push(
    commands.registerCommand(explainCommand, explain),
    commands.registerCommand('implementationExplainer.cancelExplanation', () => stop('Explanation canceled.')),
    vscode.languages.registerHoverProvider([{ scheme: 'file' }, { scheme: 'vscode-remote' }], {
      provideHover(document, position) {
        const choices = choicesAt(getReport(document), position);
        if (!choices.length) return;
        const content = new vscode.MarkdownString();
        content.isTrusted = { enabledCommands: [explainCommand] };
        for (const { label, detail, target } of choices) {
          const args = encodeURIComponent(JSON.stringify([target])).replace(/\(/g, '%28').replace(/\)/g, '%29');
          const sharedName = choices.some(choice => choice.label === label && choice.target !== target);
          content.appendText(sharedName ? label + ' (' + detail + ')' : label);
          content.appendMarkdown(' · [Explain](command:' + explainCommand + '?' + args + ')\n\n');
        }
        return new vscode.Hover(content);
      }
    }),
    workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
      if (!contentChanges.length || selection?.uri !== document.uri.toString() || selection.stale) return;
      pending?.controller.abort();
      pending = undefined;
      display({ ...selection, stale: true, message: 'Source changed since this selection.' });
    }),
    workspace.onDidCloseTextDocument(document => {
      if (selection?.uri === document.uri.toString()) stop('The source file was closed.');
    }),
    new vscode.Disposable(() => { pending?.controller.abort(); pending = undefined; })
  );
}

function choicesAt(report, position) {
  return occurrenceChoices(report, range =>
    comparePositions(range.start, position) <= 0 && comparePositions(position, range.end) < 0);
}

function choicesOnLine(report, line) {
  return occurrenceChoices(report, ({ start, end }) =>
    start.line <= line && (end.line > line || (end.line === line && end.character > 0)));
}

module.exports = { registerExplanations, choicesOnLine, span };
