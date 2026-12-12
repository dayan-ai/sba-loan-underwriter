import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Unit tests for the UI's pure logic (src/**/*.test.ts). Node environment:
// nothing under test needs a DOM.
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
