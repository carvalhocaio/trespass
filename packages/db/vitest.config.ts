import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    passWithNoTests: true,
    coverage: {
      provider: "v8",
      include: ["src/index.ts"],
      exclude: ["src/schema/**", "**/migrations/**"],
      reporter: ["text", "html", "json-summary"],
    },
  },
});
