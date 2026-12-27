/**
 * Strict CLI helpers shared by the dataset maintenance scripts. Unknown flags,
 * missing values, stray positional arguments, and invalid numbers fail before
 * any filesystem or network side effect.
 */
export function parseCliOptions(argv, spec, { usage = '' } = {}) {
  const definitions = spec.options ?? spec;
  const flags = new Map();
  const values = {};
  const withUsage = message => new Error(usage ? `${message}\n\n${usage}` : message);

  for (const [name, definition] of Object.entries(definitions)) {
    const type = definition.type ?? 'string';
    flags.set(`--${name}`, { name, definition, type });
    if (definition.alias) {
      const alias = definition.alias.startsWith('-') ? definition.alias : `-${definition.alias}`;
      flags.set(alias, { name, definition, type });
    }
    if (type === 'boolean') values[name] = false;
    else if (type === 'repeatable') values[name] = [];
    else values[name] = undefined;
  }

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (typeof arg !== 'string' || !arg.startsWith('-')) {
      throw withUsage(`Unexpected argument: ${arg}`);
    }
    let flag = arg;
    let inlineValue;
    if (arg.startsWith('--')) {
      const equals = arg.indexOf('=');
      if (equals > 0) {
        flag = arg.slice(0, equals);
        inlineValue = arg.slice(equals + 1);
      }
    }
    const entry = flags.get(flag);
    if (!entry) throw withUsage(`Unknown option: ${arg}`);
    if (entry.type === 'boolean') {
      if (inlineValue !== undefined) throw withUsage(`Option ${flag} does not take a value.`);
      values[entry.name] = true;
      continue;
    }
    let value = inlineValue;
    if (value === undefined) {
      value = argv[++index];
      if (value === undefined || value.startsWith('--')) {
        throw withUsage(`Option ${flag} requires a value.`);
      }
    }
    if (value === '' && entry.definition.allowEmpty !== true) {
      throw withUsage(`Option ${flag} requires a non-empty value.`);
    }
    if (entry.type === 'repeatable') values[entry.name].push(value);
    else values[entry.name] = value;
  }
  return values;
}

export function parsePositiveInteger(value, name, { max } = {}) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/u.test(value)) {
    throw new Error(`--${name} must be a positive integer, got: ${value}`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`--${name} must be a positive integer, got: ${value}`);
  }
  if (max !== undefined && parsed > max) {
    throw new Error(`--${name} must be between 1 and ${max}, got: ${value}`);
  }
  return parsed;
}

export function parseIdList(value) {
  return (value ?? '')
    .split(/[,\n\r]+/u)
    .map(item => item.trim())
    .filter(Boolean);
}

export function assertKnownOnlyIds(onlyIds, knownIds, subject) {
  const known = new Set(knownIds);
  const unknown = onlyIds.filter(id => !known.has(id));
  if (unknown.length > 0) {
    throw new Error(`Unknown --only ${subject} ID(s): ${unknown.join(', ')}. Known IDs: ${[...known].join(', ')}.`);
  }
}
