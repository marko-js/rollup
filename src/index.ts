import os from "os";
import fs from "fs";
import path from "path";
import { Buffer } from "buffer";
import * as rollup from "rollup";
import { createHash } from "crypto";
import type * as Core from "@marko/compiler/core";
import type * as Project from "@marko/compiler/project";

interface BaseOptions {
  // The name of a package to use instead of `@marko/compiler`, with its `/core` API. (primarily for tools wrapping this module)
  compiler?: string;
  // Sets a custom runtimeId to avoid conflicts with multiple copies of Marko on the same page.
  runtimeId?: string;
  // Overrides the Marko translator being used.
  translator?: string;
}

// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface ServerOptions extends BaseOptions {}
export interface BrowserOptions extends BaseOptions {
  serialize?(chunks: (rollup.OutputChunk | rollup.OutputAsset)[]): unknown;
}

// Each plugin's compiler, which linked plugins share.
interface Marko {
  options: BaseOptions;
  compiler: Core.Compiler;
  core: typeof Core;
  installFiles: string[];
  rollupTag: string;
  // When each template last had to be compiled again.
  stale: Map<string, number>;
}

interface Channel {
  isActive: boolean;
  isWatchMode: boolean;
  tempDir: Promise<string>;
  chunksNeedingManifest: {
    dir: string;
    chunk: rollup.OutputChunk;
    isWrite: boolean;
  }[];
  getBundleWriter(): {
    init(options: rollup.RollupOptions): Promise<void>;
    write(outputOptions: rollup.OutputOptions, bundle: unknown): Promise<void>;
  };
}

interface InternalOptions extends ReturnType<typeof normalizeOpts> {
  serialize?: BrowserOptions["serialize"];
}

const PREFIX_REG = /^\0?marko-[^:]+:/;
const BROWSER_ENTRY_PREFIX = "\0marko-browser-entry:";
const SERVER_ENTRY_PREFIX = "\0marko-server-entry:";
const PENDING_MARKER = {};
// Where any build this process watches writes, and every folder above.
const OUTPUT_PATHS = new Set<string>();

type Warn = (message: string) => void;

interface MarkoMeta {
  // When it was compiled.
  at: number;
  files: Core.CompileResult["files"];
}

/**
 * The hooks both plugins share, which serve the files (a `<style>` block's css) their
 * compiler extracted by the module id their imports resolve to: their template's path
 * with a query, eg `/app/page.marko?marko-virtual=.css`.
 */
