process.env.ASTRO_NODE_AUTOSTART = "disabled";

import http from "node:http";
import https from "node:https";
import { wrapHandler } from "./src/lib/node-security-headers.mjs";

function wrapCreateServer(module) {
  const createServer = module.createServer;
  module.createServer = (...args) => {
    const listenerIndex = typeof args[0] === "function" ? 0 : 1;
    if (typeof args[listenerIndex] === "function") {
      args[listenerIndex] = wrapHandler(args[listenerIndex]);
    }
    return createServer.apply(module, args);
  };
}

wrapCreateServer(http);
wrapCreateServer(https);

const { startServer } = await import("./dist/server/entry.mjs");
const started = startServer();
globalThis.__atlasHttpServer = started.server.server;
started.done.catch((error) => {
  console.error(error);
  process.exit(1);
});
