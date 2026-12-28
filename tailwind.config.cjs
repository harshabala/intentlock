// The theme is the design's own config, used as it is, so the shipped styles cannot drift from it.
// That file sets globalThis.tailwind.config; it has no usable export when loaded as an ES module.
require('./design/stitch/tailwind.config.js');

const design = globalThis.tailwind.config;
if (!design?.theme?.extend?.colors?.signal) throw new Error('design/stitch/tailwind.config.js did not load');

module.exports = {
  ...design,
  content: ['./*.html', './views/*.html', './views/*.js', './*.js'],
  plugins: [require('@tailwindcss/forms'), require('@tailwindcss/container-queries')],
};