const commonPlugin = (opts: InternalOptions) =>
  ({
    async options(input: rollup.RollupOptions) {
      const outputs = this.meta.watchMode ? [input.output || []].flat() : [];
      for (const { dir, file } of outputs) {
        let output = path.resolve(dir || file || "");
        while (!OUTPUT_PATHS.has(output)) {
          OUTPUT_PATHS.add(output);
          output = path.dirname(output);
        }
      }

      // Here, as other plugins may resolve or load modules from their `buildStart`.
      if (!opts.marko.compiler) {
        await opts.createCompiler(this.meta.watchMode);
      } else {
        // While watching too: Rollup reports a file saved during one build after
        // the builds that follow it, which then would not run again.
        markStale(opts.marko, await opts.marko.compiler.project.revalidate());
      }
    },

    /**
     * Handles resolving our custom `marko-` prefix for entrypoints, as well
     * as our virtual files.
     */
    async resolveId(importee, importer, importOpts) {
      // A resolve nested in our own, as node-resolve's of the path it found: `skipSelf`
      // skips us only for the same source and importer, but `custom` is passed on.
      if (importOpts.custom?.isMarko) return null;

      const meta =
        importer &&
        (isMarkoFile(importer) || opts.marko.core.isVirtualFile(importer))
          ? this.getModuleInfo(importer)?.meta
          : undefined;
      const effects = meta?.markoEffects as readonly string[] | undefined;
      const keep = !!effects?.includes(importee);
      const rawImporter = importer;
      const importerPrefixMatch = importer && PREFIX_REG.exec(importer);
      const importeePrefixMatch = PREFIX_REG.exec(importee);
      let importeePrefix = "";

      if (importerPrefixMatch) {
        importer = importer!.slice(importerPrefixMatch[0].length);
      }

      if (importeePrefixMatch) {
        importeePrefix = importeePrefixMatch[0];
        importee = importee.slice(importeePrefix.length);
      }

      const virtual = opts.marko.core.resolveVirtualFile(importee, importer);
      if (virtual && rawImporter) {
        // Rollup caches this resolution with its importer. Nested imports
        // inherit the template transform that produced the entire batch.
        const producer = meta?.markoProducer ?? rawImporter;
        return {
          id: virtual.id,
          moduleSideEffects: keep || undefined,
          meta: { markoProducer: producer },
        };
      }

      if (importeePrefixMatch || importerPrefixMatch || keep) {
        const resolved = await this.resolve(importee, importer, {
          ...importOpts,
          custom: { isMarko: true },
        });

        if (resolved) {
          // The commonjs plugin loads a module as it resolves it, after which
          // Rollup ignores the option returned here.
          const loaded = keep && this.getModuleInfo(resolved.id);
          if (loaded && !loaded.moduleSideEffects) {
            loaded.moduleSideEffects = true;
          }

          return {
            ...resolved,
            id: importeePrefix + resolved.id,
            moduleSideEffects: resolved.moduleSideEffects || keep,
          };
        }
      }

      return null;
    },

    /**
     * Handles loading virtual files, and also ensures any `marko-` prefixed
     * modules get loaded as normal.
     */
    load(id) {
      if (opts.marko.core.isVirtualFile(id)) {
        const producer = this.getModuleInfo(id)?.meta.markoProducer as string;
        const marko = (producer && this.getModuleInfo(producer)?.meta.marko) as
          | MarkoMeta
          | undefined;
        const file = marko?.files.find((file) => file.id === id);
        if (!file) this.error(`@marko/rollup: missing generated file ${id}`);
        return {
          code: file.code,
          map: file.map,
          meta: { markoEffects: file.sideEffectImports },
        };
      }

      const prefixMatch = PREFIX_REG.exec(id);

      if (prefixMatch) {
        return fs.promises.readFile(id.slice(prefixMatch[0].length), "utf-8");
      }

      return null;
    },

    shouldTransformCachedModule({ id, meta }) {
      const marko = meta.marko as MarkoMeta | undefined;
      const staleAt = opts.marko.stale.get(toTemplateFile(id));
      return (marko && staleAt && staleAt > marko.at) || null;
    },

    async watchChange(id) {
      opts.folders.reported(id);
      // So the templates that read it, and the files they extracted, are made again.
      markStale(opts.marko, await opts.marko.compiler.project.invalidate(id));
    },

    closeWatcher() {
      opts.folders.close();
    },
  } satisfies Omit<rollup.Plugin, "name">);

// Each config has its own cache of modules, but only the first to report a change is
// told what it affects. By time, the others know which of their modules came before it.
function markStale(marko: Marko, files: readonly string[]) {
  const at = nextTime();
  for (const file of files) marko.stale.set(file, at);
}

// The time, but always later than the last one given: a clock may be set back.
let lastTime = 0;
function nextTime() {
  return (lastTime = Math.max(Date.now(), lastTime + 1));
}

// Expose a linked browser/server plugin instance by default.
export default create();

/**
 * Not likely to be needed, but this would allow you to have multiple independent isomorphic applications
 * built in the same process.
 */
