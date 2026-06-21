import { describe, expect, it } from "vitest";
import { SchemaCompiler, SchemaCompilationError } from "../src/index.js";

const header = "Key,Type,Required,Regex,ConditionExpression,AllowedValues,DefaultValue,MinItems,MaxItems,Severity,ErrorMessage,Description,Validator";
const compile = (rows, options) => new SchemaCompiler(options).compileCsv(`${header}\n${rows}`);

describe("SchemaCompiler", () => {
  it("compiles optimized immutable rule records once", () => {
    const schema = compile('status,string,true,,,\"ACTIVE, INACTIVE\",ACTIVE,,,ERROR,Invalid status,,\nemail,email,true,,,,,,,,,,');
    expect(schema.rules[0].allowedValues).toBeInstanceOf(Set);
    expect(schema.rules[1].regex).toBeInstanceOf(RegExp);
    expect(Object.isFrozen(schema)).toBe(true);
    expect(Object.isFrozen(schema.rules[0].tokens)).toBe(true);
  });

  it.each([
    ["duplicate rules", "a,string,true\n a,string,true", "duplicate key"],
    ["invalid path", "contact.,string,true", "Invalid path"],
    ["invalid type", "a,wat,true", "invalid type"],
    ["invalid regex", 'a,string,true,\"[\"', "invalid regex"],
    ["unsafe regex", 'a,string,true,\"(a+)+\"', "unsafe regex"],
    ["bad default", "a,number,true,,,,nope", "invalid number default"],
    ["bad minimum", "a[],array,true,,,,,-1", "MinItems"],
    ["minimum over maximum", "a[],array,true,,,,,5,2", "cannot exceed"],
    ["array without suffix", "a,array,true", "requires []"],
    ["suffix without array type", "a[],string,true", "must have array type"],
    ["unknown reference", 'a,string,true,,missing == \"x\"', "unknown condition reference"],
  ])("rejects %s", (_name, row, message) => {
    expect(() => compile(row)).toThrow(message);
  });

  it("rejects duplicate and missing headers", () => {
    expect(() => new SchemaCompiler().compileCsv("Key,Type,Type,Required\na,string,string,true")).toThrow("Duplicate header");
    expect(() => new SchemaCompiler().compileCsv("Key,Type\na,string")).toThrow("Missing required");
  });

  it("rejects empty CSV and cycles", () => {
    expect(() => new SchemaCompiler().compileCsv("")).toThrow("empty");
    expect(() =>
      compile('a,string,true,,b == \"x\"\nb,string,true,,a == \"x\"'),
    ).toThrow("Circular");
  });

  it("supports BOM, CRLF, escaped and quoted values", () => {
    const csv = `\uFEFF${header}\r\nstatus,string,true,,,\"ACTIVE,INACTIVE\",ACTIVE,,,ERROR,\"Use \"\"known\"\" status\",,\r\n`;
    const schema = new SchemaCompiler().compileCsv(csv);
    expect(schema.rules[0].message).toBe('Use "known" status');
    expect([...schema.rules[0].allowedValues]).toEqual(["ACTIVE", "INACTIVE"]);
  });

  it("enforces configured scale and depth limits", () => {
    expect(() => compile("a,string,true\nb,string,true", { maxRules: 1 })).toThrow("Rule count");
    expect(() => compile("a.b.c,string,true", { maxPathDepth: 2 })).toThrow("maximum depth");
  });

  it("exposes all diagnostics through a typed error", () => {
    try {
      compile("a,wrong,maybe");
    } catch (error) {
      expect(error).toBeInstanceOf(SchemaCompilationError);
      expect(error.diagnostics.length).toBeGreaterThan(0);
    }
  });
});

