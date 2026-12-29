// The theme is the design's own config, used as it is, so the shipped styles cannot drift from it.
// That file is a plain script that sets globalThis.tailwind.config. Node counts it as an ES module, which older
// versions cannot require, so it is run as the script it is.
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInThisContext } = require('node:vm');

const source = join(__dirname, 'design/stitch/tailwind.config.js');
runInThisContext(readFileSync(source, 'utf8'), { filename: source });

const design = globalThis.tailwind.config;
if (!design?.theme?.extend?.colors?.signal) throw new Error('design/stitch/tailwind.config.js did not load');

module.exports = {
  ...design,
  content: ['./*.html', './views/*.html', './views/*.js', './*.js'],
  plugins: [require('@tailwindcss/forms'), require('@tailwindcss/container-queries')],
};