export function create(): {
  server(opts?: ServerOptions): rollup.Plugin;
  browser(opts?: BrowserOptions): rollup.Plugin;
} {
  // The channel is used when this linked browser/server plugin
  // has both the server and browser in use. It is used to communicate
  // between the server compiler and browser compilers.
  // Primarily the server tells the browser compilers what the Marko entries are,
  // and the browser compilers tell the server what assets were generated.
  const bundlesPerWriter: unknown[][] = [];
  let wroteEmptyManifest = false;
  const channel = {
    isActive: false,
    isWatchMode: false,
    getBundleWriter() {
      const bundles: unknown[] = [PENDING_MARKER];
      let outputIds: string[] | undefined;
      let writtenBundles: number;
      bundlesPerWriter.push(bundles);
      return {
        async init(options: rollup.RollupOptions) {
          const outputs =
            options.output &&
            (Array.isArray(options.output) ? options.output : [options.output]);
          if (outputs) {
            outputIds = outputs.map(getOutputId);
            bundles.length = outputs.length;
          } else {
            bundles.length = 1;
          }

          writtenBundles = 0;

          for (let i = bundles.length; i--; ) {
            bundles[i] = PENDING_MARKER;
          }

          if (channel.isWatchMode && !wroteEmptyManifest) {
            // By writing an empty manifest when we start, we signal to the bundled server
            // that assets are pending for the browser compiler.
            wroteEmptyManifest = true;
            await fs.promises.writeFile(await getManifestFile(channel), "");
          }
        },
        async write(outputOptions, bundle) {
          bundles[
            outputIds ? outputIds.indexOf(getOutputId(outputOptions)) : 0
          ] = bundle;
          if (++writtenBundles === bundles.length) {
            // This compiler is done, lets check the others.
            for (const curBundles of bundlesPerWriter) {
              if (curBundles === bundles) {
                continue;
              }

              for (const curBundle of curBundles) {
                if (curBundle === PENDING_MARKER) {
                  return;
                }
              }
            }

            // ready to write manifest!
            const manifest: unknown[] = [];
            for (const curBundles of bundlesPerWriter) {
              for (const curBundle of curBundles) {
                manifest.push(curBundle);
              }
            }

            if (channel.isWatchMode) {
              // In watch mode the manifest is written to a temp file
              // which is then automatically watched via the `rollup-watch.marko` tag.
              wroteEmptyManifest = false;
              await fs.promises.writeFile(
                await getManifestFile(channel),
                JSON.stringify(manifest, null, 2)
              );
            } else {
              // Otherwise we find which rollup chunks reference the <rollup> tag
              // and inline the manifest at the bottom.
              const manifestCode = `;var __MARKO_MANIFEST__=${JSON.stringify(
                manifest
              )};\n`;
              const writes: Promise<unknown>[] = [];

              while (channel.chunksNeedingManifest.length) {
                const { dir, chunk, isWrite } =
                  channel.chunksNeedingManifest.pop()!;
                chunk.code += manifestCode;

                if (isWrite) {
                  writes.push(
                    fs.promises.appendFile(
                      path.join(dir, chunk.fileName),
                      manifestCode
                    )
                  );
                }
              }

              await Promise.all(writes);
            }
          }
        },
      };
    },
  } as Channel;
  const plugins: InternalOptions[] = [];
  let usingServer = false;
  let usingBrowser = false;
  const addPlugin = (opts?: BaseOptions) => {
    const plugin: InternalOptions = normalizeOpts(channel, opts);
    plugins.push(plugin);

    if (usingServer && usingBrowser) {
      // One may have started to build before it was linked.
      const { marko } =
        plugins.find((linked) => linked.marko.compiler) || plugin;
      for (const linked of plugins) {
        shareOptions(marko, linked.marko.options);
        linked.marko = marko;
      }

      if (!channel.isActive) {
        channel.isActive = true;
        channel.chunksNeedingManifest = [];
        channel.tempDir = fs.promises.mkdtemp(
          path.join(os.tmpdir(), "marko-rollup-")
        );
      }
    }

    return plugin;
  };

  return {
    /**
     * Create a Marko plugin for compiling server side Marko templates.
     */
    server(opts?: ServerOptions) {
      if (usingServer) {
        throw new Error(
          "@marko/rollup: You can only create one server compiler per linked instance. You must use the create() API otherwise."
        );
      }

      usingServer = true;
      return serverPlugin(addPlugin(opts));
    },
    /**
     * Create a Marko plugin for compiling client side Marko templates.
     */
    browser(opts?: BrowserOptions) {
      usingBrowser = true;
      const plugin = addPlugin(opts);
      plugin.serialize = opts?.serialize;
      return browserPlugin(plugin);
    },
  };
}

function createMarko(options: BaseOptions) {
  return { options, stale: new Map<string, number>() } as Marko;
}

function shareOptions(marko: Marko, opts: BaseOptions) {
  for (const key of ["runtimeId", "translator", "compiler"] as const) {
    const value = opts[key];
    if (value === undefined) continue;
    if (
      (marko.compiler || marko.options[key] !== undefined) &&
      marko.options[key] !== value
    ) {
      throw new Error(
        `@marko/rollup: linked builds must use the same "${key}".`
      );
    }
    marko.options[key] = value;
  }
}

