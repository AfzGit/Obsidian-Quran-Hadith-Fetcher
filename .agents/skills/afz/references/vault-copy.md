# Copy the build into the local Obsidian vault

Local only. This is **not** a GitHub Release and does not publish anything. It copies files into the Obsidian on this machine so the running plugin reflects the current build.

Shared by `commit-copy`, `uncommitted-copy`, and `commit-push-increment-deploy`. Relative path from a skill directory: `../references/vault-copy.md`.

## Resolve the vault

Use the first source that exists:

1. A `--vault <path>` argument, or a vault path the user gave in the request.
2. `QHF_VAULT` from the environment.
3. Platform default:
   - **Windows:** `C:\Users\malan\OneDrive\Documents\Obsidian\Islam`
   - **Linux/Ubuntu:** none configured. Do not guess a path; ask the user.
4. If nothing is available, stop and ask for the vault path.

The vault must already contain `.obsidian/` (it has been opened in Obsidian at least once). The copy script refuses to create that folder.

Check the candidate before using it:

```powershell
Test-Path "<vault>\.obsidian"
```

```bash
test -d "<vault>/.obsidian"
```

## Build

The copied bundle must be current. Run from the repo root:

```bash
npm run build
```

`main.js` is gitignored, so building never changes what is committed. Building uncommitted code is expected for `uncommitted-copy` and works the same way for the other skills.

## Copy into the vault

```bash
node .opencode/skills/verify-quran-hadith-fetcher/scripts/deploy.mjs --vault "<vault>"
```

The script copies `main.js`, `manifest.json`, and `styles.css` into `<vault>/.obsidian/plugins/quran-hadith-fetcher/` and prints the installed version.

## Verify

- The output must say `deployed <plugin name> <version> to <path>`.
- The version must match `manifest.json`.
- Confirm the three files are present:

```powershell
Get-ChildItem "<vault>\.obsidian\plugins\quran-hadith-fetcher"
```

```bash
ls -l "<vault>/.obsidian/plugins/quran-hadith-fetcher"
```

Tell the user to reload Obsidian (`Ctrl/Cmd+R`) and enable the plugin under Settings -> Community plugins.

If the copy fails, report the exact failure and do not claim the local vault is running the build.
