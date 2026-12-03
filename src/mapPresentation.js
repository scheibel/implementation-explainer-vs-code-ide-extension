const { expertiseAreaLabels } = require('./profile');
const { comparePositions } = require('./conceptReport');

function sourceOrder(a, b) {
  return comparePositions(a.instances[0].range.start, b.instances[0].range.start) || a.id.localeCompare(b.id);
}

const areaLabels = new Map([...Object.entries(expertiseAreaLabels), ['unassigned', 'Unassigned']]);

function conceptsByArea(concepts) {
  const groups = new Map([...areaLabels.keys()].map(area => [area, []]));
  for (const concept of [...concepts].sort(sourceOrder)) {
    (groups.get(concept.expertiseArea) ?? groups.get('unassigned')).push(concept);
  }
  return [...groups].filter(([, members]) => members.length);
}

// Each path uses the same 24-unit viewBox and inherits the current theme.
const iconPaths = {
  code: 'm8 6-6 6 6 6m8-12 6 6-6 6m-3-15-2 18',
  theory: 'm5 3 4 1 9 16 3 1M4 21l8-13',
  domain: 'm12 2 9 5v10l-9 5-9-5V7zm-9 5 9 5 9-5m-9 5v10',
  technology: 'M8 3v5m8-5v5M5 8h14v3a7 7 0 0 1-14 0zm7 10v4',
  branch: 'M6 3v18m0-7c8 0 12-4 12-10m-4 3 4-4 3 4',
  loop: 'M4 10a8 8 0 0 1 14-4l2 3m0-6v6h-6m6 5a8 8 0 0 1-14 4l-2-3m0 6v-6h6',
  storage: 'M3 6a9 3 0 1 0 18 0 9 3 0 1 0-18 0zm0 0v12c0 4 18 4 18 0V6M3 12c0 4 18 4 18 0',
  event: 'm14 2-9 12h6l-1 8 9-13h-6z',
  flow: 'M2 5h6v6H2zm14 8h6v6h-6zM8 8h4v8h4',
  view: 'M2 5h20v13H2zm6 16h8m-4-3v3',
  guard: 'm12 2 8 3v6c0 5-4 9-8 11-4-2-8-6-8-11V5zm-4 10 3 3 5-6'
};
const areaIcons = new Map([
  ['programmingLanguages', 'code'], ['programmingTheory', 'theory'],
  ['domainKnowledge', 'domain'], ['projectTechnologies', 'technology']
]);
const families = [
  [/branch|guard.clause|pattern.match|control.flow/, 'branch'],
  [/recurs|iterat|travers|\bloop\b/, 'loop'],
  [/cach|memoiz|storag|database|serializ/, 'storage'],
  [/event|async|promise|concurr/, 'event'],
  [/pipeline|data.flow|dispatch|inject|compos/, 'flow'],
  [/render|camera|display|projection|framebuffer/, 'view'],
  [/validat|guard|exception|ownership/, 'guard'],
  [/lambda|closure|higher.order/, 'theory']
];

function displayName(concept) {
  const name = concept.name.trim().replace(/\s+/gu, ' ') || concept.id;
  if (name.length <= 24 && name.split(' ').length <= 3) return name;
  if (concept.id.startsWith('api.')) return concept.id.split('.').slice(2).join('.') || name;
  const canonical = concept.id.replace(/^concept\./, '');
  if (/^[a-z][a-z\d]+(?:-[a-z\d]+)*$/.test(canonical)) {
    return canonical[0].toUpperCase() + canonical.slice(1).replace(/-/g, ' ');
  }
  return name;
}

function briefVerb(label) {
  const words = label.trim().split(/\s+/);
  if (!words[0]) return 'relates to';
  if (/^(is|forms) (a )?part of\b/i.test(label)) return 'belongs to';
  if (/^is (a|an) (kind|type|example|instance) of\b/i.test(label)) return words.slice(0, 4).join(' ');
  // Keep passive direction, negation, and particles that change a verb's meaning.
  const auxiliary = /^(is|are|was|were|be|can|does|do|has|have)$/i;
  let end = auxiliary.test(words[0]) ? 2 : 1;
  if (/^(not|never)$/i.test(words[1])) end = 3;
  if (/^(a|an|the)$/i.test(words[end - 1])) end++;
  if (/^(by|on|to|from|into|with|for|as|of|through|out|up|over|off)$/i.test(words[end])) end++;
  const phrase = words.slice(0, end).join(' ');
  return phrase.length > 28 ? Array.from(phrase).slice(0, 27).join('') + '…' : phrase;
}

function conceptCard(concept, name, area) {
  const icon = families.find(([pattern]) => pattern.test(concept.id.toLowerCase() + ' ' + name.toLowerCase()))?.[1]
    ?? areaIcons.get(area) ?? 'code';
  const words = name.split(' ');
  let label = words.slice(0, 4).join(' ');
  const chars = Array.from(label);
  if (chars.length > 30) label = chars.slice(0, 29).join('') + '…';
  else if (words.length > 4) label += '…';
  return { id: concept.id, area, label, icon };
}

function graphInput(report) {
  const nodes = [], index = new Map();
  for (const [area, concepts] of conceptsByArea(report.concepts)) {
    for (const concept of concepts) {
      index.set(concept.id, nodes.length);
      nodes.push(conceptCard(concept, displayName(concept), area));
    }
  }
  const directed = new Map();
  for (const relation of report.relations) {
    const edge = { from: index.get(relation.from), to: index.get(relation.to), verb: briefVerb(relation.label) };
    if (edge.from !== edge.to) directed.set(JSON.stringify(edge), edge);
  }
  const edges = [...directed.values()].sort((a, b) => a.from - b.from || a.to - b.to || a.verb.localeCompare(b.verb));
  return { nodes, edges };
}

module.exports = { graphInput, iconPaths, conceptsByArea, areaLabels };
