# Publishing and maintaining the plugin

This guide covers the GitHub Actions workflows in this repository, the plugin release assets expected by Obsidian, the separate Sunnah.com offline snapshot release, and the submission process for the Obsidian Community directory.

## One-time GitHub setup

1. Create a GitHub repository for the plugin. For the Obsidian Community directory, the repository must be accessible to reviewers; use a public repository unless you have configured the directory's private source-repository process.
2. If you're pushing this existing local checkout to GitHub, create the GitHub repository empty (do not initialize it with a README, license, or `.gitignore`).
3. This checkout already has an `origin` remote configured. If you are recreating the repository or want a fresh public history, decide what Git history should be public before the first push. Pushing `main` normally publishes all commits reachable from local `main`. If you want a fresh public history, first commit or back up the working tree, then create an orphan branch and a single initial commit. For example, with the intended release-ready files committed and a clean working tree:

   ```bash
   git branch local-history-backup main
   git switch --orphan public-main
   git add -A
   git commit -m "Initial public release"
   git branch -M main
   ```

   Then add the empty GitHub repository as `origin` and push only the new `main`. For example:

   ```bash
   git remote add origin https://github.com/OWNER/REPOSITORY.git
   git push -u origin main
   ```

   If you want to retain the current history publicly, skip the orphan-branch steps and push your intended branch normally. Do not push `local-history-backup`, old tags, or other branches that point to history you intend to keep private. Deleting `.git` and running `git init` is not necessary.

4. In the GitHub repository, enable **Actions**. The workflows already declare their token permissions: CI gets `contents: read`; the release workflow gets `contents: write` so it can create a GitHub Release. No personal access token or repository secret is required. An organization policy can still restrict these permissions.
5. Keep `main` as the default branch, or update `.github/workflows/ci.yml` if you choose another default branch; CI push runs currently target `main`.

The project uses `actions/checkout@v7` and `actions/setup-node@v7`, Node.js 22 in its workflows, and `npm ci` from the committed lockfile. The release uses GitHub's built-in `gh` CLI and the workflow's `GITHUB_TOKEN`.

## How the workflows run

### CI — `.github/workflows/ci.yml`

CI runs when a commit is pushed to `main`, for every pull request, or when manually started from the **Actions → CI → Run workflow** page. It installs the locked dependencies and runs these steps in order:

1. `npm run lint` — checks the plugin against the official Obsidian ESLint rules.
2. `npm run check` — TypeScript type-checking.
3. `npm test` — compiles and runs the network-free Node unit tests plus the `scripts/tools/*.test.mjs` suites.
4. `npm run build` — creates `main.js`.
5. `npm run release:check` - checks version and release metadata consistency, and requires the built `main.js` to exist without Node filesystem access (run `npm run build` first).

Use the Actions page to inspect logs. A failed job identifies the step that needs attention. Fix the source or metadata, push the fix (or update the pull request), and let CI run again. CI does not publish a release.

### Release — `.github/workflows/release.yml`

The release workflow runs only when a Git tag is pushed whose name matches the workflow's numeric `x.y.z` filter (`[0-9]*.[0-9]*.[0-9]*`). The release check then requires the tag to exactly equal the stable `x.y.z` version in `manifest.json`. Use tags such as `1.0.0`, without a leading `v`; a `v`-prefixed tag is rejected.

The workflow checks out the tagged commit, installs dependencies, runs `npm run release:prepare`, and creates a GitHub Release with these attached assets:

- `main.js`
- `manifest.json`
- `styles.css`

`release:prepare` runs linting, type-checking, unit tests, build, metadata validation, and packaging. The generated `release/` directory is ignored by Git. The workflow extracts release notes from the matching `CHANGELOG.md` section.

This workflow is not manually dispatched. To publish, push a new version tag after its commit is on `main`. The workflow does not submit the plugin to the Obsidian Community directory; that is a separate one-time step described below.

## Publish a release

### 1. Prepare the change

1. Finish the feature or fix on a branch or directly on `main`, and update `CHANGELOG.md` with user-facing changes.
2. Choose the next stable semantic version. Use a patch version for compatible fixes, a minor version for backward-compatible features, and a major version for breaking changes. Obsidian plugin versions here must be plain `x.y.z` values.
3. Update all version metadata together:
   - `manifest.json` → `version`
   - `package.json` → `version`
   - `package-lock.json` → top-level `version` and `packages[""].version`
   - `versions.json` → add the release version mapped to `manifest.json`'s `minAppVersion`

   The repository's `release:check` requires these package versions to agree and requires the current manifest version to have the matching `versions.json` entry. `minAppVersion` should only change when the plugin actually requires a newer Obsidian API; if it changes, review compatibility and the version fallback map carefully.

