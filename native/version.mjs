// A rerun keeps its original number even if newer pushes have finished first.
import { appendFileSync } from "node:fs";
export function releaseVersion(run) {
  if (!Number.isSafeInteger(run) || run < 1 || run > 2099999900)
    throw new Error("Invalid release run number");
  const code = 100 + run;
  return [Math.floor(code / 100), Math.floor(code / 10) % 10, code % 10].join(".");
}
if (import.meta.main) {
  const version = releaseVersion(Number(process.env.GITHUB_RUN_NUMBER));
  console.log(version);
  if(process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, "version="+version+"\n");
}
