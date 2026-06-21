# Architecture

## Design decision

`SchemaCompiler` is the trust and performance boundary of `json-rule-engine-csv`.
CSV is parsed and validated once. Every engine operation then reuses an immutable,
optimized schema. Runtime validation and repair never parse CSV, paths, regular
expressions, defaults, allowed values, or conditional expressions.

## Pipeline

```text
CSV/file
  -> strict CSV parser
  -> normalized rows
  -> SchemaCompiler
       - header and row validation
       - path tokenization and hierarchy validation
       - type/default/constraint validation
       - regex safety and compilation
       - expression lexer/parser/AST compilation
       - reference and dependency graph validation
       - deterministic execution ordering
       - immutable path trie and rule records
  -> CompiledSchema
  -> Engine
       - validate
       - repair / nextValidJson
       - missing fields
       - skeleton generation
       - failure explanation
```

## Compiled representation

Each compiled rule contains:

- canonical key and source row
- pre-tokenized path segments (`property` and `array`)
- normalized type and required flag
- compiled `RegExp`
- `Set` of allowed values
- parsed and type-checked default
- expression AST and referenced paths
- normalized array bounds, severity, message, and validator name

The schema also contains:

- a path trie for unknown-field checks
- a key-to-rule index
- a stable dependency-aware rule order
- root kind (`object` or `array`)

All compiler output is deeply frozen. Validator functions remain in the engine
registry and are resolved at execution time so registration can be explicit.

## Failure model

Compilation throws `SchemaCompilationError` containing deterministic diagnostics.
Malformed CSV, duplicate headers/keys, invalid paths, hierarchy conflicts, unsafe
regexes, bad defaults, unknown condition references, dependency cycles, and invalid
array bounds cannot reach runtime.

Runtime data problems are returned as `RuleLog` entries. Programmer errors, such as
registering a non-function validator, throw immediately.

## Security

- No `eval`, `Function`, or VM execution.
- Conditions use a bounded lexer, Pratt-style parser, AST validator, and evaluator.
- Only `!`, comparisons, `&&`, `||`, and `IN` are accepted.
- Expression depth and token count are bounded.
- Property reads reject prototype-pollution keys.
- Regex syntax and common nested-unbounded-quantifier patterns are rejected.
- CSV size, row count, field size, path depth, and rule count are configurable.

Regex safety detection is intentionally conservative. Applications accepting
untrusted patterns should additionally enforce request timeouts at the process
boundary.

## Determinism and concurrency

Rules are ordered by dependency then CSV row. Logs for a rule are emitted in this
order: required, type, regex, allowed values, custom validator, array bounds.
Compiled state is immutable; validation uses operation-local state, allowing safe
concurrent calls.

## Repair semantics

Repair deep-clones input and never deletes, renames, or overwrites existing
non-null values. Missing required or conditionally active values receive a parsed
default or `null`. Array items are synthesized only when an explicit `MinItems`
requires them. Existing array items may receive missing descendants.

## Performance strategy

- Compile once; execute many.
- Pre-tokenized paths avoid split/parse work.
- `Set` gives constant-time allowed-value checks.
- Regex and expression ASTs are reused.
- A trie avoids scanning all rules for unknown fields.
- Traversal is iterative where practical and allocates only per-operation results.

The included benchmark measures compilation separately from warm validation and
repair. CI uses a smoke benchmark; capacity testing should run on production-class
hardware with representative schemas and payloads.

## Test strategy

Unit tests cover CSV, expressions, compilation, traversal, validation, and repair.
Integration tests exercise the public API. Edge tests cover all forty scenarios in
the objective, including large inputs, concurrency, immutability, parser attacks,
root arrays, sparse arrays, and nested arrays. Benchmarks cover large schema
compilation and repeated execution.

