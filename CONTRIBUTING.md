# Contributing

Use Node.js 18.18 or newer.

```bash
npm install
npm run lint
npm test
npm run test:coverage
npm run benchmark
```

Compiler changes must include negative tests proving malformed rules cannot reach
runtime. Runtime changes must preserve deterministic logs and input immutability.

