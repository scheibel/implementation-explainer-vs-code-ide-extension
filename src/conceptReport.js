const { execFile } = require('node:child_process');
const path = require('node:path');
const { expertiseAreas } = require('./profile');
const runFile = require('node:util').promisify(execFile);

const astLanguages = new Map([
  ...('c cpp csharp css dart elixir go haskell hcl html java javascript kotlin lua nix php python ruby rust scala solidity swift typescript zig')
    .split(' ').map(language => [language, language]),
  ['javascriptreact', 'javascript'], ['typescriptreact', 'tsx'], ['shellscript', 'bash'],
  ['cuda-cpp', 'cpp'], ['terraform', 'hcl']
]);

// These source languages can still report exact evidence without a bundled grammar.
const otherSourceLanguages = new Set(
  'abap ada apex assembly bat clojure cobol coffeescript crystal d dockerfile elm erlang fsharp fortran gdscript glsl groovy hlsl julia lisp makefile matlab nim objective-c objective-cpp ocaml pascal perl perl6 powershell r racket razor sass scss smalltalk sql svelte tcl vb verilog vhdl vue wgsl'.split(' ')
);
const nonCodeModes = new Set(
  'bibtex csv diff dotenv git-commit git-rebase ignore ini json jsonc jsonl latex log markdown plaintext properties search-result snippet toml tsv xml yaml'.split(' ')
);

function isSafeSourcePath(uri) {
  if (uri.scheme !== 'file' && uri.scheme !== 'vscode-remote') return false;
  if (/(^|\/)\.(aws|ssh|gnupg|kube)(\/|$)/i.test(uri.path)) return false;
  const name = path.posix.basename(uri.path).toLowerCase();
  if (/(^|\.)(env|secret|secrets|pem|key|p12|pfx|credentials)(\.|$)/.test(name)) return false;
  return !/^(id_(rsa|dsa|ecdsa|ed25519)|\.netrc|\.npmrc|\.pypirc|\.envrc|\.git-credentials)$/.test(name);
}

function isSourceFile(uri, languageId, grammarLanguages) {
  if (!isSafeSourcePath(uri)) return false;
  return astLanguages.has(languageId) || otherSourceLanguages.has(languageId) ||
    (!nonCodeModes.has(languageId) && Boolean(grammarLanguages?.has(languageId)));
}

