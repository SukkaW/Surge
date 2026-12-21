'use strict';

module.exports = require('eslint-config-sukka').sukka({
  ignores: {
    customGlobs: [
      '**/*.conf',
      '**/*.txt'
    ]
  },
  js: {
    disableNoConsoleInCLI: ['Build/**', '.github/actions/**']
  },
  node: true,
  ts: true,
  yaml: false
}, {
  files: ['Build/**', 'Source/**', 'Mock/**'],
  rules: {
    'sukka/unicorn/filename-case': 'off',
    'sukka/prefer-foxts-noop': 'off'
  }
});
