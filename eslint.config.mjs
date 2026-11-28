// npm run lint. The page's code is plain ES modules for the browser; the
// server, the scripts and the tests run on Node.
import globals from 'globals';

const rules = { 'no-undef': 'error', 'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }] };
export default [
  { ignores: ['public/vs/**', 'public/xterm/**', 'public/pyright/**', 'public/types/**', 'node_modules/**'] },
  { files: ['public/js/**/*.js'], languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.browser } }, rules },
  { files: ['server/**/*.js', 'src/**/*.js', 'scripts/**/*.mjs', 'agent/**/*.mjs', 'test/**/*.mjs'], languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.node } }, rules },
  // sample app packages: a sandboxed frame with the SDK as the global `sdk`
  { files: ['examples/**/*.js'], languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.browser, sdk: 'readonly' } }, rules },
  { files: ['test/**/*.cjs'], languageOptions: { ecmaVersion: 2024, sourceType: 'commonjs', globals: { ...globals.node, ...globals.browser } }, rules },
];
