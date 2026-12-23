import commonjs from "@rollup/plugin-commonjs";
import nodeResolve from "@rollup/plugin-node-resolve";

import { create } from "..";
import { bundle, createProject, cssText } from "./utils/project";

test("other plugins may resolve and emit modules as the build starts", async () => {
  const project = createProject({
    "main.js": 'import "./page.marko";',
    "page.marko": "<div>page</div>",
    "worker.js": 'console.log("worker");',
  });
  try {
    const code = await bundle({
      input: project.file("main.js"),
      plugins: [
        create().browser(),
        {
          name: "worker",
          async buildStart() {
            const worker = await this.resolve(
              "./worker.js",
              project.file("main.js")
            );
            this.emitFile({ type: "chunk", id: worker!.id });
          },
        },
      ],
    });
    expect(code).toContain('"worker"');
  } finally {
    project.remove();
  }
});

test.each<[api: string, page: string, tag: string, code: string]>([
  [
    "class",
    "<card/>",
    "components/card.marko",
    'class { onMount() { console.log("mounted"); } }\nstyle { p { color: green } }\n<p/>',
  ],
  [
    "tags",
    "<let/n=0/>\n<button onClick() { n++ }>${n}</button>\n<card/>",
    "tags/card.marko",
    '<script>console.log("mounted");</script>\n<style>p { color: green }</style>\n<p/>',
  ],
])(
  "a page of the %s api keeps its tags in a package without side effects",
  async (_, page, tag, code) => {
    const extensions = [".js", ".marko"];
    const project = createProject({
      "package.json": '{ "sideEffects": false }',
      "page.marko": `client import "./polyfill.js"\n${page}`,
      "polyfill.js": 'console.log("polyfill");',
      [tag]: `import "../card.js"\n${code}`,
      "card.js": 'console.log("card");',
    });
    try {
      const output = await bundle({
        input: project.file("page.marko"),
        plugins: [
          create().browser(),
          nodeResolve({ browser: true, extensions }),
          commonjs({ extensions }),
          cssText,
        ],
      });
      for (const text of ["polyfill", "card", "mounted", "color: green"]) {
        expect(output).toContain(text);
      }
    } finally {
      project.remove();
    }
  }
);

test.each(["server", "browser"] as const)(
  "the %s drops an unused page in a package without side effects",
  async (side) => {
    const extensions = [".js", ".marko"];
    const project = createProject({
      "package.json": '{ "sideEffects": false }',
      "main.js": 'import Page from "./page.marko"; console.log("app");',
      "page.marko": 'import "./log.js"\n<div>page</div>',
      "log.js": 'console.log("log");',
    });
    try {
      const code = await bundle({
        input: project.file("main.js"),
        plugins: [
          create()[side](),
          nodeResolve({ extensions }),
          commonjs({ extensions }),
        ],
      });
      expect(code.trim()).toBe('console.log("app");');
    } finally {
      project.remove();
    }
  }
);
