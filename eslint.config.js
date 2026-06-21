import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["coverage", "node_modules"] },
  js.configs.recommended,
  {
    files: ["**/*.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: { ...globals.node },
    },
    rules: {
      "no-case-declarations": "off",
      "no-useless-escape": "off",
    },
  },
  {
    files: ["test/**/*.js"],
    languageOptions: { globals: { ...globals.node } },
  },
];
