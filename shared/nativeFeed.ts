// Only the signing step produces this runtime. Preview installers, which
// contain runtime.zip inside a larger installer, are never auto-updates.
export const runtime = "Lenlu-BM-Windows-runtime.zip";
export type Published = {
  tag_name: string;
  draft: boolean;
  assets: { name: string; state: string; digest?: string }[];
};

export function windowsUpdate(releases: Published[]) {
  let newest = 0;
  let windows: { version: string; sha256: string } | undefined;
  for (const r of releases) {
    if (r.draft || !/^v[1-9]\d*\.\d\.\d$/.test(r.tag_name)) continue;
    const version = r.tag_name.slice(1);
    const code = Number(version.replaceAll(".", ""));
    const digest = r.assets.find(
      (a) => a.name === runtime && a.state === "uploaded",
    )?.digest;
    if (
      code > newest &&
      code <= 2100000000 &&
      digest &&
      /^sha256:[0-9a-f]{64}$/.test(digest)
    ) {
      windows = { version, sha256: digest.slice(7) };
      newest = code;
    }
  }
  return windows ? { windows } : {};
}
