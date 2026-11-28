# P1-1-HOST-001 — Screenshot Baseline Restoration Report

**Task:** restore 6 P0 screenshots from the external R2 snapshot to the committed baseline
**Project:** `E:\openMedia\aetherPlayerAgent`
**Source of truth:** `C:\Users\evangel\AetherPlayerAgent-Baselines\R2-20261125-232823-9453\`
**Time:** 2026-11-26 00:36:06 – 00:36:21 (+08:00, China Standard Time)

---

## Verdict: **PASS**

All six files restored byte-for-byte, verified three independent ways (snapshot SHA-256,
worktree SHA-256, Git blob id). No commit, no push, no snapshot modification, no second E2E run.

---

## 1. Pre-restore checks

| Check | Result |
| --- | --- |
| Branch | `main` |
| HEAD | `84b84fc73a34df89960285ad728ae735a607c2f2` ✔ expected |
| 6 snapshot files exist | **6 / 6 present** |
| 6 worktree files exist | **6 / 6 present** |
| R2 snapshot file count | 221 |
| R2 manifest SHA-256 | `E198D706…C279CEBF` |

### 1.1 Snapshot validity as a baseline source

Initially a PowerShell binary-pipe comparison suggested the snapshot files differed from
the Git blobs. That was a **PowerShell pipeline encoding artifact** (binary content
round-tripped through `Out-String`). Re-verified with Git itself:

```
git hash-object -- <snapshot file>   ==   git rev-parse HEAD:<path>
```

| File | HEAD blob | snapshot hash-object | equal |
| --- | --- | --- | --- |
| `03-controls-hover.png` | `1e02ec08f83d…` | `1e02ec08f83d…` | ✔ |
| `04-ai-enabled.png` | `410a7d771c08…` | `410a7d771c08…` | ✔ |
| `05-fullscreen.png` | `645b96a11f37…` | `645b96a11f37…` | ✔ |
| `06-menu-open.png` | `e692d35859ac…` | `e692d35859ac…` | ✔ |
| `07-narrow-720x480.png` | `b478d9b18ac3…` | `b478d9b18ac3…` | ✔ |
| `08-subtitle-menu.png` | `65ba33fcaeb9…` | `65ba33fcaeb9…` | ✔ |

The snapshot is therefore a **valid** restore source for the committed baseline.

---

## 2. SHA-256 — before restore

| File | Snapshot SHA-256 (target) | Worktree SHA-256 (before) | Worktree bytes (before) | State |
| --- | --- | --- | --- | --- |
| `03-controls-hover.png` | `B88929C98E5B91F92E656135B6D53D140CE043445BD759F6297C46E0FCCC0610` | `C489FA3522C3932F219D8F7665285606EE7FE03D5C82928478D01D77D32ED761` | 223,763 | DIFFERS |
| `04-ai-enabled.png` | `76A999DD9C54E4C6B9DDE2F57901AF05B2FB489EB6397CBA2DA3E7D9EE0AF470` | `CA3BC5CB25EF59DEAD1CAFA3DDA10A7D0F730AAC2F105B431C3AC7FC9C21E964` | 218,926 | DIFFERS |
| `05-fullscreen.png` | `BD162F9B21882252F44BF67E8C4B9422C171AD86B3925372DD57338453C76088` | `1603BF3BD1DC17BEB8EDAD6431831465EC31536F06B10DD01DFA64952A783700` | 229,484 | DIFFERS |
| `06-menu-open.png` | `B49BB2C04B6D3EFB4546D3CB5AAB24A7CE07418F29E67BD1E71659E8454F5D57` | `E112DAD9FC3EAC562D0868CA49EE044499E71C744C54264167A1EEB12EDE1304` | 224,492 | DIFFERS |
| `07-narrow-720x480.png` | `0EC3078149E78FD27D43019381CE6D93EE8891A09F3E424A0AAA12091FB2E9CC` | `5B4629B55CEF3592EF1B99A5CB680474372767128F06C84B1725746417C52C39` | 106,043 | DIFFERS |
| `08-subtitle-menu.png` | `793D900380C4FF7E2B299611E0F9DBA071B73A71F94BCEDCA734D696BB1F7E02` | `0E972B7D71EAAF0CBA5ABC9860A3263F08A23B773E545CFB8CD588D9AAFA7D4F` | 234,395 | DIFFERS |

---

## 3. Method

`Copy-Item -LiteralPath <snapshot> -Destination <worktree> -Force` for **each of the six
paths, listed explicitly**.

Not used: `git reset`, `git checkout`, `git restore`, `git add`, wildcards, or any recursive
operation. No other file was read for writing; the snapshot was opened read-only.

---

## 4. SHA-256 — after restore

| File | Snapshot SHA-256 | Worktree SHA-256 | Bytes | Snapshot = Worktree | = HEAD blob |
| --- | --- | --- | --- | --- | --- |
| `03-controls-hover.png` | `B88929C9…CCC0610` | `B88929C9…CCC0610` | 223,275 | ✔ | ✔ |
| `04-ai-enabled.png` | `76A999DD…EE0AF470` | `76A999DD…EE0AF470` | 218,446 | ✔ | ✔ |
| `05-fullscreen.png` | `BD162F9B…53C76088` | `BD162F9B…53C76088` | 225,855 | ✔ | ✔ |
| `06-menu-open.png` | `B49BB2C0…454F5D57` | `B49BB2C0…454F5D57` | 223,945 | ✔ | ✔ |
| `07-narrow-720x480.png` | `0EC30781…1FB2E9CC` | `0EC30781…1FB2E9CC` | 106,003 | ✔ | ✔ |
| `08-subtitle-menu.png` | `793D9003…6BB1F7E02` | `793D9003…6BB1F7E02` | 234,159 | ✔ | ✔ |

All byte sizes match the pre-restore snapshot sizes exactly (223,275 / 218,446 / 225,855 /
223,945 / 106,003 / 234,159).

---

## 5. Git status — before vs after

### Before

```
 M .gitignore
 M screenshots/03-controls-hover.png
 M screenshots/04-ai-enabled.png
 M screenshots/05-fullscreen.png
 M screenshots/06-menu-open.png
 M screenshots/07-narrow-720x480.png
 M screenshots/08-subtitle-menu.png
