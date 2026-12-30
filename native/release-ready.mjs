// Mirror the native client's pre-login handshake. Never send login data here.
import { readFileSync } from "node:fs";

export async function checkReleaseReady(request = fetch) {
  const origin = "https://bm.lenlu.me";
  const source = readFileSync(new URL("./main.cpp", import.meta.url), "utf8");
  if (!source.replaceAll("\r", "").includes('#else\nconst QString origin = "' + origin + '";'))
    throw new Error("Confirm the release origin matches the native client.");
  for (const edition of ["local", "cloud"]) {
    const response = await request(origin + "/api/native/ready", {
      headers: { "X-BM-Client": "native", "X-BM-Edition": edition, Accept: "application/json" },
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if (response.status === 409)
      throw new Error("The OGD owner must create the first BM workspace before publishing.");
    if (response.status !== 200)
      throw Object.assign(new Error("Native " + edition + " sign-in unavailable (HTTP " + response.status + "). Verify the directory and storage before publishing."), {status: response.status});
    const status = await response.json();
    if (status?.storage !== edition || status?.schema !== 1)
      throw new Error("Incompatible native " + edition + " workspace storage or schema.");
  }
}

// Hosted runners can be denied even when an operator device is allowed.
// A blocked hosted check is inconclusive. Never use it to authorize publication.
export async function checkHostedReadiness(request = fetch) {
  try {
    await checkReleaseReady(request);
    return true;
  } catch (error) {
    if (error?.status === 403) return false;
    throw error;
  }
}

if (import.meta.main) {
  try {
    await checkReleaseReady();
    console.log("Local and Cloud readiness passed. Verify real sign-in separately.");
  } catch (error) {
    console.error("Publication stopped.", error.message);
    process.exitCode = 1;
  }
}
