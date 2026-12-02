const levels = ['novice', 'experienced', 'expert'];
const subjectDefaults = { languages: 'programmingLanguages', technologies: 'projectTechnologies' };
const expertiseAreaLabels = {
  programmingLanguages: 'Programming languages',
  programmingTheory: 'Programming theory',
  domainKnowledge: 'Domain knowledge',
  projectTechnologies: 'Project-specific technologies'
};
const expertiseAreas = Object.keys(expertiseAreaLabels);
const expertiseFields = Object.entries(expertiseAreaLabels).map(([key, label]) => ({
  key, label: Object.values(subjectDefaults).includes(key) ? label + ' (default)' : label,
  options: levels, initial: 'experienced'
}));

const fields = {
  expertise: expertiseFields,
  request: [
    { key: 'effort', label: 'Reasoning effort', options: ['none', 'low', 'medium', 'high', 'xhigh', 'max'], initial: 'low' },
    { key: 'mode', label: 'Reasoning mode', options: ['standard', 'pro'], initial: 'standard' },
    { key: 'verbosity', label: 'Output verbosity', options: ['low', 'medium', 'high'], initial: 'low' },
    { key: 'serviceTier', label: 'Processing tier', options: ['default', 'fast', 'auto'], initial: 'default' },
    { key: 'maxOutputTokens', label: 'Output token limit', presets: [4096, 8192, 16384, 32768],
      min: 16, max: 128000, initial: 8192 },
    { key: 'timeoutSeconds', label: 'Timeout per request (seconds)', presets: [30, 60, 120, 180],
      min: 1, max: Math.floor(0x7fffffff / 1000), initial: 120 }
  ]
};
const storageKey = 'implementationExplainer.profile.v1';
const packageSources = new Map([['npm', 'npm'], ['pypi', 'PyPI'], ['cargo', 'Cargo'], ['composer', 'Composer']]);

function subjectField(section, { id, label }) {
  const source = section === 'technologies' && packageSources.get(id.split(':')[0]);
  return { key: id, label: source ? label + ' (' + source + ')' : label, options: ['inherit', ...levels] };
}

function findField(section, key, profile) {
  if (typeof section === 'string' && Object.hasOwn(fields, section)) {
    return fields[section].find(field => field.key === key);
  }
  if (typeof section === 'string' && Object.hasOwn(subjectDefaults, section)) {
    const subject = profile?.inventory[section].find(item => item.id === key);
    if (subject) return subjectField(section, subject);
  }
}

function accepts(field, value) {
  return field.options ? field.options.includes(value) :
    Number.isSafeInteger(value) && value >= field.min && value <= field.max;
}

function readInventory(saved) {
  const inventory = {};
  for (const section of Object.keys(subjectDefaults)) {
    const unique = new Map();
    for (const item of Array.isArray(saved?.[section]) ? saved[section] : []) {
      if (typeof item?.id === 'string' && item.id && typeof item.label === 'string' && item.label) {
        unique.set(item.id, { id: item.id, label: item.label });
      }
    }
    inventory[section] = [...unique.values()].sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  }
  return inventory;
}

// Read each known field independently so older or partial profiles keep their valid choices.
function readProfile(saved) {
  const profile = { inventory: readInventory(saved?.inventory), ratings: {} };
  for (const section of Object.keys(subjectDefaults)) {
    profile.ratings[section] = Object.fromEntries(Object.entries(saved?.ratings?.[section] ?? {})
      .filter(([, value]) => levels.includes(value)));
  }
  for (const [section, definitions] of Object.entries(fields)) {
    profile[section] = {};
    for (const field of definitions) {
      const value = saved?.[section]?.[field.key];
      profile[section][field.key] = accepts(field, value) ? value : field.initial;
    }
  }
  return profile;
}

function explanationProfile(profile) {
  const expertise = { ...profile.expertise };
  for (const section of Object.keys(subjectDefaults)) {
    const ratings = profile.ratings[section];
    const active = profile.inventory[section].filter(item => Object.hasOwn(ratings, item.id))
      .map(item => ({ ...item, level: ratings[item.id] }));
    if (active.length) expertise[section] = active;
  }
  return { request: profile.request, expertise };
}

// Discovery names the subject from source evidence. Only this local lookup sees the reader's ratings.
function readerLevel({ expertiseArea, subject }, languageId, expertise) {
  const section = expertiseArea === 'programmingLanguages' ? 'languages' :
    expertiseArea === 'projectTechnologies' ? 'technologies' : undefined;
  const id = subject ?? (section === 'languages' ? languageId : undefined);
  const rating = section && id && expertise[section]?.find(item => item.id === id)?.level;
  return levels.indexOf(rating || expertise[expertiseArea]) + 1;
}

function createProfileStore(workspaceState, expertiseChanged = () => {}) {
  let profile = readProfile(workspaceState.get(storageKey));
  let writes = Promise.resolve();
  // Merge scans and field edits into the last successful save, in submission order.
  function update(change) {
    const write = writes.then(async () => {
      const next = change(profile);
      if (next === profile) return;
      await workspaceState.update(storageKey, next);
      const changed = next.expertise !== profile.expertise || next.ratings !== profile.ratings || next.inventory !== profile.inventory;
      profile = next;
      if (changed) expertiseChanged();
    });
    writes = write.catch(() => {});
    return write;
  }
  return {
    get: () => profile,
    setInventory(inventory) {
      return update(current => ({ ...current, inventory: readInventory(inventory) }));
    },
    set(section, key, value) {
      return update(current => {
        const field = findField(section, key, current);
        if (!field || !accepts(field, value)) throw new Error('Invalid Explainer Profile setting.');
        if (Object.hasOwn(subjectDefaults, section)) {
          const ratings = { ...current.ratings[section], [key]: value };
          if (value === 'inherit') delete ratings[key];
          return { ...current, ratings: { ...current.ratings, [section]: ratings } };
        }
        if (current[section][key] === value) return current;
        return { ...current, [section]: { ...current[section], [key]: value } };
      });
    }
  };
}

module.exports = { fields, expertiseAreas, expertiseAreaLabels, subjectDefaults, subjectField, findField, accepts, readProfile, explanationProfile, readerLevel, createProfileStore };
