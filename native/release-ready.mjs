// Mirror the native client's pre-login handshake. Never send login data here.
import { readFileSync } from "node:fs";

export async function checkReleaseReady(request = fetch) {
  const origin = "https://bm.lenlu.me";
  const source = readFileSync(new URL("./main.cpp", import.meta.url), "utf8");
  if (!source.replaceAll("\r", "").includes('#else\nconst QString origin = "' + origin + '";'))
    throw new Error("Confirm the release origin matches the native client.");
  const response = await request(origin + "/api/native/ready", {
    headers: { "X-BM-Client": "native", Accept: "application/json" },
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  if (response.status === 409)
    throw new Error("The OGD owner must create the first BM workspace in Owner tools → Desktop licenses → Lenlu BM before publishing.");
  if (response.status !== 200)
    throw new Error("Native sign-in unavailable (HTTP " + response.status + "). Check the workspace directory before publishing.");
  const status = await response.json();
  if (status?.storage !== "sheets" || status?.schema !== 1)
    throw new Error("Incompatible native workspace storage or schema.");
}

if (import.meta.main) {
  try {
    await checkReleaseReady();
    console.log("Native workspace readiness passed. Verify real sign-in separately.");
  } catch (error) {
    console.error("Publication stopped.", error.message);
    process.exitCode = 1;
  }
}
