# API

## `createEngine(options)`

Synchronously compiles `options.csvContent` and returns an `Engine`. It throws
`SchemaCompilationError` when the schema is invalid.

## `createEngineFromFile(options)`

Asynchronously reads `options.csvFile`, compiles it, and returns an `Engine`.

## `new SchemaCompiler(options)`

Compiler limits include `maxRules`, `maxPathDepth`, `maxCsvBytes`,
`maxFieldLength`, `maxExpressionDepth`, and `maxExpressionTokens`.

### `compileCsv(csvContent)`

Returns a deeply frozen `CompiledSchema`.

## Engine methods

- `isValid(json)` returns `{ valid, logs }`.
- `nextValidJson(json)` returns `{ nextValidJson, logs }`.
- `generateSkeletonJson()` returns required/defaulted schema structure.
- `getMissingFields(json)` returns required-field logs.
- `explainFailures(json)` returns all validation logs.
- `registerValidator(name, function)` registers a custom validator and returns the engine.

## RuleLog

```js
{
  key,
  severity, // ERROR | WARN | INFO
  code,
  message,
  currentValue,
  expectedValue,
}
```

## CSV columns

Required: `Key`, `Type`, `Required`.

Optional: `Regex`, `ConditionExpression`, `AllowedValues`, `DefaultValue`,
`MinItems`, `MaxItems`, `Severity`, `ErrorMessage`, `Description`, `Validator`.

Built-in types: `string`, `number`, `boolean`, `date`, `datetime`, `email`,
`url`, `uuid`, `object`, `array`, and `enum`.

