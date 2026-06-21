import { access } from "node:fs/promises";

await Promise.all([
  access(new URL("../src/index.js", import.meta.url)),
  access(new URL("../README.md", import.meta.url)),
  import("../src/index.js"),
]);
console.log("Package entry point and publish artifacts are valid.");

