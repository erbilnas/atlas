import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const dir = mkdtempSync(path.join(tmpdir(), "atlas-test-"));
process.env.ATLAS_DATA_DIR = dir;
process.env.ATLAS_SKIP_IMAGE_FETCH = "1";
process.env.SESSION_SECRET = "test-session-secret-value";
process.env.GITHUB_ADMIN_LOGIN = "erbilnas";
