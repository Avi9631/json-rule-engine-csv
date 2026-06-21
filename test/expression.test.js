import { describe, expect, it } from "vitest";
import { compileExpression, evaluateExpression } from "../src/index.js";

const run = (source, values) =>
  evaluateExpression(compileExpression(source), (path) => values[path]);

describe("safe expressions", () => {
  it.each([
    ["!userId", { userId: undefined }, true],
    ['country == "IN"', { country: "IN" }, true],
    ['status != "OFF"', { status: "ON" }, true],
    ["price > 1000", { price: 1001 }, true],
    ["discountPrice < price", { discountPrice: 5, price: 10 }, true],
    ['country == "IN" && state', { country: "IN", state: "KA" }, true],
    ['status IN ["ACTIVE","PENDING"]', { status: "PENDING" }, true],
    ['status == "ACTIVE" || price >= 10', { status: "OFF", price: 10 }, true],
  ])("evaluates %s", (source, values, expected) => {
    expect(run(source, values)).toBe(expected);
  });

  it.each([
    "process.exit()",
    "a + b",
    "a = b",
    'a IN [other]',
    '"unterminated',
  ])("rejects attack or unsupported syntax: %s", (source) => {
    expect(() => compileExpression(source)).toThrow();
  });

  it("bounds parser work", () => {
    expect(() => compileExpression("!".repeat(40) + "a", { maxExpressionDepth: 8 })).toThrow("depth");
    expect(() => compileExpression(Array(20).fill("a").join(" || "), { maxExpressionTokens: 5 })).toThrow("token");
  });
});

