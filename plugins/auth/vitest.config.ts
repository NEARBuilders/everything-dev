import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "backend",
          include: ["tests/**/*.test.ts"],
          environment: "node",
          testTimeout: 20_000,
          hookTimeout: 20_000,
        },
      },
      {
        resolve: {
          alias: {
            "@/ui": path.resolve(import.meta.dirname, "ui/src/ui.gen.ts"),
            "@": path.resolve(import.meta.dirname, "ui/src"),
          },
        },
        test: {
          name: "ui",
          include: ["ui/src/**/*.test.ts", "ui/src/**/*.test.tsx"],
          environment: "jsdom",
          exclude: ["node_modules/**", "dist/**"],
          setupFiles: ["ui/src/test/facade-remote-setup.ts"],
        },
      },
    ],
  },
});