function serverPlugin(opts: InternalOptions): rollup.Plugin {
  const { channel } = opts;
  const common = commonPlugin(opts);
  const serverEntries: { [x: string]: string } = {};
  let hasNewServerEntries = true;
  return {
    ...common,
    name: "marko/server",
    buildStart() {
      channel.isWatchMode = this.meta.watchMode;
      opts.watchInstall(this);
    },
    async resolveId(importee, importer, importOpts) {
      // Besides what the common plugin is doing,
      // this code looks for `.marko` files that are imported from non `.marko` files.
      // That heuristic is what we use to tell which `marko` files to request assets for.
      // This code prefixes those `.marko` files with a marker to know that assets are needed.
      return common.resolveId.call(
        this,
        (channel.isActive &&
        importer &&
        isMarkoFile(importee) &&
        !isMarkoFile(importer) &&
        !opts.marko.core.isVirtualFile(importer)
          ? SERVER_ENTRY_PREFIX
          : "") + importee,
        importer,
        importOpts
      );
    },
    async load(id) {
      if (channel.isActive) {
        if (id.startsWith(SERVER_ENTRY_PREFIX)) {
          // This code is looking for the markers added from the resolver above.
          // It then returns a wrapper template that tells the <rollup> tag what
          // entry point we are rendering.
          //
          // We also keep track of all of the Marko entry files here to tell
          // the browser compilers what to bundle.
          const fileName = id.slice(SERVER_ENTRY_PREFIX.length);
          const entryId = toEntryId(fileName);
          hasNewServerEntries ||= serverEntries[entryId] !== fileName;
          serverEntries[entryId] = fileName;
          return getServerEntryTemplate({
            entryId,
            runtimeId: opts.marko.options.runtimeId,
            templatePath: `./${path.basename(id)}`,
            tagsAPI: isTagsOnly(
              opts.marko.compiler.project,
              path.dirname(fileName)
            ),
            manifestPath:
              this.meta.watchMode && (await getManifestFile(channel)),
          });
        }
      }

      return common.load.call(this, id);
    },
    async transform(source, id) {
      if (!isMarkoFile(id)) {
        return null;
      }

      return opts.compile(this, id, { source, output: "html" });
    },

    async generateBundle(outputOptions, bundle, isWrite) {
      if (channel.isActive) {
        const dir = outputOptions.dir
          ? path.resolve(outputOptions.dir)
          : path.resolve(outputOptions.file!, "..");
        let hasRollupTag = false;

        // Here we are looking for any chunk which included the `<rollup>` tag.
        for (const fileName in bundle) {
          const chunk = bundle[fileName];
          if (chunk.type === "chunk" && opts.marko.rollupTag in chunk.modules) {
            if (!this.meta.watchMode) {
              // When in build mode, we keep track of the chunks referencing the rollup tag
              // in order to inject the asset manifest later.
              channel.chunksNeedingManifest.push({ dir, chunk, isWrite });
            }

            hasRollupTag = true;
          }
        }

        if (!hasRollupTag) {
          this.warn(
            "The <rollup> tag was not discovered when bundling the server. This means no client side assets will be served to the browser."
          );
        }

        // While watching, a page may no longer be imported, and its file deleted.
        const modules = new Set(this.getModuleIds());
        for (const entryId in serverEntries) {
          if (!modules.has(SERVER_ENTRY_PREFIX + serverEntries[entryId])) {
            delete serverEntries[entryId];
            hasNewServerEntries = true;
          }
        }

        if (hasNewServerEntries) {
          hasNewServerEntries = false;
          // We write out all discovered server entries to a temp file
          // which is read by the browser compilers.
          await fs.promises.writeFile(
            await getServerEntriesFile(channel),
            JSON.stringify(serverEntries)
          );
        }
      }
    },
  };
}

