import { appendFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

export function releaseVersion(run) {
  if (!Number.isSafeInteger(run) || run < 1 || run > 2099999900)
    throw new Error("Invalid release run number");
  const code = 100 + run;
  return [Math.floor(code / 100), Math.floor(code / 10) % 10, code % 10].join(
    ".",
  );
}

// Only published versions count. Each build embeds the version, so the workflow
// holds the release queue from allocation through publication, across platforms.
export function nextRelease(releases, sha) {
  if (!/^[a-f0-9]{40}$/.test(sha)) throw Error("Missing source commit");
  let latest = 100;
  for (const { tag_name, draft, target_commitish } of releases) {
    if (draft || !/^v[1-9]\d*\.\d\.\d$/.test(tag_name)) continue;
    if (target_commitish === sha) return tag_name.slice(1);
    latest = Math.max(latest, Number(tag_name.slice(1).replaceAll(".", "")));
  }
  return releaseVersion(latest - 99);
}

if (import.meta.main) {
  const pages = execFileSync(
    "gh",
    [
      "api",
      "--paginate",
      `repos/${process.env.GITHUB_REPOSITORY}/releases?per_page=100`,
      "--jq",
      "[.[] | {tag_name, draft, target_commitish}]",
    ],
    { encoding: "utf8" },
  );
  const version = nextRelease(
    pages
      .trim()
      .split("\n")
      .flatMap((page) => JSON.parse(page)),
    process.env.GITHUB_SHA,
  );
  console.log(version);
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, "version=" + version + "\n");
}
