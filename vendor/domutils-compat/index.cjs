const domutils = require("domutils-v4");
const { isTag } = require("domhandler");

module.exports = { ...domutils, isTag };