async function findAstRanges(language, rule, source, position, signal) {
  const binary = path.join(path.dirname(require.resolve('@ast-grep/cli/package.json')),
    process.platform === 'win32' ? 'ast-grep.exe' : 'ast-grep');
  const flag = typeof rule.pattern === 'string' ? '--pattern=' + rule.pattern : '--kind=' + rule.kind;
  // Pass the rule as one literal argument. Only the opened buffer is parsed, via stdin.
  const command = runFile(binary, ['run', '--stdin', '--json=compact', '--lang', language, flag],
    { cwd: __dirname, signal, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
  // The parser can reject a rule before consuming stdin (EPIPE).
  command.child.stdin.on('error', () => {});
  command.child.stdin.end(source);
  let output;
  try {
    output = (await command).stdout;
  } catch (error) {
    signal.throwIfAborted();
    if (typeof error.code === 'number' || error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return [];
    throw new Error('Could not run ast-grep (' + error.code + ').');
  }
  return JSON.parse(output).map(({ range }) => ({
    start: position(range.start), end: position(range.end)
  }));
}

function astPositions(lines) {
  // ast-grep columns count Unicode code points. VS Code counts UTF-16 code units.
  const columns = lines.map(text => {
    if (!/[\uD800-\uDBFF]/.test(text)) return null;
    const offsets = [0];
    for (const char of text) offsets.push(offsets[offsets.length - 1] + char.length);
    return offsets;
  });
  return ({ line, column }) => ({ line, character: columns[line]?.[column] ?? column });
}

function locateAnchor({ line, quote, occurrence }, source, lineStarts) {
  if (!quote || !Number.isInteger(occurrence) || occurrence < 0 ||
      !Number.isInteger(line) || line < 0 || line >= lineStarts.length) return;
  const startOfLine = lineStarts[line];
  const nextLine = lineStarts[line + 1] ?? source.length + 1;
  let from = startOfLine;
  let index;
  for (let i = 0; i <= occurrence; i++) {
    index = source.indexOf(quote, from);
    if (index < 0 || index >= nextLine) return;
    from = index + quote.length;
  }
  const lastLine = line + quote.split('\n').length - 1;
  return {
    start: { line, character: index - startOfLine },
    end: { line: lastLine, character: index + quote.length - lineStarts[lastLine] }
  };
}

function comparePositions(a, b) {
  return a.line - b.line || a.character - b.character;
}

// A function-sized match explains its declaration, not every statement in its body.
// Count the starting lines of verified anchors and matches against substantive lines.
function measureCoverage(lines, evidenced, language) {
  const hashComments = /^(bash|shellscript|python|ruby|r|perl|powershell|yaml|elixir|nix|julia|hcl|terraform|makefile)$/i.test(language);
  const dashComments = /^(sql|haskell|lua|ada|elm|vhdl)$/i.test(language);
  let blockEnd = '';
  let substantiveLines = 0;
  const uncoveredLines = [];
  for (const [line, text] of lines.entries()) {
    let remaining = text.trim();
    while (remaining) {
      if (!blockEnd) {
        if (remaining.startsWith('/*')) blockEnd = '*/';
        else if (remaining.startsWith('<!--')) blockEnd = '-->';
        else break;
      }
      const end = remaining.indexOf(blockEnd);
      if (end < 0) {
        remaining = '';
        break;
      }
      remaining = remaining.slice(end + blockEnd.length).trimStart();
      blockEnd = '';
    }
    if (/^[\s{}()[\];,.]*$/.test(remaining) || remaining.startsWith('//') || remaining.startsWith('#!') ||
        (hashComments && remaining.startsWith('#')) || (dashComments && remaining.startsWith('--'))) continue;
    substantiveLines++;
    if (!evidenced.has(line)) uncoveredLines.push(line);
  }
  return { substantiveLines, coveredLines: substantiveLines - uncoveredLines.length, uncoveredLines };
}

async function buildReport({ concepts, file, documentUri, version, lines, languageId, astLanguage, signal, matchesByRule = new Map() }) {
  const source = lines.join('\n');
  const lineStarts = [0];
  for (let i = 1; i < lines.length; i++) lineStarts.push(lineStarts[i - 1] + lines[i - 1].length + 1);
  const position = astPositions(lines);
  const groups = new Map();
  const evidenced = new Set();
  for (const { id, name, category, level, expertiseArea, subject, rule, anchors } of concepts) {
    signal.throwIfAborted();
    const evidence = anchors.map(anchor => locateAnchor(anchor, source, lineStarts)).filter(Boolean);
    let ranges = evidence;
    let matchedRule = null;
    if (astLanguage && rule) {
      const key = JSON.stringify(rule);
      if (!matchesByRule.has(key)) {
        matchesByRule.set(key, await findAstRanges(astLanguage, rule, source, position, signal));
      }
      const matches = matchesByRule.get(key);
      if (matches.length && evidence.every(anchor => matches.some(match =>
        comparePositions(match.start, anchor.start) <= 0 && comparePositions(match.end, anchor.end) >= 0))) {
        matchedRule = rule;
        ranges = matches;
      }
    }
    if (!ranges.length) continue;
    for (const anchor of evidence) evidenced.add(anchor.start.line);
    if (!groups.has(id)) groups.set(id, { id, name, category, rules: new Map(), ranges: new Map() });
    const group = groups.get(id);
    if (!group.level && [1, 2, 3].includes(level) && expertiseAreas.includes(expertiseArea)) {
      Object.assign(group, { level, expertiseArea, subject: typeof subject === 'string' && subject.trim() ? subject.trim() : null });
    }
    group.rules.set(JSON.stringify(matchedRule), matchedRule);
    for (const range of ranges) {
      group.ranges.set(JSON.stringify(range), range);
      evidenced.add(range.start.line);
    }
  }
  const results = Array.from(groups.values(), group => {
    const rules = Array.from(group.rules.values());
    const matcher = rules.includes(null) ? null : {
      kind: 'ast-grep', language: astLanguage, rule: rules.length === 1 ? rules[0] : { any: rules }
    };
    const instances = Array.from(group.ranges.values(), range => ({ path: file, range }));
    instances.sort((a, b) => comparePositions(a.range.start, b.range.start));
    const { id, name, category, level = null, expertiseArea = null, subject = null } = group;
    return { id, name, category, level, expertiseArea, subject, matcher, instances };
  });
  const coverage = measureCoverage(lines, evidenced, languageId ?? astLanguage);
  const relations = new Map();
  for (const { id, relations: proposed = [] } of concepts) {
    if (!groups.has(id)) continue;
    for (const { targetId, label, evidence } of proposed) {
      if (id === targetId || !groups.has(targetId) || !label.trim()) continue;
      const range = locateAnchor(evidence, source, lineStarts);
      if (!range) continue;
      const relation = { from: id, to: targetId, label: label.trim(), evidence: { path: file, range } };
      relations.set(JSON.stringify(relation), relation);
    }
  }
  return { schemaVersion: 2, documentUri, path: file, documentVersion: version,
    concepts: results, relations: [...relations.values()], coverage };
}

module.exports = { astLanguages, isSafeSourcePath, isSourceFile, buildReport, comparePositions };
