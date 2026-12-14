'use strict';

module.exports = require('eslint-config-sukka').sukka({
  node: true,
  ts: true,
  yaml: false
}, {
  ignores: ['dist/**', 'coverage/**', '.nyc_output/**']
});
