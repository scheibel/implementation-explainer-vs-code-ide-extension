const navigationCommand = 'implementationExplainer.navigateExplanation';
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
  p { white-space: pre-wrap; }
  a { color: var(--vscode-textLink-foreground); }
  a:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
  nav ol { display: flex; flex-wrap: wrap; list-style: none; gap: .3em; padding: 0; }
  nav li + li::before { content: '›'; padding-right: .3em; }
  pre, .table-scroll { overflow: auto; }
  pre { background: var(--vscode-textCodeBlock-background); padding: .65em; max-height: 16em; tab-size: 4; }
  code { font-family: var(--vscode-editor-font-family); font-size: var(--vscode-editor-font-size); }
  table { border-collapse: collapse; width: 100%; }
  td, th { text-align: left; vertical-align: top; border-bottom: 1px solid var(--vscode-panel-border); padding: .4em; }
  caption, figcaption { text-align: left; font-weight: 600; margin-bottom: .4em; }
  figure { margin: 1em 0; }
  svg { display: block; width: 100%; max-width: 22rem; }
  svg rect { fill: var(--vscode-textCodeBlock-background); stroke: var(--vscode-descriptionForeground); }
  svg path { stroke: var(--vscode-descriptionForeground); fill: none; }
  svg text { fill: var(--vscode-foreground); font: 13px var(--vscode-font-family); }
  .related { padding-left: 1.25em; } .related li { margin: .45em 0; }`;

function escapeText(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function link(label, action) {
  const args = encodeURIComponent(JSON.stringify([action]));
  return '<a href="command:' + navigationCommand + '?' + args + '">' + escapeText(label) + '</a>';
}

function renderTable({ caption, columns, rows }) {
  const headers = columns.map(column => '<th scope="col">' + escapeText(column) + '</th>').join('');
  const body = rows.map(row => '<tr>' + row.map(cell => '<td>' + escapeText(cell) + '</td>').join('') + '</tr>').join('');
  return '<div class="table-scroll"><table><caption>' + escapeText(caption) + '</caption><thead><tr>' + headers +
    '</tr></thead><tbody>' + body + '</tbody></table></div>';
}

function renderDiagram({ caption, steps }) {
  let top = 2;
  const shapes = steps.map((step, index) => {
    // Wrap labels inside the image so it also fits a narrow secondary sidebar.
    const lines = step.trim().match(/.{1,30}(?:\s+|$)|.{1,30}/gu) ?? [];
    const height = 16 * lines.length + 18;
    const rect = '<rect x="3" y="' + top + '" width="274" height="' + height + '" rx="4"/>';
    const labels = lines.map((line, i) => '<text x="140" y="' + (top + 21 + i * 16) +
      '" text-anchor="middle">' + escapeText(line.trim()) + '</text>').join('');
    top += height;
    if (index === steps.length - 1) return rect + labels;
    const arrow = '<path d="M140 ' + top + 'v17 m-4 -5 l4 5 4 -5"/>';
    top += 20;
    return rect + labels + arrow;
  }).join('');
  return '<figure><figcaption>' + escapeText(caption) + '</figcaption><svg role="img" aria-labelledby="flow-title" viewBox="0 0 280 ' +
    (top + 2) + '"><title id="flow-title">' + escapeText(steps.join(' → ')) + '</title>' + shapes + '</svg></figure>';
}

function renderSelection({ name, location, message, result, snippet, related, ancestors, page, stale }) {
  let content = '';
  if (ancestors.length) {
    const crumbs = ancestors.map((item, crumb) => '<li>' +
      (stale ? escapeText(item.name) : link(item.name, { page, crumb })) + '</li>').join('');
    content += '<nav aria-label="Explanation history"><ol>' + crumbs + '<li aria-current="page">' +
      escapeText(name) + '</li></ol></nav>';
  }
  content += '<header><h1>' + escapeText(name) + '</h1><p>' + escapeText(location) + '</p></header>';
  if (message) content += '<p role="status">' + escapeText(message) + '</p>';
  if (result) {
    const connections = result.related.filter(item => related.has(item.id));
    const named = new Map(connections.map(({ id }) => [id, related.get(id).name]));
    function conceptLink(id) {
      return stale ? escapeText(named.get(id)) : link(named.get(id), { page, related: id });
    }
    function prose(text) {
      return text.split(/(\[\[[^\]\n]+\]\])/g).map(part => {
        if (!part.startsWith('[[') || !part.endsWith(']]')) return escapeText(part);
        const id = part.slice(2, -2);
        return named.has(id) ? conceptLink(id) : escapeText(related.get(id)?.name ?? id);
      }).join('');
    }
    content += '<p>' + prose(result.explanation) + '</p><h2>In this code</h2>';
    content += '<pre><code>' + escapeText(snippet) + '</code></pre><p>' + prose(result.walkthrough) + '</p>';
    if (result.table) content += renderTable(result.table);
    if (result.diagram) content += renderDiagram(result.diagram);
    if (connections.length) {
      content += '<h2>Related concepts</h2><ul class="related">' + connections.map(({ id, reason }) =>
        '<li>' + conceptLink(id) + ' · ' + prose(reason) + '</li>').join('') + '</ul>';
    }
  }
  return content;
}

function registerExplanationView(vscode, context) {
  let view;
  let selection;

  function render() {
    if (!view) return;
    const content = selection ? renderSelection(selection) :
      '<p>Click a comment icon in the editor gutter and select a concept.</p>';
    view.webview.html = '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">' +
      '<meta name="viewport" content="width=device-width, initial-scale=1"><title>Concept explanation</title>' +
      '<style>' + style + '</style>' +
      '</head><body><main>' + content + '</main></body></html>';
  }

  context.subscriptions.push(vscode.window.registerWebviewViewProvider(viewId, {
    resolveWebviewView(resolved) {
      view = resolved;
      view.webview.options = { enableScripts: false, enableCommandUris: [navigationCommand], localResourceRoots: [] };
      resolved.onDidDispose(() => { if (view === resolved) view = undefined; });
      render();
    }
  }));
  return {
    focus: () => vscode.commands.executeCommand(viewId + '.focus'),
    show(value) { selection = value; render(); }
  };
}

module.exports = { registerExplanationView, escapeText, navigationCommand };
