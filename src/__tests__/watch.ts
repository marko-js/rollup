import fs from "fs";
import path from "path";
import { type RollupWatcherEvent, watch } from "rollup";

import { create } from "..";
import * as utils from "./utils/project";

test("builds again for an install while watching, with the tag it adds", async () => {
  const root = fs.mkdtempSync(path.join(__dirname, "marko-install-"));
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  write("package.json", '{"name":"app","dependencies":{"ui-kit":"*"}}');
  write("package-lock.json", "{}");
  write("node_modules/ui-kit/package.json", '{"name":"ui-kit"}');
  write("node_modules/ui-kit/marko.json", '{"tags-dir":"./tags"}');
  write("node_modules/ui-kit/tags/kit-card.marko", "<div>card</div>");
  write("page.marko", "<kit-card/><kit-badge/>");
  write("main.js", 'import "./page.marko";');

  // The compiler's project is the working directory's, as are the lockfiles watched.
  const cwd = process.cwd();
  process.chdir(root);
  const watcher = watch({
    input: path.join(root, "main.js"),
    output: { dir: path.join(root, "dist") },
    external: (id) => !/[\\/](?:main\.js|page\.marko)$/.test(id),
    plugins: [create().browser()],
  });
  let events: RollupWatcherEvent[] = [];
  let built: ((run: RollupWatcherEvent[]) => void) | undefined;
  watcher.on("event", (event) => {
    events.push(event);
    if (event.code === "BUNDLE_END" || event.code === "ERROR") {
      void event.result?.close();
    } else if (event.code === "END") {
      built?.(events);
      events = [];
    }
  });
  const build = () =>
    new Promise<RollupWatcherEvent[]>((resolve, reject) => {
      built = resolve;
      setTimeout(() => reject(new Error("No build ran.")), 4000).unref();
    });
  const errors = (run: RollupWatcherEvent[]) =>
    run.flatMap((event) => (event.code === "ERROR" ? event.error.message : []));

  try {
    expect(errors(await build())).toEqual([
      expect.stringContaining("<kit-badge>"),
    ]);

    const rebuilt = build();
    write("node_modules/ui-kit/tags/kit-badge.marko", "<span>badge</span>");
    // Rollup starts watching as a build ends, so the lockfile is written until seen.
    const install = setInterval(
      () => write("package-lock.json", `{"at":${Date.now()}}`),
      50
    );
    try {
      expect(errors(await rebuilt)).toEqual([]);
    } finally {
      clearInterval(install);
    }
    expect(fs.readFileSync(path.join(root, "dist/main.js"), "utf8")).toContain(
      "kit-badge.marko"
    );
  } finally {
    await watcher.close();
    process.chdir(cwd);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a tag saved while the server builds is in the browser build that follows", async () => {
  const project = utils.createProject({
    "main.js": 'import "./page.marko";',
    "page.marko": "<card/>",
    "components/card.marko": "<div/>",
  });
  const marko = create();
  const watching = utils.watch([
    {
      input: project.file("main.js"),
      output: { dir: project.file("dist/server") },
      plugins: [
        marko.server(),
        {
          name: "save",
          buildEnd() {
            project.write(
              "components/card.marko",
              'class { onMount() { console.log("mounted"); } }\n<div/>'
            );
          },
        },
      ],
    },
    {
      output: { dir: project.file("dist/browser") },
      plugins: [marko.browser()],
    },
  ]);
  try {
    await watching.until(() => true);
    expect(project.read("dist/browser")).toContain('"mounted"');
  } finally {
    await watching.close();
    project.remove();
  }
});

test("the browser builds once a server that failed at first does", async () => {
  const project = utils.createProject({
    "main.js": 'import "./page.marko";',
    "page.marko": "<div></span>",
  });
  const marko = create();
  const watching = utils.watch([
    {
      input: project.file("main.js"),
      output: { dir: project.file("dist/server") },
      plugins: [marko.server()],
    },
    {
      output: { dir: project.file("dist/browser") },
      plugins: [marko.browser()],
    },
  ]);
  try {
    await watching.until(() => /must be ran before/.test(watching.error()));
    await watching.until(
      () => /mounted/.test(project.read("dist/browser")),
      () =>
        project.write(
          "page.marko",
          'class { onMount() { console.log("mounted"); } }\n<div/>'
        )
    );
  } finally {
    await watching.close();
    project.remove();
  }
});

test("a server being watched still builds after a browser is linked to it", async () => {
  const project = utils.createProject({
    "main.js": 'export { default } from "./page.marko";',
    "page.marko": "<div/>",
  });
  const marko = create();
  const watching = utils.watch([
    {
      input: project.file("main.js"),
      output: { dir: project.file("dist") },
      plugins: [marko.server()],
    },
  ]);
  try {
    await watching.until(() => true);
    marko.browser();
    await watching.until(
      () => /<p>edited/.test(project.read("dist")),
      () => project.write("page.marko", "<p>edited</p>")
    );
    expect(watching.error()).toBe("");
  } finally {
    await watching.close();
    project.remove();
  }
});

test("the browser builds without a page that is deleted", async () => {
  const project = utils.createProject({
    "main.js":
      'export { default as kept } from "./kept.marko"; export { default as old } from "./old.marko";',
    "kept.marko": "<div/>",
    "old.marko": "<p>old</p>",
  });
  const marko = create();
  const watching = utils.watch([
    {
      input: project.file("main.js"),
      output: { dir: project.file("dist/server") },
      plugins: [marko.server()],
    },
    {
      output: { dir: project.file("dist/browser") },
      plugins: [marko.browser()],
    },
  ]);
  try {
    await watching.until(() => /<p>old/.test(project.read("dist/server")));
    await watching.until(
      () => !/<p>old/.test(project.read("dist/server")),
      () =>
        project.write(
          "main.js",
          'export { default as kept } from "./kept.marko";'
        )
    );
    fs.rmSync(project.file("old.marko"));
    await watching.until(
      () => /mounted/.test(project.read("dist/browser")),
      () =>
        project.write(
          "kept.marko",
          'class { onMount() { console.log("mounted"); } }\n<div/>'
        )
    );
  } finally {
    await watching.close();
    project.remove();
  }
});

test("a build that ends after its watcher closed watches no folders", async () => {
  const project = utils.createProject({ "page.marko": "<div/>" });
  let end!: () => void;
  const ended = new Promise<void>((resolve) => (end = resolve));
  const watches = jest.spyOn(fs, "watch");
  try {
    const watching = utils.watch([
      {
        input: project.file("page.marko"),
        output: { dir: project.file("dist") },
        plugins: [
          {
            name: "close",
            transform: () => watching.close(),
            buildEnd: () => end(),
          },
          create().browser(),
        ],
      },
    ]);
    await ended;
    expect(watches).not.toHaveBeenCalled();
  } finally {
    watches.mockRestore();
    project.remove();
  }
});

describe("folders of templates", () => {
  const sleep = (ms: number) =>
    new Promise((resolve) => setTimeout(resolve, ms));
  const files = {
    "server/main.js":
      'import "./page.marko"; import text from "../client/text.js"; console.log(text);',
    "server/page.marko": 'import Card from "../client/card.marko"\n<Card/>',
    "client/card.marko": "<p>card</p>",
    "client/components/other.marko": "<div/>",
    "client/text.js": 'export default "text 0";',
  };
  let project: ReturnType<typeof utils.createProject>;
  let watching: ReturnType<typeof utils.watch>;
  afterEach(async () => {
    await watching.close();
    project.remove();
  });
  /** Edits a script in a template's folder a few times, each of which must build. */
  async function editScript() {
    for (const text of ["text 1", "text 2", "text 3"]) {
      await watching.until(
        () => project.read("server/dist").includes(text),
        () => project.write("client/text.js", `export default "${text}";`)
      );
    }
  }

  test("may hold the output of linked builds, each in one the other reads", async () => {
    project = utils.createProject(files);
    const marko = create();
    watching = utils.watch([
      {
        input: project.file("server/main.js"),
        output: { dir: project.file("server/dist") },
        plugins: [marko.server()],
      },
      {
        output: { dir: project.file("client/dist") },
        plugins: [marko.browser()],
      },
    ]);
    await watching.until(() => true);
    await editScript();
    await sleep(300);
    const runs = watching.runs();
    await sleep(500);
    expect(watching.runs()).toBe(runs);

    project.write("client/card.marko", "<badge/>");
    await watching.until(() => /<badge>/.test(watching.error()));
    project.write(
      "client/components/badge.marko",
      'class { onMount() { console.log("mounted"); } }\n<b/>'
    );
    await watching.until(() => /mounted/.test(project.read("client/dist")));
  });

  test("still report edits to scripts there after a template stops using one", async () => {
    project = utils.createProject(files);
    watching = utils.watch([
      {
        input: project.file("server/main.js"),
        output: { dir: project.file("server/dist") },
        plugins: [create().server()],
      },
    ]);
    await watching.until(() => /<p>card/.test(project.read("server/dist")));
    await watching.until(
      () => !/<p>card/.test(project.read("server/dist")),
      () => project.write("server/page.marko", "<div/>")
    );
    await editScript();
  });

  test("warn once that they cannot be watched", async () => {
    project = utils.createProject({
      "client/page.marko": "<card/>",
      "client/components/card.marko": "<p/>",
    });
    const { watch } = fs;
    const watches = jest.spyOn(fs, "watch").mockImplementation(((
      file: string,
      options: fs.WatchOptions,
      ...rest: []
    ) => {
      // Rollup's own watchers are persistent.
      if (options.persistent) return watch(file, options, ...rest);
      throw new Error("EMFILE: too many open files");
    }) as typeof watch);
    const warnings: string[] = [];
    try {
      watching = utils.watch([
        {
          input: project.file("client/page.marko"),
          output: { dir: project.file("dist") },
          onwarn: ({ message }) => void warnings.push(message),
          plugins: [create().browser()],
        },
      ]);
      await watching.until(() => true);
    } finally {
      watches.mockRestore();
    }
    for (const folder of ["client", "client/components"]) {
      expect(
        warnings.filter((warning) =>
          warning.includes(`Cannot watch "${project.file(folder)}"`)
        )
      ).toHaveLength(1);
    }
  });

  test("report a style added during the first build", async () => {
    project = utils.createProject({ "client/card.marko": "<p/>" });
    let added = false;
    const plugins = [
      create().browser(),
      utils.cssText,
      {
        name: "add",
        async buildEnd() {
          if (added) return;
          added = true;
          project.write("client/card.style.css", "p { color: green }");
          await sleep(150);
        },
      },
    ];
    // The second starts to build before Rollup watches anything for the first.
    watching = utils.watch(
      ["dist/a", "dist/b"].map((dir) => ({
        input: project.file("client/card.marko"),
        output: { dir: project.file(dir) },
        plugins,
      }))
    );
    await watching.until(() =>
      ["dist/a", "dist/b"].every((dir) => /green/.test(project.read(dir)))
    );
  });

  test("report a style that a build before the watcher wrote", async () => {
    project = utils.createProject({ "client/card.marko": "<p/>" });
    const config = {
      input: project.file("client/card.marko"),
      onwarn: () => undefined,
      plugins: [create().browser(), utils.cssText],
    };
    const file = project.file("client/card.style.css");
    await utils.bundle({ ...config, output: { file } });
    watching = utils.watch([
      { ...config, output: { dir: project.file("dist") } },
    ]);
    await watching.until(
      () => watching.runs() > 1,
      () => project.write("client/card.marko", "<p/>")
    );
    project.write("client/card.style.css", "p { color: green }");
    await watching.until(() => /green/.test(project.read("dist")));
  });

  test("report a tag's style added, deleted and restored beside the output", async () => {
    project = utils.createProject({
      ...files,
      "client/main.js": 'import "./card.marko"; import "./text.js";',
    });
    watching = utils.watch([
      {
        input: project.file("client/main.js"),
        output: { dir: project.file("client/dist") },
        plugins: [create().browser(), utils.cssText],
      },
    ]);
    const isGreen = () => /green/.test(project.read("client/dist"));
    // Once an edit has built, Rollup watches the rest.
    await watching.until(
      () => watching.runs() > 1,
      () => project.write("client/card.marko", "<p/>")
    );
    for (let i = 0; i < 2; i++) {
      project.write("client/card.style.css", "p { color: green }");
      await watching.until(isGreen);
      fs.rmSync(project.file("client/card.style.css"));
      await watching.until(() => !isGreen());
    }
  });
});