function browserPlugin(opts: InternalOptions): rollup.Plugin {
  const { channel, serialize = defaultSerialize } = opts;
  const common = commonPlugin(opts);
  const writer = channel.getBundleWriter();
  let currentServerEntries: { [x: string]: string };
  let serverEntriesFile: string;

  return {
    ...common,
    name: "marko/browser",
    async options(inputOptions) {
      await common.options.call(this, inputOptions);
      // This communicates back with the server compiler (if one exists)
      // to tell it that compiling assets for this browser compiler has started.
      if (channel.isActive) {
        writer.init(inputOptions);

        // Here we load the temp file (created by the server compiler) with the
        // list of Marko files that need to be bundled.
        serverEntriesFile = await getServerEntriesFile(channel);
        // While watching, Rollup builds again once a file listed on the error changes.
        const serverError = (message: string) =>
          Object.assign(new Error(message), {
            watchFiles: [serverEntriesFile],
          });

        if (!isEmpty(inputOptions.input)) {
          throw new Error(
            `Setting the "input" option when using both marko.browser() and marko.server() plugins is not supported.`
          );
        }

        try {
          inputOptions.input = currentServerEntries = JSON.parse(
            await fs.promises.readFile(serverEntriesFile, "utf-8")
          );
        } catch (err) {
          throw serverError(
            `The "server" rollup config must be ran before the "browser" rollup config, and after both plugins are created.`
          );
        }

        if (isEmpty(inputOptions.input)) {
          throw serverError(
            "No Marko files were found when compiling the server."
          );
        }
      }

      return inputOptions;
    },
    onLog(level, log) {
      // A server entry with nothing to run in the browser makes an empty chunk.
      if (
        currentServerEntries &&
        log.code === "EMPTY_BUNDLE" &&
        currentServerEntries[log.names![0]]
      ) {
        return false;
      }
    },
    buildStart() {
      if (channel.isActive) this.addWatchFile(serverEntriesFile);
      opts.watchInstall(this);
    },
    resolveId(importee, importer, importOpts) {
      // Besides what the common plugin is doing,
      // this code checks for `.marko` files which are the imported directly
      // as the rollup `input` option. These top level Marko files are compiled
      // to include only the necessary code to "hydrate" the component in the browser.
      // This code prefixes those `.marko` files with a marker to know to treat it differently.
      return common.resolveId.call(
        this,
        (!importer && isMarkoFile(importee) ? BROWSER_ENTRY_PREFIX : "") +
          importee,
        importer,
        importOpts
      );
    },
    async transform(source, id) {
      if (!isMarkoFile(id)) {
        return null;
      }

      return opts.compile(
        this,
        id,
        id.startsWith(BROWSER_ENTRY_PREFIX)
          ? { source, entry: "client" }
          : { source, output: "dom" }
      );
    },
    async generateBundle(outputOptions, bundle, isWrite) {
      if (channel.isActive && !isWrite) {
        // This communicates back with the server compiler
        // to tell it that the assets for this browser compiler has completed.
        await writer.write(outputOptions, serialize(Object.values(bundle)));
      }
    },
    async writeBundle(outputOptions, bundle) {
      if (channel.isActive) {
        // We prefer to do this in write mode since we want to wait until all
        // plugins have run.
        await writer.write(outputOptions, serialize(Object.values(bundle)));
      }
    },
  };
}

