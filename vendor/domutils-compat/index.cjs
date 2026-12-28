// Remove this shim once cheerio / css-select stop relying on domutils.isTag under domutils@4.
const domutils = require("domutils-v4");
const { isTag } = require("domhandler");

module.exports = { ...domutils, isTag };
