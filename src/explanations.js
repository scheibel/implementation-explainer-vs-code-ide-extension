const { sourceToken } = require('./conceptAnalysis');
const { comparePositions } = require('./conceptReport');
const { explainOccurrence } = require('./terra');
const { snapshotKey, SessionCache } = require('./sessionCache');
const { registerExplanationView, navigationCommand } = require('./explanationView');
const { readProfile, explanationProfile, readerLevel } = require('./profile');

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

function editorRange(vscode, { start, end }) {
  return new vscode.Range(start.line, start.character, end.line, end.character);
}

function relatedChoices(vscode, document, report, selectedId, selectedRange) {
  const start = document.offsetAt(selectedRange.start), end = document.offsetAt(selectedRange.end);
  const choices = new Map();
  for (const { id, name, instances } of report.concepts) {
    if (id === selectedId) continue;
    let nearest;
    let bestGap = Infinity;
    let bestStart = Infinity;
    for (const { range } of instances) {
      const occurrence = editorRange(vscode, range);
      const occurrenceStart = document.offsetAt(occurrence.start);
      const occurrenceEnd = document.offsetAt(occurrence.end);
      const gap = Math.max(start - occurrenceEnd, occurrenceStart - end, 0);
      const distance = Math.abs(start - occurrenceStart);
      if (gap < bestGap || (gap === bestGap && distance < bestStart)) {
        nearest = range;
        bestGap = gap;
        bestStart = distance;
      }
    }
    if (nearest) choices.set(id, { id, name, range: nearest });
  }
  return choices;
}

