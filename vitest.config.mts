import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";

// Unit tests: pure logic, no database.
export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    environment: "node",
    setupFiles: ["./vitest.setup.ts"],
    include: ["tests/unit/**/*.test.ts"],
    // The admin's components import stylesheets, which Node cannot load.
    server: { deps: { inline: [/@payloadcms/, "react-image-crop"] } },
  },
});
