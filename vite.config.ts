import { readFileSync } from "node:fs";
import { posix } from "node:path";
/* typescript-es5 is TypeScript 6 under an npm alias (package.json). TypeScript
 * 7, which type checks the project, has no stable JavaScript API, no
 * transpileModule and no ES5 target; 6 is the last version with all three. */
import ts from "typescript-es5";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

/**
 * Compiles the TypeScript source to ES5 before Vite's own transform sees it.
 * The published CommonJS and UMD bundles are ES5, and Vite's Oxc transform
 * cannot lower syntax below ES2015 (no native class, arrow, const or let).
 * The compiler options are given here rather than read from tsconfig.json,
 * which describes type checking (an ES2022 target), not the shipped output.
 * Applied to builds only: the tests run the source through Vite's transform.
 * @returns {Plugin} the plugin
 */
function typescriptToEs5(): Plugin {
  return {
    name: "typescript-to-es5",
    enforce: "pre",
    apply: "build",

    /**
     * Compiles one TypeScript module to ES5, leaving any other file alone.
     * @param {string} code - the module's source
     * @param {string} id - the module's resolved path
     * @returns {{code: string, map: null} | null} the ES5 code, or null for a non-TypeScript file
     */
    transform(code, id) {
      if (!id.endsWith(".ts")) {
        return null;
      }

      const output = ts.transpileModule(code, {
        fileName: id,
        reportDiagnostics: true,
        compilerOptions: {
          target: ts.ScriptTarget.ES5,
          module: ts.ModuleKind.ESNext,
          sourceMap: false,
          /* TypeScript 6 deprecates the ES5 target; without this, every
           * transform reports the deprecation and fails the check below. */
          ignoreDeprecations: "6.0"
        }
      });

      /* transpileModule still writes output for source it cannot parse.
       * TypeScript 7 checks tsconfig.json, so syntax newer than TypeScript 6
       * passes that check, and `npm run build` runs without the type check;
       * stop the build instead of publishing whatever came out. These are
       * syntax and option diagnostics only: transpileModule never type
       * checks. */
      if (output.diagnostics !== undefined && output.diagnostics.length > 0) {
        this.error(output.diagnostics.map(describeDiagnostic).join("\n"));
      }

      return { code: output.outputText, map: null };
    }
  };
}

/**
 * Formats a transpiler diagnostic as (line,column): message. The file name is
 * left out because Vite already prints the module's path above the error;
 * a diagnostic about an option has no position and is just the message.
 * @param {ts.Diagnostic} diagnostic - a diagnostic transpileModule reported
 * @returns {string} the diagnostic as one line
 */
function describeDiagnostic(diagnostic: ts.Diagnostic): string {
  const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, " ");
  if (diagnostic.file === undefined || diagnostic.start === undefined) {
    return message;
  }

  const { line, character } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
  return "(" + (line + 1) + "," + (character + 1) + "): " + message;
}

/**
 * Names each format's bundle after the package.json field that points at it
 * (main for UMD, common for CommonJS, module for ES), so renaming an entry
 * point there renames the file the build writes.
 * @param {string} format - the output format Vite is writing
 * @returns {string} the bundle's file name in dist/
 */
function libFileName(format: string): string {
  const fields: Record<string, string | undefined> = { umd: pkg.main, cjs: pkg.common, es: pkg.module };
  const entry = fields[format];
  if (typeof entry !== "string") {
    throw new Error("package.json has no entry point for the " + format + " bundle");
  }

  return posix.basename(entry);
}

export default defineConfig({
  /* There is no public/ directory; never copy one into dist/. */
  publicDir: false,
  plugins: [typescriptToEs5()],
  build: {
    outDir: "dist",
    /* dist/ also holds the hand-written typings (emitter.d.ts and the
     * per-format re-exports), which Vite would otherwise delete. */
    emptyOutDir: false,
    /* The source is already ES5 by now, and es2015 is the lowest target Oxc
     * accepts; it only stops Oxc from rewriting anything. */
    target: "es2015",
    /* The Oxc minifier leaves the ES module bundle's whitespace in library
     * mode; terser minifies all three formats, and ecma 5 keeps its own
     * rewrites within ES5. */
    minify: "terser",
    terserOptions: { ecma: 5 },
    lib: {
      entry: "src/emitter.ts",
      name: "Emitter",
      formats: ["umd", "cjs", "es"],
      fileName: libFileName
    },
    rolldownOptions: {
      output: {
        /* module.exports and the UMD global are the constructor itself. */
        exports: "default",
        /* `strict: true` would put "use strict" at the top of the UMD file,
         * where it applies to every script the file is concatenated or
         * minified together with. `intro` puts it inside the UMD factory, and
         * at the top of the CommonJS bundle, as Rollup did. */
        strict: false,
        intro: "\"use strict\";"
      }
    }
  },
  test: {
    include: ["src/**/*.test.{ts,js}"],
    /* The emitter never touches the DOM, so the tests run in plain Node. */
    environment: "node",
    /* The test files use the injected describe/test/expect/vi rather than
     * importing them from "vitest". On Windows, when the shell's working
     * directory has a lowercase drive letter (c:\), Vitest starts its worker
     * from c:\...\node_modules\vitest but resolves a test file's
     * `import ... from "vitest"` to C:\...\node_modules\vitest. Node keys
     * modules by URL, so the test file gets a second copy of the runner that
     * was never set up, and every suite fails with "Cannot read properties of
     * undefined (reading 'config')". The injected globals come from the
     * worker's own copy. */
    globals: true
  }
});
