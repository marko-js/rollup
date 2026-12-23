// Jest runs CommonJS, and cannot `require` ES modules as Node does: neither this
// package's nor those `@marko/compiler` loads (`magic-string`, `resolve-sync`'s
// `#defaults`). This converts them.
import ts from "typescript";

export default {
  process(code, fileName) {
    return {
      code: ts.transpileModule(
        code.replaceAll("import.meta.dirname", "__dirname"),
        {
          // A .mjs filename forces ESM output even with module set to CommonJS.
          fileName: fileName.replace(/\.mjs$/, ".js"),
          compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2022,
            esModuleInterop: true,
            inlineSourceMap: true,
          },
        }
      ).outputText,
    };
  },
};