function normalizeOpts(channel: Channel, opts: BaseOptions = {}) {
  if ("babelConfig" in opts) {
    throw new Error(
      '@marko/rollup: the "babelConfig" option is no longer supported, since @marko/compiler/core takes no Babel options.'
    );
  }

  const { runtimeId, translator, compiler } = opts;
  const normalized = {
    channel,
    marko: createMarko({ runtimeId, translator, compiler }),
    async createCompiler(watchMode: boolean) {
      const { marko } = normalized;
      const { options } = marko;
      const id = options.compiler || "@marko/compiler";
      const [core, project]: [typeof Core, typeof Project] = await Promise.all([
        import(`${id}/core`),
        import(`${id}/project`),
      ]);
      const { translator, runtimeId } = options;
      // Here we inject either the watchMode rollup tag, or the build one.
      const template = path.resolve(
        import.meta.dirname,
        "../runtime",
        isTagsOnly(new project.Project({ translator }), process.cwd())
          ? "tags"
          : "class",
        watchMode ? "rollup-watch.marko" : "rollup.marko"
      );
      marko.core = core;
      marko.rollupTag = template;
      marko.compiler ??= new core.Compiler({
        translator,
        runtimeId,
        sourceMaps: true,
        taglibs: [
          [path.join(template, "../marko.json"), { "<rollup>": { template } }],
        ],
      });
      marko.installFiles = project.getInstallStatePaths(
        marko.compiler.project.root
      );
    },
    folders: createFolderWatcher(),
    watchInstall(ctx: rollup.PluginContext) {
      for (const file of normalized.marko.installFiles) ctx.addWatchFile(file);
      if (ctx.meta.watchMode) ctx.addWatchFile(normalized.folders.file());
    },
    /**
     * Compiles a module's template, watching what it read, so that a change (or a
     * failed compile's fix) builds it again.
     */
    async compile(
      ctx: rollup.TransformPluginContext,
      id: string,
      options: Core.CompileOptions
    ) {
      const { compiler, core } = normalized.marko;
      const watch = (dependencies: Core.Dependencies) =>
        core.forEachDependency(dependencies, (dependency, kind) => {
          if (kind !== "directory") ctx.addWatchFile(dependency);
          else if (ctx.meta.watchMode) {
            normalized.folders.watch(dependency, ctx.warn);
          }
        });

      const at = nextTime();
      try {
        const { code, map, api, dependencies, files, sideEffectImports } =
          await compiler.compile(toTemplateFile(id), options);
        watch(dependencies);
        return {
          code,
          map,
          // In the browser, a page reaches the styles and scripts of its tags api
          // tags only by importing them.
          moduleSideEffects:
            (options.output === "dom" && api === "tags") || undefined,
          meta: { marko: { at, files }, markoEffects: sideEffectImports },
        };
      } catch (err) {
        // Rollup caches no failed module, so any change it read builds it again.
        if (err instanceof core.CompileError && err.dependencies) {
          watch(err.dependencies);
        }

        throw err;
      }
    },
  };

  return normalized;
}

/**
 * Watches the names in the folders that templates find tags and styles in. Rollup
 * would watch everything under them, its own output included, and once a folder is
 * no longer given to it, miss edits to other files there. It is given a file that
 * changes with those names instead.
 */
function createFolderWatcher() {
  const watchers = new Map<string, fs.FSWatcher | undefined>();
  let changed: string | undefined;
  let retry: NodeJS.Timeout | undefined;

  // Writes until Rollup sees it, as it only watches the file once a build ends. Less
  // and less often, as a `watch.include` option may keep it from watching the file.
  function report(delay = 100) {
    clearTimeout(retry);
    fs.writeFileSync(changed!, `${Date.now()}`);
    retry = setTimeout(report, delay, Math.min(delay * 2, 60_000)).unref();
  }

  function watch(folder: string, warn: Warn, known?: string) {
    // A build may still be compiling when its watcher closes.
    if (!changed || watchers.has(folder)) return;
    let names: string | undefined;
    try {
      const watcher = fs.watch(folder, { persistent: false });
      // It ends with its folder, which may have been replaced, so open another.
      const next = () => {
        watcher.close();
        watchers.delete(folder);
        watch(folder, warn, names);
      };
      watcher.on("change", next).on("error", next);
      watchers.set(folder, watcher);
      names = fs
        .readdirSync(folder)
        .filter((name) => !OUTPUT_PATHS.has(path.join(folder, name)))
        .sort()
        .join();
    } catch (err) {
      // Once gone, templates that look for the folder have Rollup watch for it.
      if (fs.existsSync(folder)) {
        watchers.set(folder, undefined);
        warn(
          `Cannot watch "${folder}", so tags and styles added to it are only seen after a restart: ${
            (err as Error).message
          }`
        );
      }
    }
    if (known !== undefined && known !== names) {
      report();
    }
  }

  return {
    watch: (folder: string, warn: Warn) => watch(folder, warn),
    reported(file: string) {
      if (file === changed) clearTimeout(retry);
    },
    file() {
      if (!changed) {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "marko-rollup-"));
        fs.writeFileSync((changed = path.join(dir, "folders")), "0");
      }
      return changed;
    },
    close() {
      clearTimeout(retry);
      for (const watcher of watchers.values()) watcher?.close();
      watchers.clear();
      if (changed) fs.rmSync(path.dirname(changed), { recursive: true });
      changed = undefined;
    },
  };
}

