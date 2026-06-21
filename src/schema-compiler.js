import { parseCsv } from "./csv.js";
import { SchemaCompilationError } from "./errors.js";
import { compileExpression } from "./expression.js";
import { compilePath, deepFreeze } from "./path.js";

export const CSV_COLUMNS = Object.freeze([
  "Key",
  "Type",
  "Required",
  "Regex",
  "ConditionExpression",
  "AllowedValues",
  "DefaultValue",
  "MinItems",
  "MaxItems",
  "Severity",
  "ErrorMessage",
  "Description",
  "Validator",
]);

const REQUIRED_COLUMNS = ["Key", "Type", "Required"];
const BUILTIN_TYPES = new Set([
  "string", "number", "boolean", "date", "datetime", "email", "url", "uuid",
  "object", "array", "enum",
]);
const EMAIL_SOURCE = "^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$";
const UUID_SOURCE = "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$";

export class SchemaCompiler {
  constructor(options = {}) {
    this.options = {
      maxRules: 100_000,
      maxPathDepth: 64,
      customTypes: [],
      ...options,
    };
  }

  compileCsv(csvContent) {
    let parsed;
    try {
      parsed = parseCsv(csvContent, this.options);
    } catch (error) {
      throw new SchemaCompilationError(error.message);
    }
    return this.compile(parsed);
  }

  compile({ headers, rows }) {
    const diagnostics = [];
    if (!headers.length || !rows.length) diagnostics.push("CSV is empty or contains no rules");
    for (const required of REQUIRED_COLUMNS) {
      if (!headers.includes(required)) diagnostics.push(`Missing required CSV column "${required}"`);
    }
    for (const header of headers) {
      if (!CSV_COLUMNS.includes(header)) diagnostics.push(`Unknown CSV column "${header}"`);
    }
    if (rows.length > this.options.maxRules) diagnostics.push(`Rule count exceeds ${this.options.maxRules}`);
    if (diagnostics.length) throw new SchemaCompilationError(diagnostics);

    const customTypes = new Set(this.options.customTypes);
    const keys = new Set();
    const drafts = [];
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      const rowNumber = index + 2;
      const key = row.Key?.trim();
      if (keys.has(key)) {
        diagnostics.push(`Row ${rowNumber}: duplicate key "${key}"`);
        continue;
      }
      keys.add(key);
      try {
        drafts.push(this.#compileRow(row, rowNumber, customTypes));
      } catch (error) {
        diagnostics.push(`Row ${rowNumber}: ${error.message}`);
      }
    }
    this.#validateHierarchy(drafts, diagnostics);
    this.#validateReferences(drafts, diagnostics);
    if (diagnostics.length) throw new SchemaCompilationError(diagnostics);

    const ordered = orderByDependencies(drafts);
    const trie = buildTrie(ordered);
    const rootArray = ordered.some((rule) => rule.tokens[0]?.kind === "array" && rule.tokens[0].name === null);
    const rootObject = ordered.some((rule) => !(rule.tokens[0]?.kind === "array" && rule.tokens[0].name === null));
    if (rootArray && rootObject) throw new SchemaCompilationError("Object-root and array-root paths cannot be mixed");

    return deepFreeze({
      version: 1,
      rootKind: rootArray ? "array" : "object",
      rules: ordered,
      ruleByKey: Object.fromEntries(ordered.map((rule) => [rule.key, rule])),
      trie,
    });
  }

  #compileRow(row, rowNumber, customTypes) {
    const key = row.Key?.trim();
    const tokens = compilePath(key, this.options.maxPathDepth);
    const type = row.Type?.trim().toLowerCase();
    if (!BUILTIN_TYPES.has(type) && !customTypes.has(type)) throw new Error(`invalid type "${row.Type}"`);
    const required = parseBoolean(row.Required, "Required");
    const severity = (row.Severity?.trim() || "ERROR").toUpperCase();
    if (!["ERROR", "WARN", "INFO"].includes(severity)) throw new Error(`invalid severity "${row.Severity}"`);

    let regex = null;
    const regexSource = row.Regex?.trim() || (type === "email" ? EMAIL_SOURCE : type === "uuid" ? UUID_SOURCE : "");
    if (regexSource) {
      assertSafeRegex(regexSource);
      try {
        regex = new RegExp(regexSource);
      } catch (error) {
        throw new Error(`invalid regex: ${error.message}`);
      }
    }

    let condition = null;
    try {
      condition = compileExpression(row.ConditionExpression, this.options);
    } catch (error) {
      throw new Error(`invalid condition: ${error.message}`);
    }

    const allowedValues = row.AllowedValues?.trim()
      ? new Set(row.AllowedValues.split(",").map((value) => value.trim()).filter(Boolean))
      : null;
    if (type === "enum" && !allowedValues?.size) throw new Error("enum requires AllowedValues");

    const minItems = parseBound(row.MinItems, "MinItems");
    const maxItems = parseBound(row.MaxItems, "MaxItems");
    if ((minItems != null || maxItems != null) && type !== "array") {
      throw new Error("MinItems and MaxItems are valid only for array rules");
    }
    if (minItems != null && maxItems != null && minItems > maxItems) {
      throw new Error("MinItems cannot exceed MaxItems");
    }

