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
    // Generated output (all gitignored): the offline edition's Next build, the
    // desktop apps' staged/packaged copies of it, Android build intermediates
    // and the downloaded PostgreSQL/PostgREST binaries.
    ".next-offline/**",
    "electron-app/dist/**",
    "electron-offline/stage/**",
    "electron-offline/dist*/**",
    "android/**/build/**",
    "android/app/src/main/assets/public/**",
    "offline/vendor/**",
    "offline/.data*/**",
    "dist-release/**",
  ]),
]);

export default eslintConfig;
