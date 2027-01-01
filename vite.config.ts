import { defineConfig, type Plugin } from "vite";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function sampleSnapshotPlugin(): Plugin {
  const samplePath = resolve("sample-snapshot.json");
  const serveSample = (
    req: { url?: string },
    res: { setHeader: (k: string, v: string) => void; end: (body: string) => void },
    next: () => void,
  ) => {
    const path = req.url?.split("?")[0];
    if (path === "/snapshot.json" || path === "/sample-snapshot.json") {
      res.setHeader("Content-Type", "application/json");
      res.end(readFileSync(samplePath, "utf8"));
      return;
    }
    next();
  };

  return {
    name: "duo-hub-sample-snapshot",
    configureServer(server) {
      server.middlewares.use(serveSample);
    },
    configurePreviewServer(server) {
      server.middlewares.use(serveSample);
    },
  };
}

export default defineConfig({
  plugins: [sampleSnapshotPlugin()],
  publicDir: "public",
  build: {
    target: "es2022",
    assetsInlineLimit: 0,
  },
  server: {
    port: 5173,
  },
  preview: {
    port: 4173,
  },
});
