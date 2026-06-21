import { evaluateExpression } from "./expression.js";
import { concretePath, expandPath, getPathValue } from "./path.js";

export function validate(schema, input, config, validators) {
  const logs = [];
  if (!isRootValid(input)) {
    logs.push(log("", "ERROR", "INVALID_ROOT", "Root value must be an object or array", input, schema.rootKind));
    return { valid: false, logs };
  }
  if ((schema.rootKind === "array") !== Array.isArray(input)) {
    logs.push(log("", "ERROR", "ROOT_TYPE", `Root value must be ${schema.rootKind}`, input, schema.rootKind));
    return { valid: false, logs };
  }

  for (const rule of schema.rules) {
    const active = evaluateExpression(rule.condition, (path) => resolveReference(input, path, schema));
    if (!active) continue;
    const matches = expandRule(input, rule);
    for (const match of matches) validateMatch(rule, match, input, config, validators, logs);
  }
  if (!config.allowUnknownFields) collectUnknown(input, schema.trie, "", logs, true);
  else if (config.warnUnknownFields) collectUnknown(input, schema.trie, "", logs, false);
  return { valid: !logs.some((entry) => entry.severity === "ERROR"), logs };
}

function validateMatch(rule, match, root, config, validators, logs) {
  const value = match.value;
  const path = concretePath(match.concrete) || rule.key;
  const missing = isMissing(value, config);
  if (rule.required && missing) {
    logs.push(ruleLog(rule, path, "REQUIRED", value, "present value"));
    return;
  }
  if (value === null) {
    if (config.nullMode === "allow" || config.nullMode === "default") return;
    logs.push(ruleLog(rule, path, "NULL_NOT_ALLOWED", value, rule.type));
    return;
  }
  if (value === undefined || (value === "" && config.treatEmptyStringAsMissing)) return;

  if (!matchesType(value, rule.type, config.customTypes)) {
    logs.push(ruleLog(rule, path, "TYPE", value, rule.type));
    return;
  }
  if (rule.regex && typeof value === "string" && !rule.regex.test(value)) {
    logs.push(ruleLog(rule, path, "REGEX", value, rule.regexSource));
  }
  if (rule.allowedValues && !rule.allowedValues.has(String(value))) {
    logs.push(ruleLog(rule, path, "ALLOWED_VALUES", value, [...rule.allowedValues]));
  }
  if (rule.validator) {
    const validator = validators.get(rule.validator);
    if (!validator) {
      logs.push(ruleLog(rule, path, "MISSING_VALIDATOR", value, rule.validator));
    } else {
      try {
        const result = validator(value, { root, key: rule.key, path, rule });
        if (result === false || typeof result === "string" || result?.valid === false) {
          logs.push({
            ...ruleLog(rule, path, "CUSTOM_VALIDATOR", value, rule.validator),
            message: typeof result === "string" ? result : result?.message ?? rule.message ?? "Custom validation failed",
          });
        }
      } catch (error) {
        logs.push({
          ...ruleLog(rule, path, "VALIDATOR_ERROR", value, rule.validator),
          message: `Validator "${rule.validator}" failed: ${error.message}`,
        });
      }
    }
  }
  if (Array.isArray(value)) {
    if (rule.minItems != null && value.length < rule.minItems) {
      logs.push(ruleLog(rule, path, "MIN_ITEMS", value.length, rule.minItems));
    }
    if (rule.maxItems != null && value.length > rule.maxItems) {
      logs.push(ruleLog(rule, path, "MAX_ITEMS", value.length, rule.maxItems));
    }
  }
}

function expandRule(root, rule) {
  const final = rule.tokens.at(-1);
  if (rule.type === "array" && final?.kind === "array") {
    if (final.name === null) return [{ value: root, concrete: [] }];
    const parents = expandPath(root, rule.tokens.slice(0, -1));
    return parents.map((parent) => ({
      value: parent.value?.[final.name],
      concrete: [...parent.concrete, final.name],
    }));
  }
  return expandPath(root, rule.tokens);
}

function resolveReference(root, path, schema) {
  const rule = schema.ruleByKey[path] ?? Object.values(schema.ruleByKey).find((item) => item.key.replaceAll("[]", "") === path);
  return rule ? expandRule(root, rule)[0]?.value : getPathValue(root, path.split(".").map((name) => ({ kind: "property", name })));
}

function isMissing(value, config) {
  return value === undefined || (config.treatEmptyStringAsMissing && value === "");
}

