process.env.ASTRO_NODE_AUTOSTART = "disabled";

import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { wrapHandler } from "./src/lib/node-security-headers.mjs";

const { handler } = await import("./dist/server/entry.mjs");

const port = process.env.PORT ? Number(process.env.PORT) : 3000;
const host = process.env.HOST ?? "0.0.0.0";
const listener = wrapHandler(handler);

const server =
  process.env.SERVER_CERT_PATH && process.env.SERVER_KEY_PATH
    ? https.createServer(
        {
          key: fs.readFileSync(process.env.SERVER_KEY_PATH),
          cert: fs.readFileSync(process.env.SERVER_CERT_PATH),
        },
        listener,
      )
    : http.createServer(listener);

server.listen(port, host);