function isMarkoFile(file: string) {
  return file.endsWith(".marko");
}

/**
 * The server entry wraps its template, and is compiled as a template of its own
 * beside it. Under the template's own name it would take the template's place in
 * the compiler's analysis, and so render it as itself.
 */
function toServerEntryFile(file: string) {
  return `${file.slice(0, -".marko".length)}.server-entry.marko`;
}

/** The template a module compiles: its id without a prefix, else a server entry's own. */
function toTemplateFile(id: string) {
  if (id.startsWith(SERVER_ENTRY_PREFIX)) {
    return toServerEntryFile(id.slice(SERVER_ENTRY_PREFIX.length));
  }

  const prefixMatch = PREFIX_REG.exec(id);
  return prefixMatch ? id.slice(prefixMatch[0].length) : id;
}

function toEntryId(filename: string) {
  const lastSepIndex = filename.lastIndexOf(path.sep);
  let name = filename.slice(
    lastSepIndex + 1,
    filename.indexOf(".", lastSepIndex)
  );

  if (name === "index" || name === "template") {
    name = filename.slice(
      filename.lastIndexOf(path.sep, lastSepIndex - 1) + 1,
      lastSepIndex
    );
  }

  return `${name}_${createHash("SHA1")
    .update(path.relative(process.cwd(), filename))
    .digest("base64")
    .replace(/[/+]/g, "-")
    .slice(0, 4)}`;
}

/**
 * Takes a rollup output bundle and filters out some properties
 * that would be too large or pointless to include in the final
 * manifest.
 */
function defaultSerialize(chunks: (rollup.OutputChunk | rollup.OutputAsset)[]) {
  return chunks.map((chunk) =>
    chunk.type === "asset"
      ? {
          type: "asset",
          fileName: chunk.fileName,
          size: getSize(chunk.source),
        }
      : {
          type: "chunk",
          fileName: chunk.fileName,
          name: chunk.name,
          imports: chunk.imports,
          isEntry: chunk.isEntry,
          dynamicImports: chunk.dynamicImports,
          isDynamicEntry: chunk.isDynamicEntry,
          referencedFiles: chunk.referencedFiles,
          isImplicitEntry: chunk.isImplicitEntry,
          implicitlyLoadedBefore: chunk.implicitlyLoadedBefore,
          size: getSize(chunk.code),
        }
  );
}

async function getServerEntriesFile(channel: Channel) {
  return path.join(await channel.tempDir, "entries.json");
}

async function getManifestFile(channel: Channel) {
  return path.join(await channel.tempDir, "manifest.json");
}

function getSize(source: string | Uint8Array) {
  return (
    (typeof source === "string"
      ? Buffer.byteLength(source.replace(/^\s+$/m, ""))
      : source.byteLength) || 0
  );
}

function getOutputId(outputOptions: rollup.OutputOptions) {
  return (outputOptions.dir || outputOptions.file) as string;
}

function isEmpty(obj: unknown) {
  for (const _ in obj as Record<string, unknown>) {
    return false;
  }

  return true;
}

// Whether templates in `dir` are always of the tags api, as Marko 6's are.
function isTagsOnly(project: Project.Project, dir: string) {
  return project.lookup(dir).forceAPI === "tags";
}

function getServerEntryTemplate(opts: {
  runtimeId?: string | null;
  manifestPath: string | false;
  templatePath: string;
  entryId: string;
  tagsAPI: boolean;
}): string {
  const template = JSON.stringify(opts.templatePath);
  let setGlobals = `($global.__rollupEntries ||= []).push(${JSON.stringify(
    opts.entryId
  )});`;

  if (opts.runtimeId) {
    setGlobals += `\n  $global.runtimeId = ${JSON.stringify(opts.runtimeId)};`;
  }

  if (opts.manifestPath) {
    setGlobals += `\n  $global.__rollupManifest = ${JSON.stringify(
      opts.manifestPath
    )};`;
  }

  return `import template from ${template};
export * from ${template};
static function setGlobals($global) {
  ${setGlobals}
}
${
  opts.tagsAPI
    ? `<const/_=setGlobals($global)/>
<\${template} ...input/>`
    : `$ setGlobals(out.global);
<\${template} ...input/>
<init-components/>
<await-reorderer/>`
}
`;
}
