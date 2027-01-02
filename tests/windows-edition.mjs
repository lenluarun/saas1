// Keep the integration target, throwaway replica and test-only dependencies
// separate from the inspected desktop installer. No external login or payment.
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
const [fixture, edition, exe] = process.argv.slice(2);
const { MongoMemoryReplSet } = createRequire(resolve(fixture, "package.json"))("mongodb-memory-server-core");
const replica = await MongoMemoryReplSet.create({
  binary: { version: "8.0.12" },
  replSet: { count: 1, ip: "127.0.0.1", storageEngine: "wiredTiger" },
});
try {
  // The replica logs to pipes owned by this event loop. A synchronous wait
  // can fill them during index creation and block mongod on Windows.
  const child = spawn(process.execPath, ["--import", "tsx", "tests/edition-ui.ts", edition, exe], {
    stdio: "inherit", timeout: 480000, env: { ...process.env, MONGODB_TEST_URI: replica.getUri() }
  });
  const [code, signal] = await once(child, "close");
  if (child.killed) throw new Error(`Windows ${edition} UI test timed out after 8 minutes`);
  if (signal) throw new Error(`Windows ${edition} UI test stopped by ${signal}`);
  process.exitCode = code ?? 1;
} finally {
  await replica.stop();
}
