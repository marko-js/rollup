import fs from "fs";
import path from "path";
import * as rollup from "rollup";

/** A temporary app within this package, so that its templates find Marko. */
export function createProject(files: Record<string, string>) {
  const root = fs.mkdtempSync(path.join(__dirname, "../marko-project-"));
  const project = {
    root,
    file: (name: string) => path.join(root, name),
    /** The text of a file, or of all in a folder: empty until it is there. */
    read(name: string): string {
      const file = path.join(root, name);
      if (!fs.existsSync(file)) return "";
      if (!fs.statSync(file).isDirectory())
        return fs.readFileSync(file, "utf8");
      return fs
        .readdirSync(file)
        .map((child) => project.read(path.join(name, child)))
        .join("\n");
    },
    write(name: string, text: string) {
      fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      fs.writeFileSync(path.join(root, name), text);
    },
    remove: () => fs.rmSync(root, { recursive: true, force: true }),
  };
  for (const name in files) project.write(name, files[name]);
  return project;
}

/** Bundles `options`, leaving Marko's runtime external, and returns the code of its chunks. */
export async function bundle(options: rollup.RollupOptions) {
  const build = await rollup.rollup({ external: isRuntime, ...options });
  try {
    const { output } = await build.generate({ format: "es", dir: "dist" });
    return output
      .map((file) => (file.type === "chunk" ? file.code : ""))
      .join("\n");
  } finally {
    await build.close();
  }
}

/** Watches `configs`, whose builds wait on real file events. */
export function watch(configs: rollup.RollupOptions[]) {
  const watcher = rollup.watch(
    configs.map((config) => ({
      external: isRuntime,
      onwarn: () => undefined,
      ...config,
    }))
  );
  let runs = 0;
  let error = "";
  let onRun: (() => unknown) | undefined;
  watcher.on("event", (event) => {
    if (event.code === "BUNDLE_END" || event.code === "ERROR") {
      if (event.code === "ERROR") error = event.error.message;
      void event.result?.close();
    } else if (event.code === "END") {
      runs++;
      onRun?.();
    }
  });
  return {
    /** How many times it built. */
    runs: () => runs,
    /** The last error it had. */
    error: () => error,
    /**
     * Resolves once it has built with `done`. Makes `change` until then, as Rollup
     * only starts to watch a file some time after the first build that has it.
     */
    until: (done: () => boolean, change?: () => void) =>
      new Promise<void>((resolve, reject) => {
        const interval = change && setInterval(change, 100);
        const settle = (err?: Error) => {
          clearTimeout(timeout);
          clearInterval(interval);
          onRun = undefined;
          if (err) reject(err);
          else resolve();
        };
        const timeout = setTimeout(
          () => settle(new Error(`Not built. Last error: ${error || "none"}`)),
          20000
        );
        onRun = () => done() && settle();
        change?.();
        if (runs) onRun();
      }),
    close: () => watcher.close(),
  };
}

export function isRuntime(id: string) {
  return /^(?:@marko\/runtime-tags|marko)\//.test(id);
}

/** Bundles each stylesheet as a module logging it. */
export const cssText: rollup.Plugin = {
  name: "css-text",
  transform(code, id) {
    if (id.endsWith(".css")) return `console.log(${JSON.stringify(code)});`;
  },
};
