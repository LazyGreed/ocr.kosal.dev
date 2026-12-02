import { defineConfig, configDefaults } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    maxWorkers: 4,
    exclude: [...configDefaults.exclude, "tests/e2e/**"],
  },
});
