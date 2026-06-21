import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createEngine, createEngineFromFile, CsvParseError, SchemaCompiler } from "../src/index.js";
import { parseCsv } from "../src/csv.js";
import { compilePath, concretePath, deepFreeze, expandPath, getPathValue } from "../src/path.js";

describe("public and defensive paths", () => {
  it("loads a schema from a file and exposes failure explanations", async () => {
    const directory = await mkdtemp(join(tmpdir(), "json-rule-engine-csv-"));
    const file = join(directory, "schema.csv");
    await writeFile(file, "Key,Type,Required\nid,number,true", "utf8");
    const engine = await createEngineFromFile({ csvFile: file });
    expect(engine.explainFailures({})[0].code).toBe("REQUIRED");
    expect(() => createEngine()).toThrow("csvContent");
    await expect(createEngineFromFile()).rejects.toThrow("csvFile");
  });

  it("covers path helpers and defensive path rejection", () => {
    const property = compilePath("contact.email");
    const array = compilePath("addresses[].city");
    expect(getPathValue({ contact: { email: "a" } }, property)).toBe("a");
    expect(getPathValue({ addresses: [] }, compilePath("addresses[]"))).toEqual([]);
    expect(getPathValue({}, compilePath("addresses[]"))).toBeUndefined();
    expect(getPathValue({}, compilePath("[].name"))).toBeUndefined();
    expect(expandPath({ addresses: "wrong" }, array)[0].value).toBeUndefined();
    expect(concretePath(["addresses", 2, "city"])).toBe("addresses[2].city");
    expect(() => compilePath("__proto__.x")).toThrow("Invalid path segment");
    expect(() => compilePath("bad[name]")).toThrow("Invalid path segment");
    expect(() => compilePath("")).toThrow("required");
  });

  it("deep freezes cyclic structures safely", () => {
    const value = { child: {} };
    value.self = value;
    expect(deepFreeze(value)).toBe(value);
    expect(Object.isFrozen(value.child)).toBe(true);
  });

  it("rejects malformed and oversized CSV", () => {
    expect(() => parseCsv(1)).toThrow(TypeError);
    expect(() => parseCsv('"open')).toThrow(CsvParseError);
    expect(() => parseCsv('"x"oops')).toThrow("Unexpected character");
    expect(() => parseCsv("a\n1,2")).toThrow("more fields");
    expect(() => parseCsv("a\nlong", { maxFieldLength: 2 })).toThrow("field exceeds");
    expect(() => parseCsv("a\n1", { maxCsvBytes: 1 })).toThrow("size limit");
  });

  it("compiles defaults, constraints, custom types and built-in formats", () => {
    const header = "Key,Type,Required,Regex,ConditionExpression,AllowedValues,DefaultValue,MinItems,MaxItems,Severity";
    const csv = `${header}
flag,boolean,true,,,,true,,,WARN
settings,object,true,,,,\"{\"\"x\"\":1}\",,,
when,date,true,,,,2026-01-01,,,
site,url,true,,,,,,,
token,uuid,true,,,,,,,
amount,money,true,,,,,,,`;
    const engine = createEngine({
      csvContent: csv,
      customTypeValidators: { money: (value) => typeof value === "number" && value >= 0 },
    });
    expect(engine.generateSkeletonJson()).toMatchObject({
      flag: true,
      settings: { x: 1 },
      when: "2026-01-01",
    });
    const result = engine.isValid({
      flag: true,
      settings: {},
      when: "bad",
      site: "not a url",
      token: "bad",
      amount: -1,
    });
    expect(result.logs.map((entry) => entry.code)).toEqual(["TYPE", "TYPE", "REGEX", "TYPE"]);
  });

  it.each([
    ["invalid severity", "a,string,true,,,,,,,LOUD"],
    ["enum without values", "a,enum,true"],
    ["bounds on scalar", "a,string,true,,,,,1"],
    ["bad boolean default", "a,boolean,true,,,,yes"],
    ["bad object JSON", 'a,object,true,,,,\"no\"'],
    ["wrong object default", 'a,object,true,,,,\"[]\"'],
    ["bad date default", "a,date,true,,,,never"],
    ["default outside allowed", 'a,string,true,,,\"x,y\",z'],
    ["long regex", `a,string,true,${"x".repeat(1001)}`],
    ["backreference regex", 'a,string,true,\"(a)\\\\1\"'],
  ])("rejects compiler branch: %s", (_name, row) => {
    const header = "Key,Type,Required,Regex,ConditionExpression,AllowedValues,DefaultValue,MinItems,MaxItems,Severity";
    expect(() => new SchemaCompiler().compileCsv(`${header}\n${row}`)).toThrow();
  });

  it("rejects mixed root kinds and invalid hierarchy", () => {
    expect(() => new SchemaCompiler().compileCsv("Key,Type,Required\n[],array,true\na,string,true")).toThrow("mixed");
    expect(() =>
      new SchemaCompiler().compileCsv("Key,Type,Required\nitems[],array,true\nitems,string,true"),
    ).toThrow("hierarchy");
  });

  it("checks root type, max items, regex and permissive null mode", () => {
    const engine = createEngine({
      csvContent:
        "Key,Type,Required,Regex,ConditionExpression,AllowedValues,DefaultValue,MinItems,MaxItems\nitems[],array,true,,,,,,1\nname,string,true,^A",
      nullMode: "allow",
    });
    expect(engine.isValid([]).logs[0].code).toBe("ROOT_TYPE");
    expect(engine.isValid({ items: [1, 2], name: "B" }).logs.map((entry) => entry.code)).toEqual([
      "MAX_ITEMS",
      "REGEX",
    ]);
    expect(engine.isValid({ items: [], name: null }).valid).toBe(true);
  });
});