4. From the repository root, run:

   ```bash
   npm ci
   npm run lint
   npm run check
   npm test
   npm run build
   npm run release:check
   npm run release:package
   ```

   Or run `npm run release:prepare` to perform all of those steps as one command.

5. Inspect `release/main.js`, `release/manifest.json`, and `release/styles.css`. Install those files into a test vault's `.obsidian/plugins/quran-hadith-fetcher/` folder, reload Obsidian, and smoke-test the fetch, preview, insertion, settings, and offline flows relevant to the change. The manifest does not restrict this plugin to desktop, so also test mobile if you intend to support it.
6. Commit the code, changelog, and version metadata. Push the commit to `main` and confirm the CI run succeeds before tagging it.

### 2. Push the exact version tag

Push the committed `main` branch and wait for its CI run to finish successfully:

```bash
git switch main
git pull --ff-only
git push origin main
```

After CI passes, replace `1.0.0` with the version you committed and push its tag:

```bash
git tag 1.0.0
git push origin 1.0.0
```

If the version commit is already on the remote `main`, the first two commands just ensure you tag the latest branch state. Do not reuse a published version or tag. The release job will fail if the tag differs from the manifest version, and GitHub cannot create a second release with the same tag.

### 3. Confirm the release

1. Open the repository's **Actions** tab and follow the run started by the tag push.
2. Wait for all `release:prepare` checks to pass and for the **Publish GitHub release assets** step to complete.
3. Open **Releases** and verify the tag and all three assets are present. Download the assets once and confirm the files are readable before announcing the release.
4. If the workflow fails, read the failing step's logs. Fix the issue and rerun the failed job when the tag and commit are still correct. If the release or tag was partially created, inspect the Releases and Tags pages before retrying; do not blindly push a replacement tag over a published release.

The `gh release create` command uses `--notes-file release-notes.md`, populated from the matching `CHANGELOG.md` section. Keep the changelog current as the project's curated user-facing record.

### 4. Submit to Obsidian Community plugins

Publishing a GitHub Release makes the files downloadable, but does not by itself add the plugin to Obsidian's in-app Community plugins list.

For the initial listing:

