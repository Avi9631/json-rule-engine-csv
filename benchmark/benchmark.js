import { performance } from "node:perf_hooks";
import { SchemaCompiler, Engine } from "../src/index.js";

const count = Number(process.env.RULES ?? 10_000);
const iterations = Number(process.env.ITERATIONS ?? 1_000);
const rows = Array.from({ length: count }, (_, index) => `field${index},string,false`).join("\n");
const csv = `Key,Type,Required\n${rows}`;

const compileStart = performance.now();
const schema = new SchemaCompiler().compileCsv(csv);
const compileMs = performance.now() - compileStart;
const engine = new Engine(schema, { warnUnknownFields: false });
const payload = Object.fromEntries(Array.from({ length: Math.min(count, 1000) }, (_, index) => [`field${index}`, "value"]));

const validateStart = performance.now();
for (let index = 0; index < iterations; index += 1) engine.isValid(payload);
const validateMs = performance.now() - validateStart;

console.log(JSON.stringify({
  rules: count,
  iterations,
  compileMs: Number(compileMs.toFixed(2)),
  validationsPerSecond: Number(((iterations / validateMs) * 1000).toFixed(2)),
  heapMb: Number((process.memoryUsage().heapUsed / 1024 / 1024).toFixed(2)),
}, null, 2));

