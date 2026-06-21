import { describe, expect, it } from "vitest";
import { createEngine } from "../src/index.js";

const csv = `Key,Type,Required,Regex,ConditionExpression,AllowedValues,DefaultValue,MinItems,MaxItems,Severity,ErrorMessage,Description,Validator
userId,number,true,,,,,,,,User ID required,,
contact.email,email,true,,!userId,,,,,ERROR,Email required,,
status,string,true,,,"ACTIVE,INACTIVE",ACTIVE,,,ERROR,Invalid status,,
addresses[],array,true,,,,,1,3,ERROR,Address required,,
addresses[].city,string,true,,,,,,,ERROR,City required,,
addresses[].state,string,true,,,,,,,ERROR,State required,,
`;

describe("Engine", () => {
  it("validates required, type, regex, allowed values and array limits deterministically", () => {
    const engine = createEngine({ csvContent: csv });
    const result = engine.isValid({ userId: "bad", status: "NO", addresses: [] });
    expect(result.valid).toBe(false);
    expect(result.logs.map((item) => item.code)).toEqual(["TYPE", "ALLOWED_VALUES", "MIN_ITEMS"]);
  });

  it("applies conditional required rules", () => {
    const engine = createEngine({ csvContent: csv });
    expect(engine.getMissingFields({ status: "ACTIVE", addresses: [{}] }).map((item) => item.key)).toContain("contact.email");
    expect(engine.getMissingFields({ userId: 1, status: "ACTIVE", addresses: [{}] }).map((item) => item.key)).not.toContain("contact.email");
  });

  it("repairs immutably and synthesizes arrays only for MinItems", () => {
    const engine = createEngine({ csvContent: csv });
    const source = { addresses: [], extra: { deep: true } };
    const { nextValidJson } = engine.nextValidJson(source);
    expect(source.addresses).toEqual([]);
    expect(nextValidJson).not.toBe(source);
    expect(nextValidJson.extra).not.toBe(source.extra);
    expect(nextValidJson.addresses).toEqual([{ city: null, state: null }]);
    expect(nextValidJson.status).toBe("ACTIVE");
  });

  it("does not synthesize items without MinItems", () => {
    const engine = createEngine({
      csvContent: "Key,Type,Required\nitems[],array,true\nitems[].name,string,true",
    });
    expect(engine.nextValidJson({ items: [] }).nextValidJson).toEqual({ items: [] });
  });

  it("supports deeply nested and root arrays", () => {
    const nested = createEngine({
      csvContent: "Key,Type,Required,Regex,ConditionExpression,AllowedValues,DefaultValue,MinItems\nvariants[],array,true,,,,,1\nvariants[].features[],array,true,,,,,1\nvariants[].features[].name,string,true",
    });
    expect(nested.generateSkeletonJson()).toEqual({ variants: [{ features: [{ name: null }] }] });
    const root = createEngine({
      csvContent: "Key,Type,Required,Regex,ConditionExpression,AllowedValues,DefaultValue,MinItems\n[],array,true,,,,,1\n[].name,string,true",
    });
    expect(root.generateSkeletonJson()).toEqual([{ name: null }]);
    expect(root.isValid([{ name: "x" }]).valid).toBe(true);
  });

  it("handles null, empty string, zero, false, objects and arrays correctly", () => {
    const engine = createEngine({
      csvContent: "Key,Type,Required\na,number,true\nb,boolean,true\nc,string,true\nd,object,true\ne[],array,true",
    });
    const result = engine.isValid({ a: 0, b: false, c: "", d: {}, e: [] });
    expect(result.logs.map((item) => item.key)).toEqual(["c"]);
    expect(engine.isValid({ a: null, b: false, c: "x", d: {}, e: [] }).logs[0].code).toBe("NULL_NOT_ALLOWED");
  });

  it("warns or errors on unknown fields based on policy", () => {
    const warning = createEngine({ csvContent: "Key,Type,Required\na,string,false" }).isValid({ extra: 1 });
    expect(warning.valid).toBe(true);
    expect(warning.logs[0].severity).toBe("WARN");
    const strict = createEngine({
      csvContent: "Key,Type,Required\na,string,false",
      allowUnknownFields: false,
    }).isValid({ extra: 1 });
    expect(strict.valid).toBe(false);
  });

  it("supports permissive coercion without mutating input", () => {
    const engine = createEngine({
      csvContent: "Key,Type,Required\nage,number,true\nactive,boolean,true",
      coercion: "permissive",
    });
    const source = { age: "25", active: "false" };
    const repaired = engine.nextValidJson(source).nextValidJson;
    expect(repaired).toEqual({ age: 25, active: false });
    expect(source).toEqual({ age: "25", active: "false" });
  });

  it("runs registered validators and reports missing or throwing validators", () => {
    const content = [
      "Key,Type,Required,Regex,ConditionExpression,AllowedValues,DefaultValue,MinItems,MaxItems,Severity,ErrorMessage,Description,Validator",
      ["pan", "string", "true", "", "", "", "", "", "", "", "", "", "panValidator"].join(","),
    ].join("\n");
    const engine = createEngine({ csvContent: content });
    expect(engine.isValid({ pan: "x" }).logs[0].code).toBe("MISSING_VALIDATOR");
    engine.registerValidator("panValidator", () => "Bad PAN");
    expect(engine.isValid({ pan: "x" }).logs[0].message).toBe("Bad PAN");
    engine.registerValidator("panValidator", () => { throw new Error("boom"); });
    expect(engine.isValid({ pan: "x" }).logs[0].code).toBe("VALIDATOR_ERROR");
    expect(() => engine.registerValidator("bad", 1)).toThrow(TypeError);
  });

  it("is safe for concurrent validations and large documents", async () => {
    const engine = createEngine({ csvContent: "Key,Type,Required\nid,number,true" });
    const payload = { id: 1, data: "x".repeat(1024 * 1024) };
    const results = await Promise.all(Array.from({ length: 100 }, () => Promise.resolve(engine.isValid(payload))));
    expect(results.every((result) => result.valid)).toBe(true);
  });

  it("rejects primitive roots and catches sparse array items", () => {
    const engine = createEngine({ csvContent: "Key,Type,Required\nitems[],array,true\nitems[].name,string,true" });
    expect(engine.isValid(null).logs[0].code).toBe("INVALID_ROOT");
    const items = [];
    items.length = 1;
    expect(engine.isValid({ items }).logs.some((entry) => entry.code === "REQUIRED")).toBe(true);
  });
});
