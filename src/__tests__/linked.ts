import fs from "fs";
import path from "path";
import { rollup, type RollupOptions } from "rollup";

import { create } from "..";
import * as utils from "./utils/project";

// Marko 6's translator is the one Marko 5 compiles pages of the tags api with.
const MARKO_6 = "@marko/runtime-tags/translator";

test.each([
  ["build", undefined],
  ["build", MARKO_6],
  ["watch", undefined],
  ["watch", MARKO_6],
])(
  "links the assets of a page of the tags api, on %s with the translator %s",
  async (mode, translator) => {
    const project = utils.createProject({
      "main.js": 'import page from "./page.marko"; export { page };',
      "page.marko":
        '<const/title="Home"/>\n<head><title>${title}</title><rollup|entry, output|><html-script src=output.find(chunk => chunk.name === entry).fileName/></rollup></head>\n<counter/>',
      "tags/counter.marko":
        "<let/count=0/>\n<button onClick() { count++ }>${count}</button>",
    });
    const marko = create();
    const configs: RollupOptions[] = [
      {
        input: project.file("main.js"),
        output: { dir: project.file("server"), format: "cjs" },
        external: (id) => id === "fs" || utils.isRuntime(id),
        plugins: [marko.server({ translator, runtimeId: "app" })],
      },
      {
        output: { dir: project.file("browser") },
        external: utils.isRuntime,
        plugins: [marko.browser()],
      },
    ];
    // The server watches for a new manifest until its process ends.
    const watches = jest.spyOn(fs, "watch");
    try {
      if (mode === "watch") {
        const watching = utils.watch(configs);
        await watching.until(() => true);
        await watching.close();
      } else {
        for (const config of configs) {
          const build = await rollup({ onwarn: () => undefined, ...config });
          await build.write(config.output as any);
          await build.close();
        }
      }

      const { page } = await import(project.file("server/main.js"));
      const html = String(await page.render({}));
      const [script] = fs.readdirSync(project.file("browser"));
      expect(html).toContain(`<script src=${script}></script>`);
      expect(html).toMatch(/<button>0.*self\.app/s);
    } finally {
      for (const { value } of watches.mock.results) value.close();
      watches.mockRestore();
      project.remove();
    }
  }
);

test("a server that reads the manifest as a build replaces it gets the new one", async () => {
  const project = utils.createProject({ "manifest.json": "" });
  const file = project.file("manifest.json");
  const { default: getLatestManifest } = await import(
    path.resolve("runtime/latest-manifest.mjs")
  );
  const watches = jest.spyOn(fs, "watch");
  const { readFile } = fs.promises;
  let finish!: () => void;
  const written = new Promise<void>((resolve) => (finish = resolve));
  const reads = jest
    .spyOn(fs.promises, "readFile")
    .mockImplementationOnce(async (...args) => {
      const text = await readFile(...args);
      project.write("manifest.json", "[]");
      await written;
      return text;
    });
  try {
    const first = getLatestManifest(file);
    while (getLatestManifest(file) === first) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(await getLatestManifest(file)).toEqual([]);
    finish();
    expect(await first).toEqual([]);
  } finally {
    for (const { value } of watches.mock.results) value.close();
    watches.mockRestore();
    reads.mockRestore();
    project.remove();
  }
}, 5000);
