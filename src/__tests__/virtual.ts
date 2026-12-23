import fs from "fs";
import path from "path";
import { type Plugin, rollup, type RollupCache } from "rollup";

import { create } from "..";
import { createProject, cssText, isRuntime } from "./utils/project";

test("restores generated files when Rollup reuses a cached template", async () => {
  const input = path.join(
    __dirname,
    "fixtures/browser-hydrate-entry/src/index.marko"
  );
  const css: string[] = [];
  let transforms = 0;
  async function build(cache?: RollupCache) {
    const bundle = await rollup({
      input,
      cache,
      treeshake: { moduleSideEffects: false },
      external: (id) =>
        !id.includes("marko-virtual") && !id.endsWith("index.marko"),
      plugins: [
        {
          name: "observe",
          load(id) {
            if (id.endsWith(".css")) css.push(id);
          },
          shouldTransformCachedModule: () => false,
          transform(_, id) {
            if (id.endsWith(".marko")) transforms++;
          },
        },
        create().browser(),
        {
          name: "css",
          transform(source, id) {
            if (id.endsWith(".css"))
              return `console.log(${JSON.stringify(source)});`;
          },
        },
      ],
    });
    try {
      const { output } = await bundle.generate({ format: "es" });
      expect(output[0].code).toContain("color: green");
      return bundle.cache;
    } finally {
      await bundle.close();
    }
  }
  const cache = await build();
  await build(JSON.parse(JSON.stringify(cache)));
  expect(transforms).toBe(1);
  expect(css).toEqual([
    input + "?marko-virtual=.css",
    input + "?marko-virtual=.css",
  ]);
});

test("refreshes child styles in every cache, though builds share a plugin", async () => {
  const root = fs.mkdtempSync(path.join(__dirname, "marko-rebuild-"));
  const input = path.join(root, "page.marko");
  const components = path.join(root, "components");
  const child = path.join(components, "card.marko");
  const marko = create();
  // The last two builds share an instance, as configs with a common plugins array do.
  const shared = marko.browser();
  const builds: { plugin: Plugin; cache?: RollupCache }[] = [
    { plugin: marko.browser() },
    { plugin: shared },
    { plugin: shared },
  ];
  try {
    fs.mkdirSync(components);
    fs.writeFileSync(input, "<card/>");
    for (const color of ["red", "blue"]) {
      fs.writeFileSync(child, `style { div { color: ${color} } }\n<div/>`);
      for (const build of builds) {
        const bundle = await rollup({
          input,
          cache: build.cache,
          output: { dir: path.join(root, "dist") },
          external: (id) => id.startsWith("marko/"),
          plugins: [
            build.plugin,
            {
              name: "css",
              transform(code, id) {
                if (id.endsWith(".css"))
                  return `console.log(${JSON.stringify(code)})`;
              },
            },
          ],
        });
        try {
          build.cache = bundle.cache;
          const { output } = await bundle.generate({ format: "es" });
          expect(output[0].code).toContain("color: " + color);
        } finally {
          await bundle.close();
        }
      }
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("compiles a changed template again after the clock is set back", async () => {
  const project = createProject({ "page.marko": "<div/>" });
  const marko = create().browser();
  let cache: RollupCache | undefined;
  const build = async () => {
    const bundle = await rollup({
      input: project.file("page.marko"),
      cache,
      external: isRuntime,
      onwarn: () => undefined,
      plugins: [marko, cssText],
    });
    cache = bundle.cache;
    const { output } = await bundle.generate({ format: "es" });
    await bundle.close();
    return output[0].code;
  };
  const clock = jest.spyOn(Date, "now");
  try {
    await build();
    clock.mockReturnValue(Date.now() - 600000);
    project.write("page.style.css", "div { color: green }");
    expect(await build()).toContain("color: green");
  } finally {
    clock.mockRestore();
    project.remove();
  }
});
