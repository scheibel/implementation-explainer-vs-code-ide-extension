const levels = ['novice', 'experienced', 'expert'];
const expertiseFields = [
  ['programmingLanguages', 'Programming languages'],
  ['programmingTheory', 'Programming theory'],
  ['domainKnowledge', 'Domain knowledge'],
  ['projectTechnologies', 'Project-specific technologies']
].map(([key, label]) => ({ key, label, options: levels, initial: 'experienced' }));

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

function findField(section, key) {
  if (typeof section === 'string' && Object.hasOwn(fields, section)) {
    return fields[section].find(field => field.key === key);
  }
}

function accepts(field, value) {
  return field.options ? field.options.includes(value) :
    Number.isSafeInteger(value) && value >= field.min && value <= field.max;
}

// Read each known field independently so older or partial profiles keep their valid choices.
function readProfile(saved) {
  const profile = {};
  for (const [section, definitions] of Object.entries(fields)) {
    profile[section] = {};
    for (const field of definitions) {
      const value = saved?.[section]?.[field.key];
      profile[section][field.key] = accepts(field, value) ? value : field.initial;
    }
  }
  return profile;
}

function createProfileStore(workspaceState) {
  let profile = readProfile(workspaceState.get(storageKey));
  let writes = Promise.resolve();
  return {
    get: () => profile,
    set(section, key, value) {
      const field = findField(section, key);
      if (!field || !accepts(field, value)) return Promise.reject(new Error('Invalid Explainer Profile setting.'));
      // Merge into the last successful save even if several controls are changed quickly.
      const write = writes.then(async () => {
        if (profile[section][key] === value) return;
        const next = { ...profile, [section]: { ...profile[section], [key]: value } };
        await workspaceState.update(storageKey, next);
        profile = next;
      });
      writes = write.catch(() => {});
      return write;
    }
  };
}

module.exports = { fields, findField, accepts, readProfile, createProfileStore };
