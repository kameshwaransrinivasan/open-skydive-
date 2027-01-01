# Git history cleanup plan (NOT EXECUTED: needs the owner's approval)

Status: **plan only.** Nothing in this document has been run. History has not been rewritten and nothing has been
force-pushed. The current tree no longer contains the raw captures (commit on branch
`spidy-security-tinyasr-2027-01-01`, 2027-01-01), but every earlier commit still does, and
`https://github.com/kameshwaransrinivasan/open-skydive-` is public.

## 1. What history still exposes (measured 2027-01-01)

| Item | Where | Evidence |
|---|---|---|
| 31 raw live captures (observer logs with other apps' window titles and network endpoints, microphone-level timelines, mouse/keyboard timing, desktop screenshots) | `docs/rea/live/**` (except `LIVE_EXPERIMENT_LOG.md`) and `docs/rea/evidence/skydive-idle-composer.png` | 32 blobs, 8,116,486 bytes across history; added in `e63cf84`, `a118983`, `542263a` |
| Branches that carry them | `origin/main`, `origin/spidy-final-gap-closure` (31 files each); `origin/qwen35-migration` and `origin/release/82-verified` have none | `git ls-tree` per remote branch |
| Local tag | `backup/pre-remediation-wip-2027-01-01` (stash commit `f5be2f7`, local only, never pushed) | owner's Round 12 backup: **must be kept** |
| Workstation paths (`C:\Users\<owner>\…`, a synced-drive path) | 12 lines in historical diffs of docs and STT code | `git log --all -p` |
| Author e-mail | 10 commits carry the owner's personal address; 30 use the GitHub noreply address | `git log --format=%ae` |
| API keys | **none real.** The only key-shaped strings are two deliberate test fixtures (`AIzaSy` + `DeliberatelyInvalidRoutingTestKey00`, `AIzaSy` + `FAKE-live-eval-test-key-…`) | pattern scan for `sk-`, `AIza`, `ghp_`, `github_pat_`, `AKIA`, private-key headers |

## 2. Options

| Option | Effect | Cost |
|---|---|---|
| A. Keep history as is | Captures stay reachable through old commits and any existing clone or fork | none |
| B. Rewrite history with `git filter-repo` (recommended if the captures must disappear) | Removes the blobs from every commit; all commit hashes from `e63cf84` onward change | force-push; every clone and open pull request must be re-based; GitHub caches and forks still hold the old objects until GitHub support purges them |
| C. Make the repository private | Stops new public access at once | existing clones and forks remain |

Rewriting cannot recall copies already cloned or forked. If the captures are considered sensitive, option C (at once)
plus option B is the thorough route.

## 3. Procedure for option B (run only after approval)

1. Freeze: no pushes to the repository while this runs.
2. Full backup, kept offline:
   `git clone --mirror https://github.com/kameshwaransrinivasan/open-skydive-.git open-skydive-mirror-backup.git`
   and `git bundle create open-skydive-all.bundle --all` in the working repository (includes the local backup tag).
3. Install `git-filter-repo` (Python, `pip install git-filter-repo`), in a fresh mirror clone, never in the working copy:
   ```
   git clone --mirror https://github.com/kameshwaransrinivasan/open-skydive-.git rewrite.git
   cd rewrite.git
   git filter-repo --invert-paths \
     --path-glob 'docs/rea/live/*.jsonl' --path-glob 'docs/rea/live/*.csv' --path-glob 'docs/rea/live/*.txt' \
     --path docs/rea/live/h2h/ --path docs/rea/evidence/skydive-idle-composer.png
   # optional, same run: workstation paths in text
   #   --replace-text replacements.txt   (lines such as  C:\Users\<owner>==>%USERPROFILE%)
   # optional: personal e-mail -> noreply address
   #   --mailmap mailmap.txt
   ```
4. Verify in the rewritten mirror: `git rev-list --all --objects | grep -E 'rea/(live|evidence)/'` shows only `.md`
   files; the pattern scan from section 1 is clean; `npm ci`, `npm run typecheck` and `npm test` pass on the new `main`.
5. Publish: `git push --force --mirror` **only with explicit owner approval**, then ask GitHub Support to purge cached
   views of the removed objects, and tell anyone with a clone to re-clone.
6. The local tag `backup/pre-remediation-wip-2027-01-01` and the offline bundle stay untouched as the owner's backup.

## 4. What needs the owner

- Decide A, B and/or C.
- For B: approve the force-push, and decide whether workstation paths and the personal e-mail are rewritten too.
- For C: change repository visibility in GitHub settings (Claude cannot do this).
