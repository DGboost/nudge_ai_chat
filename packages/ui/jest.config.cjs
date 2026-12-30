/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: "jsdom",
  roots: ["<rootDir>/tests"],
  testMatch: ["**/*.test.{ts,tsx,js,jsx}"],
  setupFiles: ["<rootDir>/tests/setupJest.cjs"],
  moduleFileExtensions: ["ts", "tsx", "js", "jsx", "json"],
  transform: {
    "^.+\\.tsx?$": [
      "ts-jest",
      {
        tsconfig: {
          jsx: "react-jsx",
          esModuleInterop: true,
          allowSyntheticDefaultImports: true,
          module: "commonjs",
          target: "ES2022",
          strict: false,
          isolatedModules: true,
        },
      },
    ],
  },
  moduleNameMapper: {
    "\\.css$": "<rootDir>/tests/styleMock.cjs",
    "^react-markdown$": "<rootDir>/tests/reactMarkdownMock.cjs",
    "^remark-gfm$": "<rootDir>/tests/remarkGfmMock.cjs",
  },
};
