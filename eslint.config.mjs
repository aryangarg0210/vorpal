import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Vendored agent skills (scripts and templates from skills.sh) are not
    // application code and follow their authors' lint rules, not ours.
    ".agents/**",
    ".claude/**",
    // Third-party repos cloned for reference only (gitignored).
    "ref/**",
    // Bundles `trigger.dev dev` writes locally (gitignored).
    ".trigger/**",
  ]),
]);

export default eslintConfig;