    const hasDefault = row.DefaultValue != null && row.DefaultValue.trim() !== "";
    const defaultValue = hasDefault ? parseDefault(row.DefaultValue.trim(), type, allowedValues) : undefined;
    return {
      key,
      rowNumber,
      tokens,
      type,
      required,
      regex,
      regexSource: regex?.source ?? null,
      condition,
      allowedValues,
      defaultValue,
      hasDefault,
      minItems,
      maxItems,
      severity,
      message: row.ErrorMessage?.trim() || null,
      description: row.Description?.trim() || null,
      validator: row.Validator?.trim() || null,
      dependencies: condition?.references ?? [],
    };
  }

  #validateHierarchy(rules, diagnostics) {
    const arrays = new Set();
    const nonArrays = new Set();
    for (const rule of rules) {
      let path = "";
      for (const token of rule.tokens) {
        if (token.name === null) {
          path = "[]";
          arrays.add(path);
          continue;
        }
        path = path ? `${path}.${token.name}` : token.name;
        if (token.kind === "array") arrays.add(path);
        else nonArrays.add(path);
      }
      const final = rule.tokens.at(-1);
      if (rule.type === "array" && final?.kind !== "array") {
        diagnostics.push(`Row ${rule.rowNumber}: array type requires [] path suffix`);
      }
      if (rule.type !== "array" && final?.kind === "array") {
        diagnostics.push(`Row ${rule.rowNumber}: [] path must have array type`);
      }
    }
    for (const path of arrays) {
      if (nonArrays.has(path)) diagnostics.push(`Invalid array hierarchy at "${path}"`);
    }
  }

  #validateReferences(rules, diagnostics) {
    const keys = new Set(rules.map((rule) => rule.key));
    const normalized = new Set(rules.map((rule) => rule.key.replaceAll("[]", "")));
    for (const rule of rules) {
      for (const reference of rule.dependencies) {
        if (!keys.has(reference) && !normalized.has(reference)) {
          diagnostics.push(`Row ${rule.rowNumber}: unknown condition reference "${reference}"`);
        }
      }
    }
    try {
      orderByDependencies(rules);
    } catch (error) {
      diagnostics.push(error.message);
    }
  }
}

function parseBoolean(value, name) {
  const normalized = value?.trim().toLowerCase();
  if (normalized === "true") return true;
  if (normalized === "false") return false;
  throw new Error(`${name} must be true or false`);
}

function parseBound(value, name) {
  if (value == null || value.trim() === "") return null;
  if (!/^\d+$/.test(value.trim())) throw new Error(`${name} must be a non-negative integer`);
  return Number(value);
}

function parseDefault(value, type, allowedValues) {
  let parsed = value;
  if (type === "number") {
    parsed = Number(value);
    if (!Number.isFinite(parsed)) throw new Error(`invalid number default "${value}"`);
  } else if (type === "boolean") {
    if (!["true", "false"].includes(value.toLowerCase())) throw new Error(`invalid boolean default "${value}"`);
    parsed = value.toLowerCase() === "true";
  } else if (type === "object" || type === "array") {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error(`invalid JSON default "${value}"`);
    }
    if (type === "array" ? !Array.isArray(parsed) : !isPlainObject(parsed)) {
      throw new Error(`default does not match type ${type}`);
    }
  } else if (type === "date" || type === "datetime") {
    if (Number.isNaN(Date.parse(value))) throw new Error(`invalid ${type} default "${value}"`);
  }
  if (allowedValues && !allowedValues.has(String(parsed))) {
    throw new Error(`default "${value}" is not in AllowedValues`);
  }
  return parsed;
}

function assertSafeRegex(source) {
  if (source.length > 1000) throw new Error("regex exceeds length limit");
  if (/\\[1-9]/.test(source)) throw new Error("regex backreferences are not allowed");
  if (/\((?:[^()\\]|\\.)*[*+](?:[^()\\]|\\.)*\)[*+{]/.test(source) || /\(\.\*\)[*+{]/.test(source)) {
    throw new Error("unsafe regex with nested unbounded quantifiers");
  }
}

function orderByDependencies(rules) {
  const exact = new Map(rules.map((rule) => [rule.key, rule]));
  const normalized = new Map(rules.map((rule) => [rule.key.replaceAll("[]", ""), rule]));
  const state = new Map();
  const result = [];
  function visit(rule, chain = []) {
    if (state.get(rule.key) === 2) return;
    if (state.get(rule.key) === 1) throw new Error(`Circular condition dependency: ${[...chain, rule.key].join(" -> ")}`);
    state.set(rule.key, 1);
    for (const dependency of rule.dependencies) {
      const target = exact.get(dependency) ?? normalized.get(dependency);
      if (target) visit(target, [...chain, rule.key]);
    }
    state.set(rule.key, 2);
    result.push(rule);
  }
  for (const rule of rules) visit(rule);
  return result;
}

function buildTrie(rules) {
  const root = { children: {}, array: false, terminal: false };
  for (const rule of rules) {
    let node = root;
    for (const token of rule.tokens) {
      if (token.name === null) {
        node.array = true;
        continue;
      }
      node.children[token.name] ??= { children: {}, array: false, terminal: false };
      node = node.children[token.name];
      if (token.kind === "array") node.array = true;
    }
    node.terminal = true;
  }
  return root;
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

