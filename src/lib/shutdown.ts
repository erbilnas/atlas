import type { Server } from "node:http";
import { closeDb } from "../db";
import { isBuildOrTestRuntime, isSchedulerSyncRunning, stopDailyScheduler } from "./scheduler";

export const SHUTDOWN_TIMEOUT_MS = 8_000;
export const SHUTDOWN_FORCE_EXIT_MS = SHUTDOWN_TIMEOUT_MS + 1_000;

type AtlasGlobal = typeof globalThis & {
  __atlasHttpServer?: Server;
  __atlasShutdownRegistered?: boolean;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function shutdownAtlas(timeoutMs = SHUTDOWN_TIMEOUT_MS): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  stopDailyScheduler();
  const server = (globalThis as AtlasGlobal).__atlasHttpServer;
  if (server?.listening) {
    server.closeIdleConnections?.();
    await Promise.race([
      new Promise<void>((resolve) => server.close(() => resolve())),
      sleep(Math.max(0, deadline - Date.now())),
    ]);
    if (server.listening) server.closeAllConnections?.();
  }
  while (isSchedulerSyncRunning() && Date.now() < deadline) {
    await sleep(50);
  }
  closeDb();
}

export function registerGracefulShutdown(): void {
  if (process.env.VITEST || isBuildOrTestRuntime()) return;
  const atlasGlobal = globalThis as AtlasGlobal;
  if (atlasGlobal.__atlasShutdownRegistered) return;
  atlasGlobal.__atlasShutdownRegistered = true;

  const onSignal = () => {
    const force = setTimeout(() => process.exit(1), SHUTDOWN_FORCE_EXIT_MS);
    force.unref();
    void shutdownAtlas().then(
      () => {
        clearTimeout(force);
        process.exit(0);
      },
      () => process.exit(1),
    );
  };

  process.once("SIGTERM", onSignal);
  process.once("SIGINT", onSignal);
}