1. Make sure the default branch contains the accurate `README.md`, MIT `LICENSE`, `manifest.json`, and source code, and that a GitHub Release exists with a tag matching `manifest.json`'s version and the required assets.
2. Review the current [Obsidian developer policies](https://docs.obsidian.md/community-directory/developer-policies) and [plugin submission requirements](https://docs.obsidian.md/community-directory/submission-requirements-for-plugins). In particular, confirm the manifest ID is unique, the description and minimum app version are appropriate, network use is clearly disclosed in the README, and the published source and assets meet the requirements.
3. Sign in at the [Obsidian Community directory](https://community.obsidian.md) with an Obsidian account and connect the GitHub account that owns the repository.
4. Submit the GitHub repository through the directory's plugin submission form. The directory reads `manifest.json` from the default branch and reviews the release assets and source.
5. Check the directory's review results. Address errors in the repository, increment the version, publish a new release, and request another review as directed. A warning may be advisory; check its details rather than assuming it blocks publication.

You submit the initial listing once. After the plugin is accepted, users receive later releases from GitHub; you do not submit the plugin again for each update. See the official [Submit your plugin guide](https://docs.obsidian.md/plugins/releasing/submit-plugin) for the current walkthrough.

## Publish the Sunnah.com offline snapshot

The **Sunnah.com (1st Dec 2026 snapshot)** provider is an offline provider. Its installable books are `sunnahcom__<collection>.json.gz` offline dataset bundles published through the rolling `data` release manifest and installed by Smart Download or the offline download prompt. The dated source export is kept as a separate `sunnahcom-YYYY-MM-DD` GitHub release. The plugin resolves the newest tag starting with `sunnahcom-` for snapshot metadata in health checks and missing-book prompts (with pinned `SUNNAHCOM_FALLBACK_DATE`/`SUNNAHCOM_FALLBACK_TAG` fallbacks), and links to the stable asset names in `src/providers/sunnahcom/provider.ts`; the snapshot release is not the offline install source.

The export is not committed to Git; `SunnahCom-*/` is ignored. GitHub sanitizes spaces and apostrophes in asset names, so stage the export under the stable `<collection>.json` names first. The staging script validates every source file before replacing `release-sunnahcom/`, refuses unsafe output paths, and copies other snapshot files such as `convert.py` and `HadithTable.sql`:

```bash
node scripts/stage-sunnahcom.mjs SunnahCom-2026-12-01
gh release create sunnahcom-2026-12-01 release-sunnahcom/* \
  --title "Sunnah.com offline snapshot 2026-12-01" \
  --notes "Dated Sunnah.com export for the plugin's offline provider." --latest=false
```

Convert the staged snapshot into installable offline bundles and metadata, then publish them to the data release:

```bash
node scripts/build-sunnahcom-data.mjs --source release-sunnahcom --out tmp/sunnahcom-data
npm run data:publish -- --files tmp/sunnahcom-data --metadata tmp/sunnahcom-data/metadata.json --dry-run
npm run data:publish -- --files tmp/sunnahcom-data --metadata tmp/sunnahcom-data/metadata.json
```

The converter writes all 17 `sunnahcom__<collection>.json.gz` bundles matching the provider collection IDs, plus a `metadata.json` for `scripts/publish-data.mjs --metadata`. Publishing to the rolling data release makes updated books appear as updates in **Manage offline databases** and lets Smart Download install them on first use. Do not overwrite the assets of an existing snapshot release; publish a new dated release instead.

To correct a snapshot before users depend on it (for example, refreshing the same day's export), delete the release together with its tag, re-stage the folder, recreate the release, rebuild the bundles, and publish them:

```bash
gh release delete sunnahcom-2026-12-01 --cleanup-tag --yes
node scripts/stage-sunnahcom.mjs SunnahCom-2026-12-01
gh release create sunnahcom-2026-12-01 release-sunnahcom/* \
  --title "Sunnah.com offline snapshot 2026-12-01" \
  --notes "Dated Sunnah.com export for the plugin's offline provider." --latest=false
node scripts/build-sunnahcom-data.mjs --source release-sunnahcom --out tmp/sunnahcom-data
npm run data:publish -- --files tmp/sunnahcom-data --metadata tmp/sunnahcom-data/metadata.json
```

After publishing, confirm every snapshot asset URL returns HTTP 200 and that the downloaded bytes match `release-sunnahcom/`, and confirm the converted dataset assets and manifest in the data release are updated. Users who already installed a book keep their existing copy until they update or reinstall it through **Manage offline databases**.

## Publish offline datasets

Offline datasets are published to the single rolling release tagged **data**. The plugin reads its static `manifest.json`; it no longer calls the GitHub REST API for discovery. Dataset asset and manifest URLs use:

```text
https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/releases/download/data
```

Commit `.json.gz` dataset files under `data/` (or a dedicated data branch) before running the workflow, because `workflow_dispatch` cannot upload local files. An optional `data/metadata.json` supplies display names, kinds, categories, and languages for new datasets; existing manifest entries preserve their metadata.

Build a manifest locally (the npm script compiles `dist-test/` first; running `scripts/build-manifest.mjs` directly without the compiled files prints a reminder to compile):

```bash
# First publish: omit --previous, and omit --metadata if you do not have metadata.
npm run manifest:build -- --files data --out data/manifest.json

# Later updates (only include optional paths that actually exist):
npm run manifest:build -- --files data --metadata data/metadata.json --previous data/manifest.json --out data/manifest.json
```

Place your `.json.gz` datasets in `data/` and provide metadata manually before building the manifest. Optional `--metadata` and `--previous` paths must exist when supplied; omit them when they are not needed.

Stage the 17 All Hadith Books collections (including the Sahih Muslim canonical reference crosswalk) directly from the provider and publish them locally:

```bash
node scripts/fetch-all-hadith-books.mjs
npm run data:publish -- --files Databases/all-hadith-books --metadata Databases/metadata-all-hadith-books.json --dry-run
npm run data:publish -- --files Databases/all-hadith-books --metadata Databases/metadata-all-hadith-books.json
```

The generated `Databases/` folder and `release-data/` output are ignored by Git. Re-running the fetch script resumes by skipping already-valid `.json.gz` files unless `--force` is passed. The npm publish script also compiles `dist-test/` first; direct `scripts/publish-data.mjs` invocations need those compiled files and print a helpful error if they are missing.

`publish-data.mjs` validates local paths and dataset IDs before any network work, rejects symlink escapes and empty directory expansions, refuses to replace an existing release's missing manifest unless `--allow-new-manifest` is passed, uploads changed dataset files first, and uploads `manifest.json` last so clients never see a manifest before its assets exist. It prints added, updated, unchanged, and removed counts matching `build-manifest.mjs`. If you upload manually, keep the same order:

```bash
gh release upload data data/changed__dataset.json.gz --clobber
gh release upload data data/manifest.json --clobber
```

Or run **Actions → Publish offline data** with one of these input patterns:

- Tag: `data` (default), or `data-tanzil` for Tanzil companion datasets
- One new dataset: `files = data/hadith-api__bukhari__eng.json.gz`
- Several updated datasets: `files = data/a__book.json.gz,data/b__book.json.gz`
- Whole directory: `files = data`
- Removal: `remove = hadith-api__old__eng`
- Preview only: keep `dry_run` enabled

The workflow downloads the current manifest, validates all paths and IDs before processing, uploads only changed assets plus the manifest (assets first, manifest last), and prints added/updated/unchanged/removed counts. Removed datasets remain as tombstones, so their historical assets are not deleted. Restoring one reuses or increments its version from the tombstone.

## Ongoing maintenance

- **Triage issues and provider changes.** Provider catalogs and response formats can change. Use **Check provider health** in the plugin, then reproduce parser or fetch problems with a focused fixture rather than depending on live services in unit tests.
- **Keep regression coverage.** Add or update network-free tests under `src/tests/unit/` for user-visible behavior, provider parsing, ranges, caching, and settings migrations. Run `npm test` locally and rely on CI as the merge gate.
- **Review dependencies deliberately.** `package-lock.json` is required for `npm ci`. When changing dependencies, update it with npm, inspect the diff, and let CI validate the clean install. Avoid committing `node_modules/`, `dist-test/`, `main.js`, or `release/`; they are generated or installed artifacts and are ignored.
- **Preserve settings compatibility.** When adding or renaming a persisted setting, update defaults and `migrateSettings()` in `src/settings/model.ts`, and add migration coverage. Do not discard older user settings without a deliberate migration.
- **Keep offline dataset behavior transactional.** Test installs, replacement, cancellation, and removal when changing the offline store. Document provider and dataset limitations accurately. Retired providers' datasets stay hidden from new downloads while previously installed copies remain removable.
- **Change the minimum Obsidian version carefully.** Test the APIs used against the proposed minimum, update `manifest.json`, and update `versions.json`. Obsidian uses `versions.json` to identify compatible fallback releases; see its [version mapping documentation](https://docs.obsidian.md/Reference/Versions). This repository's release check also requires the current release entry to match `minAppVersion`.
- **Release fixes as new versions.** Never replace the assets of a published version. Make a new change, update the changelog and version metadata, pass CI, then push a new exact version tag.
- **Review workflow changes.** CI only has read access to repository contents. The release workflow needs write access to create a release. Keep permissions as narrow as possible and do not add a personal access token where the built-in token is sufficient.

## Workflow quick reference

| Goal                                 | Action                                                                                                           |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Check a pull request                 | Open a pull request; CI starts automatically.                                                                    |
| Check a push to `main`               | Push the commit; CI starts automatically.                                                                        |
| Run CI manually                      | Actions → CI → Run workflow.                                                                                     |
| Build and package locally            | `npm run release:prepare`; inspect the ignored `release/` directory.                                             |
| Publish a GitHub Release             | Push a new tag exactly matching the committed manifest version.                                                  |
| Publish a Sunnah.com snapshot        | Stage `SunnahCom-*` with `scripts/stage-sunnahcom.mjs`, publish a `sunnahcom-YYYY-MM-DD` release, then run `scripts/build-sunnahcom-data.mjs` and `npm run data:publish --`. |
| Refresh All Hadith Books datasets     | Run `node scripts/fetch-all-hadith-books.mjs`, then `npm run data:publish -- --files Databases/all-hadith-books --metadata Databases/metadata-all-hadith-books.json`. |
| Publish the initial Obsidian listing | Submit the public GitHub repository through the Obsidian Community directory after preparing a matching release. |

## Official references

- [Submit your plugin](https://docs.obsidian.md/plugins/releasing/submit-plugin)
- [Plugin submission requirements](https://docs.obsidian.md/community-directory/submission-requirements-for-plugins)
- [Obsidian version mappings](https://docs.obsidian.md/Reference/Versions)
- [GitHub Actions workflow syntax and token permissions](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax)
- [`gh release create` reference](https://cli.github.com/manual/gh_release_create)