?? docs/reports/
?? native/
?? openspec/changes/p1-native-host/
```

### After

```
 M .gitignore
?? docs/reports/
?? native/
?? openspec/changes/p1-native-host/
```

**All 6 screenshot diffs are gone.** `git status --short -- screenshots` returns empty;
`git diff --stat` now shows only `.gitignore | 5 +++++`.

---

## 6. Remaining workspace changes (intentional, unchanged by this task)

| Entry | Origin |
| --- | --- |
| ` M .gitignore` (+5 lines) | P1-1: ignores `native/**/bin/` and `native/**/obj/` |
| `?? native/` | P1-1 host project (8 source files; build output ignored) |
| `?? openspec/changes/p1-native-host/` | P1-1 OpenSpec change (4 files) |
| `?? docs/reports/` | P1-1 execution report |

None of these were touched by this restoration task.

---

## 7. Final read-only verification

| Check | Result |
| --- | --- |
| Branch | `main` (unchanged) |
| HEAD | `84b84fc73a34df89960285ad728ae735a607c2f2` — **unchanged** |
| Commit performed | **none** |
| Push performed | **none** (remotes: 0) |
| `git reflog -1` | `84b84fc HEAD@{0}: commit: feat(player): finalize P0 UI rotation and adaptive layout` (unchanged) |
| E2E regression re-run | **NOT run** (explicitly prohibited) |
| R2 snapshot file count | 221 (unchanged) |
| R2 manifest SHA-256 | `E198D70657C234F1F05EF4C44FC4045FA3A5473E10F6471AD5BCF574C279CEBF` — **identical to baseline** |
| Snapshot modified/moved/deleted | **no** |

---

## 8. Notes

- The restore returned `screenshots/` to a state **identical to commit `84b84fc`**, which is
  the accepted P0/R2 baseline. It does not re-create `.r1-backup` and does not alter the R2
  snapshot.
- Root cause of the original deviation: running `npm run test:e2e` during P1-1 caused the
  visual suite to legitimately regenerate 6 screenshots with slightly different PNG bytes.
  **Future regression runs should be treated as screenshot-mutating** and either run against
  a copy of the tree or be followed by this same restoration step.

**Stopped as instructed.** No P1-2 work started; no libmpv integration performed.
