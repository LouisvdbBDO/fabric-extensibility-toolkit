/**
 * jest.config.js
 * --------------
 * Jest configuration for the ITGC Analysis Launcher tests.
 *
 * - Uses ts-jest for TypeScript transformation.
 * - jsdom environment for React component tests.
 * - Module name mapper handles SCSS imports (no crash on import).
 * - Coverage collected from the ItgcAnalysisLauncher item folder.
 */

/** @type {import('jest').Config} */
module.exports = {
  // Display name shown in test output header.
  displayName: "ITGC Analysis Launcher",

  // Use ts-jest to transpile TypeScript on the fly.
  preset: "ts-jest",

  // jsdom simulates a browser DOM for React / Fluent UI tests.
  testEnvironment: "jsdom",

  // Where to find test files.
  roots: ["<rootDir>/app"],

  // Match test files using the standard Jest convention.
  testMatch: [
    "**/__tests__/**/*.test.{ts,tsx}",
    "**/*.spec.{ts,tsx}",
  ],

  // Module name mappings: stub out non-JS assets.
  moduleNameMapper: {
    // SCSS / CSS imports are stubbed to an empty module.
    "\\.(scss|css|less)$": "<rootDir>/__mocks__/styleMock.js",
    // Image / SVG assets.
    "\\.(png|svg|jpg|gif)$": "<rootDir>/__mocks__/fileMock.js",
  },

  // Setup files that run after the test framework is installed.
  setupFilesAfterEnv: [],

  // Coverage settings.
  collectCoverageFrom: [
    "app/items/ItgcAnalysisLauncher/clients/**/*.{ts,tsx}",
    "!app/items/ItgcAnalysisLauncher/**/*.d.ts",
  ],

  coverageThreshold: {
    global: {
      statements: 80,
      branches: 65,
      functions: 80,
      lines: 80,
    },
  },

  // Transform options for ts-jest.
  transform: {
    "^.+\\.tsx?$": [
      "ts-jest",
      {
        tsconfig: "<rootDir>/tsconfig.json",
        // Disable type-checking during tests for speed; use tsc for type safety.
        diagnostics: false,
      },
    ],
  },
};
