import path from "node:path";
import tsconfigPaths from "vite-tsconfig-paths";
import { defineConfig } from "vitest/config";

// The ui project runs auth's tests against the REAL core primitives: the
// facade test setup imports the core expose's source, so the core ui
// tsconfig resolves its `@/*` imports while auth's own files (facade,
// domain components, libs) resolve from auth's tsconfig. Per-project
// tsconfig-paths keeps both roots coexisting (per-file matching); the
// regex alias entries pin auth-only files ahead of the core catch-all.
const authUiAliasEntries = [
  {
    find: /^@\/ui$/,
    replacement: path.resolve(import.meta.dirname, "ui/src/ui.gen.ts"),
  },
  {
    find: /^@\/components\/ui\/info-row$/,
    replacement: path.resolve(import.meta.dirname, "ui/src/components/ui/info-row"),
  },
  {
    find: /^@\/components\/org\//,
    replacement: `${path.resolve(import.meta.dirname, "ui/src/components/org")}/`,
  },
  {
    find: /^@\/components\/ui\//,
    replacement: `${path.resolve(import.meta.dirname, "../../ui/src/components/ui")}/`,
  },
  {
    find: /^@\/hooks/,
    replacement: `${path.resolve(import.meta.dirname, "../../ui/src/hooks")}/`,
  },
  {
    find: /^@\/components$/,
    replacement: path.resolve(import.meta.dirname, "ui/src/components/index.ts"),
  },
  {
    find: /^@\/components\/auth-panel$/,
    replacement: path.resolve(import.meta.dirname, "ui/src/components/auth-panel"),
  },
  {
    find: /^@\/components\/data-table$/,
    replacement: path.resolve(import.meta.dirname, "ui/src/components/data-table"),
  },
  {
    find: /^@\/components\/error-detail$/,
    replacement: path.resolve(import.meta.dirname, "ui/src/components/error-detail"),
  },
  {
    find: /^@\/components\/near-detected-account$/,
    replacement: path.resolve(import.meta.dirname, "ui/src/components/near-detected-account"),
  },
  {
    find: /^@\/components\/step-progress$/,
    replacement: path.resolve(import.meta.dirname, "ui/src/components/step-progress"),
  },
  { find: /^@\/context$/, replacement: path.resolve(import.meta.dirname, "ui/src/context") },
  {
    find: /^@\/i18n\//,
    replacement: `${path.resolve(import.meta.dirname, "ui/src/i18n")}/`,
  },
  {
    find: /^@\/lib\//,
    replacement: `${path.resolve(import.meta.dirname, "ui/src/lib")}/`,
  },
  {
    find: /^@\/routes\//,
    replacement: `${path.resolve(import.meta.dirname, "ui/src/routes")}/`,
  },
  { find: /^@\//, replacement: `${path.resolve(import.meta.dirname, "ui/src")}/` },
];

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
        plugins: [
          tsconfigPaths({
            projects: [
              path.resolve(import.meta.dirname, "ui/tsconfig.json"),
              path.resolve(import.meta.dirname, "../../ui/tsconfig.json"),
            ],
          }),
        ],
        resolve: { alias: authUiAliasEntries },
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
