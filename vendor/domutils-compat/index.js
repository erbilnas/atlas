// Remove this shim once cheerio / css-select stop relying on domutils.isTag under domutils@4.
export * from "domutils-v4";
export { isTag } from "domhandler";
