export class SchemaCompilationError extends Error {
  constructor(diagnostics) {
    const list = Array.isArray(diagnostics) ? diagnostics : [diagnostics];
    super(`Schema compilation failed:\n${list.map((item) => `- ${item}`).join("\n")}`);
    this.name = "SchemaCompilationError";
    this.diagnostics = Object.freeze([...list]);
  }
}

export class CsvParseError extends Error {
  constructor(message, position) {
    super(position == null ? message : `${message} at character ${position}`);
    this.name = "CsvParseError";
    this.position = position;
  }
}

