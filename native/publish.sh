#!/usr/bin/env bash
# The workflow holds the queue while this runs. An interrupted upload is a
# private, commit-specific draft and cannot reserve the next public version.
set -euo pipefail
tag="v$VERSION"
stage="native-draft-$GITHUB_SHA"
api="repos/$GH_REPO"
test "$(GITHUB_OUTPUT='' node native/version.mjs)" = "$VERSION" || {
  echo 'Release sequence changed. Re-run all jobs to rebuild with the next version.' >&2
  exit 1
}
all=$(gh api --paginate "$api/releases?per_page=100" --jq '.[] | [.id,.tag_name,.target_commitish,.draft] | @tsv')
find_release() { awk -F '\t' -v tag="$1" '$2==tag {print $1}' <<< "$all"; }
release=$(find_release "$tag")
if [[ -z "$release" ]]; then
  draft=$(find_release "$stage")
  if [[ -z "$draft" ]]; then
    draft=$(gh api "$api/releases" -f tag_name="$stage" -f target_commitish="$GITHUB_SHA" \
      -F draft=true -F prerelease=true -f name="Lenlu BM $VERSION" \
      -f body="Native preview from $GITHUB_SHA. See SHA256SUMS and GitHub build attestations. Mobile packages require platform signing before device installation." --jq .id)
  fi
  test "$(gh api "$api/releases/$draft" --jq '[.draft,.target_commitish] | @tsv')" = $'true\t'"$GITHUB_SHA"
  gh release upload "$stage" out/* --clobber
  # Compare GitHub's stored SHA-256 for every upload before making it public.
  gh api "$api/releases/$draft/assets" --jq '.[] | [.digest,.name] | @tsv' | sed 's/^sha256://;s/\t/  /' | sort > stored
  (cd out && sha256sum *) | sort > local
  diff -u local stored
  gh api --method PATCH "$api/releases/$draft" -f tag_name="$tag" -F draft=false -F prerelease=true --silent
fi
# Reruns verify the original published bytes, even for non-reproducible builds.
test "$(gh api "$api/commits/$tag" --jq .sha)" = "$GITHUB_SHA"
gh release download "$tag" --dir downloaded
cd downloaded
diff -u <(cd ../out && ls -1) <(ls -1)
sha256sum --strict --check SHA256SUMS
for asset in *; do
  gh attestation verify "$asset" --repo "$GH_REPO" --source-digest "$GITHUB_SHA" \
    --signer-workflow "$GH_REPO/.github/workflows/native-release.yml"
done
