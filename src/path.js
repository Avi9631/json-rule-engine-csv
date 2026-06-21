const FORBIDDEN_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const SEGMENT = /^[A-Za-z_$][A-Za-z0-9_$-]*$/;

export function compilePath(key, maxDepth = 64) {
  if (typeof key !== "string" || !key.trim()) throw new Error("Key is required");
  const source = key.trim();
  const rootArray = source === "[]" || source.startsWith("[].");
  if (source.endsWith(".") || source.includes("..")) {
    throw new Error(`Invalid path "${source}"`);
  }
  const parts = source.split(".");
  const tokens = [];
  for (let index = 0; index < parts.length; index += 1) {
    let part = parts[index];
    if (index === 0 && rootArray) {
      if (part !== "[]") throw new Error(`Invalid root array path "${source}"`);
      tokens.push(Object.freeze({ kind: "array", name: null }));
      continue;
    }
    const isArray = part.endsWith("[]");
    if (isArray) part = part.slice(0, -2);
    if (!part || !SEGMENT.test(part) || FORBIDDEN_KEYS.has(part) || part.includes("[") || part.includes("]")) {
      throw new Error(`Invalid path segment "${parts[index]}" in "${source}"`);
    }
    tokens.push(Object.freeze({ kind: isArray ? "array" : "property", name: part }));
  }
  if (tokens.length > maxDepth) throw new Error(`Path "${source}" exceeds maximum depth`);
  return Object.freeze(tokens);
}

export function getPathValue(root, tokens) {
  let current = root;
  for (const token of tokens) {
    if (token.kind === "array") {
      if (token.name === null) {
        if (!Array.isArray(current)) return undefined;
      } else {
        current = current?.[token.name];
        if (!Array.isArray(current)) return undefined;
      }
    } else {
      current = current?.[token.name];
    }
  }
  return current;
}

export function expandPath(root, tokens) {
  let nodes = [{ value: root, concrete: [] }];
  for (const token of tokens) {
    const next = [];
    for (const node of nodes) {
      if (token.kind === "property") {
        next.push({
          value: node.value != null ? node.value[token.name] : undefined,
          concrete: [...node.concrete, token.name],
        });
      } else {
        const array = token.name === null ? node.value : node.value?.[token.name];
        const prefix = token.name === null ? node.concrete : [...node.concrete, token.name];
        if (Array.isArray(array)) {
          for (let index = 0; index < array.length; index += 1) {
            next.push({ value: array[index], concrete: [...prefix, index] });
          }
        } else {
          next.push({ value: undefined, concrete: prefix });
        }
      }
    }
    nodes = next;
  }
  return nodes;
}

export function concretePath(path) {
  return path.reduce(
    (result, segment) =>
      typeof segment === "number" ? `${result}[${segment}]` : result ? `${result}.${segment}` : segment,
    "",
  );
}

export function deepFreeze(value, seen = new WeakSet()) {
  if (!value || typeof value !== "object" || seen.has(value)) return value;
  seen.add(value);
  for (const child of Object.values(value)) deepFreeze(child, seen);
  return Object.freeze(value);
}