function registerExplanations(vscode, context, getReport, getProfile = readProfile, demoCache) {
  const { window, workspace, commands } = vscode;
  const panel = registerExplanationView(vscode, context);
  const cache = new SessionCache(128, 'explanation', demoCache);
  let pending;
  let selection;
  let ancestors = [];
  let page = 0;

  function display(next) {
    selection = next;
    panel.show({ ...next, page, ancestors });
    void commands.executeCommand('setContext', 'implementationExplainer.explanationLoading', Boolean(pending));
  }

  function cancel(message, stale = false) {
    pending?.controller.abort();
    pending = undefined;
    display({ ...selection, message, stale });
  }

  async function generate(job, document, source, input) {
    try {
      const signal = AbortSignal.any([job.controller.signal, AbortSignal.timeout(input.profile.request.timeoutSeconds * 1000)]);
      const cached = await cache.restore(job.key);
      signal.throwIfAborted();
      let result = cached;
      if (!result) {
        const token = await sourceToken(vscode, document, context.extensionUri, source);
        signal.throwIfAborted();
        result = await explainOccurrence({ token, signal, source, languageId: document.languageId, ...input });
        signal.throwIfAborted();
      }
      if (pending !== job) return;
      if (document.version !== selection.target.version) {
        cancel('The source changed. Select a current occurrence to explain it.', true);
        return;
      }
      if (cached) cache.remember(job.key, result);
      const write = cached ? undefined : cache.set(job.key, result);
      pending = undefined;
      display({ ...selection, result, message: '' });
      await write;
    } catch (error) {
      if (pending !== job) return;
      pending = undefined;
      display({ ...selection, message: error.message + ' Select Explain to try again.' });
    }
  }

  async function openOccurrence(target, parents, revealSource, saved) {
    const document = workspace.textDocuments.find(doc => doc.uri.toString() === target.uri);
    const report = document && getReport(document);
    const concept = report?.concepts.find(item => item.id === target.id);
    const instance = concept?.instances.find(item => span(item.range) === target.span);
    if (!instance || report.documentVersion !== target.version) {
      void window.showInformationMessage('This occurrence has changed. Select a current concept in the editor.');
      return;
    }
    const source = document.getText();
    const profile = explanationProfile(getProfile());
    const { id, name, category, level, expertiseArea, subject } = concept;
    const selectedConcept = { id, name, category };
    if (level && expertiseArea) Object.assign(selectedConcept, { level, expertiseArea, subject,
      readerLevel: readerLevel(concept, document.languageId, profile.expertise) });
    const range = editorRange(vscode, instance.range);
    const related = relatedChoices(vscode, document, report, concept.id, range);
    const availableConcepts = [...related.values()];
    const relations = (report.relations ?? []).filter(r => r.from === id || r.to === id);
    const key = JSON.stringify([snapshotKey(document, source), selectedConcept, target.span, profile, availableConcepts, relations]);
    const activeEditor = window.activeTextEditor;
    const originColumn = revealSource ? selection.column : activeEditor?.document === document && activeEditor.viewColumn;
    const column = originColumn || window.visibleTextEditors.find(editor => editor.document === document)?.viewColumn;
    const info = { target, key, name: concept.name, location: report.path + ':' + formatRange(instance.range),
      snippet: document.getText(range), related, column };
    ancestors = parents;
    page++;
    if (pending?.key !== key) {
      pending?.controller.abort();
      pending = undefined;
    }
    const result = saved?.key === key ? saved.result : cache.get(key);
    if (!result && !pending) {
      pending = { key, controller: new AbortController() };
      pending.done = generate(pending, document, source, { concept: selectedConcept, range: instance.range,
        availableConcepts, relations, profile });
    }
    display(result ? { ...info, result } : { ...info, message: 'Generating explanation…' });
    const reveal = revealSource && window.showTextDocument(document, { viewColumn: column, selection: range, preserveFocus: true });
    await Promise.all([pending?.done, reveal, panel.focus()]);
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
    return openOccurrence(target, [], false);
  }

  function navigate(action) {
    if (!selection || selection.stale || action?.page !== page) return;
    let index = action.crumb;
    if (typeof action.related === 'string') {
      const choice = selection.related.get(action.related);
      if (!choice || !selection.result?.related.some(item => item.id === choice.id)) return;
      const { uri, version } = selection.target;
      const target = { uri, version, id: choice.id, span: span(choice.range) };
      index = ancestors.findIndex(item => item.target.id === target.id && item.target.span === target.span);
      if (index < 0) {
        const { name, target: parent, result, key } = selection;
        return openOccurrence(target, [...ancestors, { name, target: parent, result, key }], true);
      }
    }
    if (!Number.isInteger(index) || index < 0 || index >= ancestors.length) return;
    const entry = ancestors[index];
    return openOccurrence(entry.target, ancestors.slice(0, index), true, entry);
  }

  context.subscriptions.push(
    commands.registerCommand(explainCommand, explain),
    commands.registerCommand(navigationCommand, navigate),
    commands.registerCommand('implementationExplainer.cancelExplanation', () => {
      if (pending) cancel('Explanation canceled.');
    }),
    workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
      if (contentChanges.length && selection?.target.uri === document.uri.toString() && !selection.stale) {
        cancel('Source changed since this selection.', true);
      }
    }),
    workspace.onDidCloseTextDocument(document => {
      if (selection?.target.uri === document.uri.toString()) cancel('The source file was closed.', true);
    }),
    new vscode.Disposable(() => { pending?.controller.abort(); pending = undefined; })
  );
}

function choicesAt(report, position) {
  return occurrenceChoices(report, range =>
    comparePositions(range.start, position) <= 0 && comparePositions(position, range.end) < 0);
}

function choicesOnLine(report, line) {
  return occurrenceChoices(report, range => intersectsLine(range, line));
}

function intersectsLine({ start, end }, line) {
  return start.line <= line && (end.line > line || (end.line === line && end.character > 0));
}

function choicesByMarkedLine(report) {
  const byLine = new Map();
  const lines = [];
  // Choices arrive in descending source order. Every later start line that
  // a multiline occurrence could cover is already indexed.
  for (const choice of occurrenceChoices(report, () => true)) {
    const start = choice.range.start.line;
    if (!byLine.has(start)) {
      byLine.set(start, []);
      lines.push(start);
    }
    for (let i = lines.length - 1; i >= 0 && intersectsLine(choice.range, lines[i]); i--) {
      byLine.get(lines[i]).push(choice);
    }
  }
  return byLine;
}

module.exports = { registerExplanations, choicesOnLine, choicesByMarkedLine, span };
