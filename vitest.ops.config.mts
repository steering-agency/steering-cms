import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";

// Operations tests: migration processes against throwaway databases on the
// server named by OPS_DATABASE_URI. No .env file is read.
export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    environment: "node",
    include: ["tests/ops/**/*.ops.test.ts"],
    testTimeout: 180_000,
    hookTimeout: 180_000,
    fileParallelism: false,
  },
});
