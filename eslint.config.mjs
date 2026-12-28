import js from '@eslint/js';
import globals from 'globals';

// Extension sources run as browser/service-worker modules or classic content
// scripts; tests, scripts and config run in Node.
export default [
  { ignores: ['.worktrees/**', '.claude/**', 'node_modules/**', 'dist/**', 'legacy-extension-source/**', 'design/stitch/**', 'test-results/**', 'playwright-report/**'] },
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.serviceworker, chrome: 'readonly' },
    },
    rules: {
      'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }],
      'no-var': 'error',
      eqeqeq: ['error', 'always', { null: 'ignore' }],
    },
  },
  {
    files: ['content.js', 'page-tracker.js', 'overlay-design.js', 'dither-engine.js', 'intervention-overlay.js', 'checkin-prompt.js'],
    languageOptions: { sourceType: 'script' },
  },
  {
    // OpenPencil evaluates this file as the body of an async function, so it is linted as one.
    files: ['design/tools/build_full_fig.js'],
    processor: {
      meta: { name: 'async-function-body' },
      preprocess: (code) => [`(async () => {\n${code}\n})();\n`],
      postprocess: ([messages]) => messages.map((message) => ({
        ...message,
        line: message.line - 1,
        ...(message.endLine ? { endLine: message.endLine - 1 } : {}),
      })),
    },
    languageOptions: { globals: { figma: 'readonly', __DATA__: 'readonly' } },
  },
  {
    files: ['tests/**/*.mjs', 'scripts/**/*.mjs', 'design/preview/*.mjs', '*.mjs'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    files: ['*.cjs'],
    languageOptions: { sourceType: 'commonjs', globals: { ...globals.node } },
  },
];
