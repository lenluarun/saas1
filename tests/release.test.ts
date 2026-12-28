import assert from "node:assert/strict";
import test from "node:test";

test("native release versions carry at 9 and remain stable across retries", async () => {
  const source = "../native/version.mjs";
  const { releaseVersion } = await import(source);
  for (const [n, version] of [
    [1, "1.0.1"],
    [9, "1.0.9"],
    [10, "1.1.0"],
    [99, "1.9.9"],
    [100, "2.0.0"],
    [900, "10.0.0"],
  ] as const) {
    assert.equal(releaseVersion(n), version);
    assert.equal(releaseVersion(n), version);
  }
  for (const n of [0, -1, 1.1, NaN, 2100000000])
    assert.throws(() => releaseVersion(n));
});

test("failed runs and interrupted drafts do not allocate native versions", async () => {
  const source = "../native/version.mjs";
  const { nextRelease } = await import(source);
  const sha = "a".repeat(40),
    other = "b".repeat(40);
  const published = (tag_name: string) => ({
    tag_name,
    target_commitish: other,
    draft: false,
  });
  const releases = [
    { ...published("v2.0.0"), draft: true },
    published("v2026.12.25"),
    published("unrelated"),
    published("v1.0.8"),
  ];
  assert.equal(nextRelease([], sha), "1.0.1");
  assert.equal(nextRelease(releases, sha), "1.0.9");
  releases.push(published("v1.9.9"), published("v1.0.9"));
  assert.equal(nextRelease(releases, sha), "2.0.0");
  releases.push(
    { ...published("v2.0.0"), target_commitish: sha },
    published("v2.0.1"),
  );
  assert.equal(nextRelease(releases, sha), "2.0.0");
  assert.throws(() => nextRelease(releases, ""));
});

test("the Windows update feed excludes drafts, previews and unverified uploads", async () => {
  const { windowsUpdate } = await import("../shared/nativeFeed");
  const sha256 = "a".repeat(64);
  const asset = {
    name: "Lenlu-BM-Windows-runtime.zip",
    state: "uploaded",
    digest: "sha256:" + sha256,
  };
  const release = { tag_name: "v1.9.9", draft: false, assets: [asset] };
  const rejected = [
    { ...release, draft: true },
    { ...release, tag_name: "v2.0.0/other" },
    { ...release, assets: [{ ...asset, name: "Lenlu-BM-Windows-x64.zip" }] },
    { ...release, assets: [{ ...asset, digest: "" }] },
    { ...release, assets: [{ ...asset, state: "starter" }] },
  ];
  assert.deepEqual(windowsUpdate(rejected), {});
  assert.deepEqual(
    windowsUpdate([...rejected, { ...release, tag_name: "v2.0.0" }, release]),
    { windows: { version: "2.0.0", sha256 } },
  );
});
