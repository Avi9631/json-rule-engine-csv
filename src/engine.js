import { readFile } from "node:fs/promises";
import { SchemaCompiler } from "./schema-compiler.js";
import { repair, validate } from "./runtime.js";

const DEFAULTS = Object.freeze({
  allowUnknownFields: true,
  warnUnknownFields: true,
  treatEmptyStringAsMissing: true,
  nullMode: "strict",
  coercion: "strict",
});

export class Engine {
  constructor(schema, options = {}) {
    this.schema = schema;
    this.config = Object.freeze({ ...DEFAULTS, ...options });
    this.validators = new Map();
    this.customTypes = new Map(Object.entries(options.customTypeValidators ?? {}));
    this.config = Object.freeze({ ...this.config, customTypes: this.customTypes });
  }

  registerValidator(name, validator) {
    if (typeof name !== "string" || !name.trim()) throw new TypeError("Validator name is required");
    if (typeof validator !== "function") throw new TypeError("Validator must be a function");
    this.validators.set(name, validator);
    return this;
  }

  isValid(json) {
    return validate(this.schema, json, this.config, this.validators);
  }

  nextValidJson(json) {
    const nextValidJson = repair(this.schema, json, this.config);
    return { nextValidJson, logs: this.isValid(nextValidJson).logs };
  }

  generateSkeletonJson() {
    const root = this.schema.rootKind === "array" ? [] : {};
    return repair(this.schema, root, this.config);
  }

  getMissingFields(json) {
    return this.isValid(json).logs.filter((entry) => entry.code === "REQUIRED");
  }

  explainFailures(json) {
    return this.isValid(json).logs;
  }
}

export function createEngine(options = {}) {
  if (options.csvContent == null) {
    throw new TypeError("Synchronous createEngine requires csvContent; use createEngineFromFile for csvFile");
  }
  const compiler = new SchemaCompiler({
    ...options.compiler,
    customTypes: Object.keys(options.customTypeValidators ?? {}),
  });
  return new Engine(compiler.compileCsv(options.csvContent), options);
}

export async function createEngineFromFile(options = {}) {
  if (!options.csvFile) throw new TypeError("csvFile is required");
  const csvContent = await readFile(options.csvFile, "utf8");
  return createEngine({ ...options, csvContent });
}

