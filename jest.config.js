export default {
  testEnvironment: "node",
  testTimeout: 30000,
  testMatch: ["<rootDir>/src/__tests__/*.ts"],
  transform: { "\\.(?:ts|mjs)$": "<rootDir>/jest.transform.js" },
  transformIgnorePatterns: ["/node_modules/(?!.*\\.mjs$)"],
};
