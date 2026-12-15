/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest/presets/default-esm',
  // WHY: CLI evaluation runners are exercised by pnpm eval:* scripts and would
  // otherwise dominate global coverage with process/git side effects. The pure
  // scoring modules under src/evaluation remain in the coverage gate.
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/evaluation/run-*-evaluation.ts',
  ],
  // Floors sit about one point under the coverage measured when they were
  // set (DEVELOPER.md, Coverage). Jest checks ./src/utils/ on its own files
  // and leaves them out of global, so global is the rest of src.
  coverageThreshold: {
    global: { statements: 92, branches: 82, functions: 94, lines: 93 },
    './src/utils/': { statements: 93, branches: 88, functions: 97, lines: 95 },
  },
  // Jest's default reporters, except that the text table lists only files
  // under 100% and a summary follows it.
  coverageReporters: [
    'clover',
    'json',
    'lcov',
    ['text', { skipFull: true }],
    'text-summary',
  ],
  testEnvironment: 'node',
  // src is a root too, so a source file that no test imports is reported at
  // 0% instead of being left out of coverage.
  roots: ['<rootDir>/tests', '<rootDir>/src'],
  testMatch: ['**/*.test.ts'],
  transform: {
    '^.+\\.(ts|tsx)$': [
      'ts-jest',
      { useESM: true, tsconfig: 'tsconfig.tests.json' },
    ],
  },
  moduleNameMapper: {
    // Map alias with .js extension back to TS sources
    '^@/(.*)\\.js$': '<rootDir>/src/$1.ts',
    '^@/(.*)\\.ts$': '<rootDir>/src/$1',
    '^@/(.*)$': '<rootDir>/src/$1',
    // Allow ESM-style relative imports with .js or .ts to resolve TS
    '^(\\.{1,2}/.*)\\.js$': '$1',
    '^(\\.{1,2}/.*)\\.ts$': '$1',
  },
  extensionsToTreatAsEsm: ['.ts'],
  verbose: false,
};