function matchesType(value, type, customTypes) {
  switch (type) {
    case "string":
    case "email":
    case "uuid":
    case "enum": return typeof value === "string";
    case "url":
      if (typeof value !== "string") return false;
      try {
        new URL(value);
        return true;
      } catch {
        return false;
      }
    case "number": return typeof value === "number" && Number.isFinite(value);
    case "boolean": return typeof value === "boolean";
    case "date": return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
    case "datetime": return typeof value === "string" && !Number.isNaN(Date.parse(value));
    case "object": return value !== null && typeof value === "object" && !Array.isArray(value);
    case "array": return Array.isArray(value);
    default: return customTypes.get(type)?.(value) === true;
  }
}

function ruleLog(rule, key, code, currentValue, expectedValue) {
  return log(key, rule.severity, code, rule.message ?? defaultMessage(code, key), currentValue, expectedValue);
}

function log(key, severity, code, message, currentValue, expectedValue) {
  return { key, severity, code, message, currentValue, expectedValue };
}

function defaultMessage(code, key) {
  const labels = {
    REQUIRED: "is required", TYPE: "has an invalid type", REGEX: "has an invalid format",
    ALLOWED_VALUES: "has a disallowed value", NULL_NOT_ALLOWED: "cannot be null",
    MIN_ITEMS: "has too few items", MAX_ITEMS: "has too many items",
  };
  return `${key || "value"} ${labels[code] ?? "is invalid"}`;
}

function isRootValid(value) {
  return value !== null && typeof value === "object";
}

function collectUnknown(value, trie, path, logs, error) {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      collectUnknown(value[index], trie, `${path}[${index}]`, logs, error);
    }
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    const node = trie.children[key];
    const childPath = path ? `${path}.${key}` : key;
    if (!node) {
      logs.push(log(childPath, error ? "ERROR" : "WARN", "UNKNOWN_FIELD", "Unknown field", child, undefined));
    } else {
      collectUnknown(child, node, childPath, logs, error);
    }
  }
}

export function repair(schema, input, config) {
  if (!isRootValid(input)) throw new TypeError("Root value must be an object or array");
  const output = structuredClone(input);
  if (config.coercion === "permissive") coerceKnownValues(schema, output);

  for (const rule of schema.rules) {
    const active = evaluateExpression(rule.condition, (path) => resolveReference(output, path, schema));
    if (!active) continue;
    if (rule.type === "array") ensureArrayRule(output, rule);
  }
  for (const rule of schema.rules) {
    const active = evaluateExpression(rule.condition, (path) => resolveReference(output, path, schema));
    if (active && rule.type !== "array" && rule.required) ensureValueRule(output, rule);
  }
  return output;
}

function ensureArrayRule(root, rule) {
  const minimum = rule.minItems ?? 0;
  const final = rule.tokens.at(-1);
  if (final.name === null) {
    while (root.length < minimum) root.push({});
    return;
  }
  walkParents(root, rule.tokens.slice(0, -1), false, (parent) => {
    let value = parent[final.name];
    if (value === undefined || value === null) {
      if (!rule.required && minimum === 0) return;
      value = [];
      parent[final.name] = value;
    }
    if (Array.isArray(value)) while (value.length < minimum) value.push({});
  });
}

function ensureValueRule(root, rule) {
  const final = rule.tokens.at(-1);
  walkParents(root, rule.tokens.slice(0, -1), true, (parent) => {
    if (!parent || typeof parent !== "object" || Array.isArray(parent)) return;
    const current = parent[final.name];
    if (current === undefined || current === null || current === "") {
      if (current !== null || rule.hasDefault || rule.required) {
        parent[final.name] = rule.hasDefault ? structuredClone(rule.defaultValue) : null;
      }
    }
  });
}

function walkParents(root, tokens, createObjects, callback) {
  let nodes = [root];
  for (const token of tokens) {
    const next = [];
    for (const node of nodes) {
      if (token.kind === "property") {
        if (!node || typeof node !== "object" || Array.isArray(node)) continue;
        if (node[token.name] === undefined && createObjects) node[token.name] = {};
        if (node[token.name] !== null && typeof node[token.name] === "object") next.push(node[token.name]);
      } else {
        const array = token.name === null ? node : node?.[token.name];
        if (Array.isArray(array)) {
          for (const item of array) if (item && typeof item === "object") next.push(item);
        }
      }
    }
    nodes = next;
  }
  for (const node of nodes) callback(node);
}

function coerceKnownValues(schema, root) {
  for (const rule of schema.rules) {
    if (!["number", "boolean"].includes(rule.type)) continue;
    const final = rule.tokens.at(-1);
    walkParents(root, rule.tokens.slice(0, -1), false, (parent) => {
      const value = parent?.[final.name];
      if (rule.type === "number" && typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) {
        parent[final.name] = Number(value);
      } else if (rule.type === "boolean" && typeof value === "string" && ["true", "false"].includes(value.toLowerCase())) {
        parent[final.name] = value.toLowerCase() === "true";
      }
    });
  }
}
