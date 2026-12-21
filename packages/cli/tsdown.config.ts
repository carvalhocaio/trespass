import { defineConfig } from "tsdown";

export default defineConfig({
  entry: { bin: "./src/bin.ts" },
  format: "esm",
  outDir: "./dist",
  clean: true,
  banner: { js: "#!/usr/bin/env node" },
  deps: {
    alwaysBundle: [/@trespass\/.*/],
  },
});
