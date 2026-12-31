// Mirror the native client's pre-login handshake. Never send login data here.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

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

// Only the operator's release device contacts the live service. GitHub builds
// and inspects packages with read-only permissions and never publishes.
export async function verifyOnDevice(stage = false, request = fetch, run = execFileSync, env = process.env) {
  if (env.GITHUB_ACTIONS === "true") throw Error("Run live readiness on the release device.");
  const repository = "lenluarun/saas1";
  const command = (bin, args) => run(bin,args,{encoding:"utf8"}).trim();
  let revision;
  if (stage) {
    revision = command("git",["rev-parse","HEAD"]);
    if (!/^[0-9a-f]{40}$/.test(revision) || command("git",["status","--porcelain"]))
      throw Error("Check out a clean release revision before staging.");
  }
  await checkReleaseReady(request);
  if (!stage) return;
  if (command("gh",["api","repos/"+repository+"/git/ref/heads/main","--jq",".object.sha"]) !== revision)
    throw Error("The release device and main must have the same revision.");
  return command("gh",["workflow","run","native-release.yml","--repo",repository,
    "--ref","main","-f","stage_unsigned=true"]);
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    if (args.length && (args.length !== 1 || args[0] !== "--stage-unsigned"))
      throw Error("Use no arguments to check availability or --stage-unsigned to start verification only.");
    const result = await verifyOnDevice(args.length === 1);
    console.log("Local and Cloud readiness passed. Verify real sign-in separately.");
    if (result) console.log(result);
  } catch (error) {
    console.error("Publication stopped.", error.message);
    process.exitCode = 1;
  }
}
