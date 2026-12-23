import fs from "fs";

let watcher;
let pendingManifest;

/** The assets of the last browser build, once it is done. */
export default function getLatestManifest(manifestPath) {
  if (!watcher) {
    watcher = fs.watch(manifestPath).on("change", () => {
      pendingManifest = undefined;
      getLatestManifest(manifestPath);
    });
  }

  const manifest = (pendingManifest ||= fs.promises
    .readFile(manifestPath, "utf-8")
    .then(JSON.parse)
    .catch(async () => {
      // Empty until a build is done, which may have been since this began to read.
      if (manifest === pendingManifest) {
        await new Promise((resolve) => watcher.once("change", resolve));
      }

      return getLatestManifest(manifestPath);
    }));
  return manifest;
}
