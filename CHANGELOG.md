## 1.4.1

Security hardening from an adversarial review of 1.4.0: hostile messages from browsers and from compromised endpoints, query injection, stored script injection, crash and exhaustion attempts, and a dependency audit. No way to take over the server was found; the items below were.

### Security

- **File paths could reach the browser (Low, information disclosure).** When the database could not start, a user with `saveRecord` saw the raw error, which can contain a server file path (for example `EACCES ... open '/srv/meshcentral-data/plugin-itprofile.key'`). They now see a generic message; the detail stays in the MeshCentral console.
- **Memory exhaustion by a large database (Medium on a large fleet).** NeDB keeps every document in memory and every saved form embedded a full copy of its scan. For a realistic 22 KB scan that is about 350 MB for 500 devices and 3.5 GB for 5000 (estimates from the document sizes, not measured on a live server). Scans are now stored compressed (about 8 times smaller: about 20 MB and 200 MB for the same fleets). Databases written by 1.4.0 stay readable and are converted as profiles are written again. A stored scan that would expand beyond 8 MB is refused when read, and the in-memory copy of the last scan is limited to 40 devices.
- **Disk growth by a user with `saveRecord` (Low).** Saves and deletions are now limited to 120 per user per hour whatever the number of sessions (on top of one per second per session), and the file is compacted every hour instead of every day.
- **A control character could smuggle a forbidden name past the software-checklist filter (Low).** `__pro<NUL>to__` became `__proto__` after the check, which replaced the prototype of that one object. The check now runs on the cleaned name.
- **Every asynchronous request now ends in a handler (defence in depth).** A promise rejection that nobody handles can stop the whole MeshCentral process, and this plugin runs inside it. No real way to trigger one was found (the permission lookup already fails closed), but a future change could have introduced one; each request is now guarded and a failure is logged once a minute and dropped.

### Checked, no flaw found (tests added)

- 5000 random hostile messages from browser and agent sessions, with and without the database: no exception, no unhandled rejection, no prototype pollution, no log line with control characters.
- Query injection: with `{ "$ne": null }`, `$where`, `$regex`, path and prototype strings in every field, no database query ever received an operator or a non-string value, and only the one valid device id ever reached the database. A compromised endpoint cannot cause any database operation or any scan.
- Stored script injection: a saved form full of markup, opened by another technician, creates no elements and runs nothing.
- Pathological input (5 MB strings, repeated patterns): handled in bounded time.
- Source checks: no `eval`, `new Function`, process execution or weak randomness; the only `require` calls are fixed built-ins and the fixed NeDB package names; authenticated encryption only.
- Dependencies: `@seald-io/nedb` 4.1.2 (the version MeshCentral itself pins) and its dependencies have no known advisories. The test tooling's jsdom is updated to 31.3 (the older one carried a parse5 advisory; it never runs on a server).

### Not covered

- Per-line encryption detects a changed line but not a removed, reordered or replayed one: someone who can write the file (but does not have the key) could roll back or delete profiles. That needs write access to the server's disk.
- On Windows the key file's `600` permission is not applied; protect MeshCentral's data folder with NTFS permissions, or keep the key in `ITPROFILE_DB_KEY`.
- MeshCentral administrators pass every permission check, as everywhere in MeshCentral.

Update `itprofile.js` (the agent-side file did not change), restart MeshCentral, and hard-refresh the browser (Ctrl+F5). The tab shows `v1.4.1`.

## 1.4.0

### Added

- **Saved profiles in a database.** The plugin can now keep profiles of a device in its own NeDB file (`plugin-itprofile.db`) in MeshCentral's data folder, **encrypted at rest** (AES-256-GCM on every line of the file: records, indexes and deletions, so even device ids are not readable). New buttons beside Print / Export Form: **Save** stores the whole form (record details, edited values, property numbers, dates, costs, sign-offs), **Saved profiles** opens an earlier version, **Delete saved** (two clicks) removes a device's saved profiles. A device that has saved profiles opens on its newest saved form, with its `(modified)` marks, and says which saved profile it is showing.
- **Every completed scan is stored too** (the newest 3 per device), as the server delivered it. Saved forms keep the newest 10 per device. Both counts, automatic storing of scans and storing of the product key can be set in `plugin-itprofile.json`; `ITPROFILE_DB=off` or `"database": false` turns the database off completely.
- **New permission `saveRecord`** ("IT Profile: Save, open and delete saved profiles"). It also needs `deviceTab` and `runScan`, and it is **denied by default**: after updating, nobody can read or change saved profiles until an administrator grants it. Scans are stored for everyone who scans, but only users with `saveRecord` can read them.
- **Key handling.** The key is read from `ITPROFILE_DB_KEY` (64 hexadecimal characters) or from `plugin-itprofile.key`, which is created on the first start with a random key readable only by its owner and never overwritten. **Back up the key with the database; without it the data cannot be read.**
- Tests: `tests/database.test.js` (real NeDB: encryption at rest and decryption with the documented format, wrong key, missing key file, bad environment key, tampered line, authorization for each action, isolation between devices, validation, retention, options, failure isolation, restart) and `tests/stack.browser.test.js` (server code, a real database file and a real Chrome together).

### Security notes

- **Fails closed.** A database file that cannot be opened (wrong key, a changed or damaged line, key file missing) is never modified or recreated: storage stays off, the console says why, and scanning is unaffected. A database problem never stops a scan from being delivered.
- The browser never supplies scan data to be stored. A save sends only the form; the server attaches the scan it delivered itself (the stored scan of that device, or the last one in memory), and a profile can only be opened on the device it belongs to. Ids are validated as plain strings (no query operators reach the database), every field of a form is cut to a limit, positions are kept, and a form over 200 KB is refused.
- A saved form holds only what was added or changed, never a copy of unchanged scan data, so the product key is not copied into forms.
- Saving and deleting are limited to one per second per session, and every database request counts against the existing limit of 60 plugin requests per 10 seconds.
- NeDB is MeshCentral's own dependency; no new package is needed. NeDB's daily compaction timer no longer keeps MeshCentral from shutting down.

### Changed

- The README said that nothing is ever stored; it now describes the database, the key, backups and recovery.

Update `itprofile.js` (the agent-side file did not change), restart MeshCentral, and hard-refresh the browser (Ctrl+F5). The tab shows `v1.4.0`. To use the database, grant `saveRecord` to the people who should have it and **back up `plugin-itprofile.key`** (created on the first start).

## 1.3.3

### Fixed

- **Specifications, System Information and Software Applications Installed could not be edited, and the edit buttons did nothing, whenever another MeshCentral plugin registers its tab after IT Profile.** MeshCentral builds the Plugins tabs by rewriting the HTML of the whole tab area each time a plugin registers a tab. A plugin that registers after IT Profile therefore replaced the result on screen by a copy that looked identical but had lost its click handlers, its data and the values typed into it, so every click did nothing. Reproduced in Chrome with a second plugin: v1.3.0 cannot be edited, 1.3.3 can. It does not depend on the scan, and it also affects v1.3.0, so what you see depends on the order in which your plugins register, which can change when a plugin is updated or reinstalled. Two changes: after every device refresh, once all plugins have registered their tabs, IT Profile puts its own page back exactly as it was (handlers, data and typed values included); and clicks and keys inside the result are now handled by page-wide listeners that look everything up on each click, so even a rebuilt copy stays editable.
- A specification edit could save twice (the editor losing focus while being replaced), which showed as a script error in the browser console. It now saves once.
- Storage serial boxes start at one line and grow only as far as their content needs (1.3.2 gave short serials extra empty lines on wide windows).

### Added

- **`(modified)` beside anything edited by hand**: a hardware specification, a System Information value, or a program in Software Applications Installed (ticked or unticked, or its version changed from what the scan reported). The mark goes away when the value is put back to the scanned one, and it is printed with the form. Specifications and system values show the scanned value when you hover over them.
- Tests: unit tests for the marks and for recovering from a rebuilt page, and a real-Chrome test (`tests/plugins.browser.test.js`) that registers a second plugin after IT Profile using MeshCentral's own tab-registration logic. It fails on v1.3.0 and passes on 1.3.3.

Update `itprofile.js` (the agent-side file did not change), restart MeshCentral, and hard-refresh the browser (Ctrl+F5). The tab shows `v1.3.3`.

## 1.3.2

Fixes two regressions that 1.3.1 introduced, found after release.

### Fixed

- **The result table could grow wider than the window, pushing columns out of reach.** 1.3.1 gave the storage serial box a minimum width of 240 px. In a narrow window that squeezed the Specification column into a thin strip and made the table wider than the result area, which hides what does not fit, so the Acquisition Date and Cost columns could not be reached (654 px of table in a 640 px box at a 700 px window, against 619 px in 1.3.0). The serial now sits in a wrapping box that sizes itself to what it holds: both values stay readable and the table keeps the width it had in 1.3.0. Checked in Chrome at 1100, 700, 520 and 440 px.
- **The software list could be empty, leaving nothing to tick.** When the software scan failed, timed out or found nothing, 1.3.1 listed no programs at all. The 24 programs of the form are now always listed (as in 1.3.0), none ticked, with a note that unticked does not mean not installed, so they can be ticked by hand.
- **Edit buttons no longer do nothing without saying so.** A pencil that cannot act now says why in the status line: the permission for the device is not confirmed yet, or there is no scan result in the tab. If MeshCentral rebuilt the tab, the pencil uses the kept copy of the result. A click anywhere inside a hardware specification now starts editing it (before, only a click exactly on its text did).
- Pressing Enter inside a storage serial box no longer puts a line break into the value.

### Added

- Tests for each of these, including an optional real-Chrome layout test (`tests/layout.browser.test.js`, needs `puppeteer-core` and `@sparticuz/chromium`), because a simulated page cannot see layout problems. The test fails on 1.3.1 and passes on 1.3.2.

Update `itprofile.js` (the agent-side file did not change), restart MeshCentral, and hard-refresh the browser (Ctrl+F5). The tab shows `v1.3.2`.

## 1.3.1

### Security

- **An endpoint could inject HTML and script into the administrator's browser page (High).** The scan result was passed from the device to the browser as it arrived, and one value (the length of the installed-programs list) was written into the page without escaping. A compromised or tampered endpoint could make the page of whoever scanned it run script in their MeshCentral session. Fixed at both ends: the **server now rebuilds every result field by field** (known fields only, fixed types, bounded sizes, control characters removed, unknown fields dropped) and the tab no longer trusts the shape of what it gets.
- **The agent error message no longer contains the raw script output.** When the scan failed to parse, v1.3.0 sent the first part of whatever PowerShell printed (which can include the Windows product key) to the browser. It now says what went wrong and, at most, the first 300 characters of PowerShell's error stream.
- **Flood limits.** One browser session is limited to 60 plugin requests per 10 seconds, to one scan request per device every 2 seconds, and one user to 10 scans in flight at once. v1.3.0 limited only repeated access checks for the same device.
- The print window now carries a Content-Security-Policy that allows no script.
- Unchanged and re-tested: default-deny permissions, `deviceTab` + `runScan`, rights checked on the server on every request, one-time request ids, device-bound answers, replay protection, agents cannot start scans, browsers cannot send agent messages, one scan per device, 3-minute server time-out, 2 MB result limit, log hygiene.

### Added

- **Storage rows show `Storage Serial Number | Adapter Serial Number`.** The two values are read from separate properties on the device and are never swapped or copied into each other. The adapter serial is taken from the same disk object; only if that property is missing is the matching `Get-Disk` object used, and only when its disk number, serial number and name all agree (otherwise the adapter serial is left out). With one value available only that value is shown, with none `N/A`. Identical values are shown once. Trailing dots, control characters and `|` are removed from serials. The same applies to External / Flash Drive rows. **On NVMe drives Windows reports the namespace id (`0025_3885_...`) as the storage serial number and the number printed on the drive label as the adapter serial number**, so on those drives the label number appears after the `|`.
- **Per-section scan status.** Every part of the scan (system, memory, storage, devices, printers, monitors, keyboard/mouse/webcam, network, accounts, software, restore points, product key) reports `ok`, `partial`, `failed` or `timeout`. The tab shows a **Collection notes** box (printed with the form) for anything that is not `ok`, and values that could not be read say **Not collected** instead of looking like an empty result.
- **Scan timing.** A collapsed "Scan timing" line under the result lists the seconds each section took on the device (not printed). `itprofile-debug.ps1` (new, generated from `tools/collect.ps1`) prints the same table when run on an endpoint.
- Test suite in `tests/` and a benchmark helper in `tools/benchmark.ps1` (see the README, Development).

### Changed

- **Scans no longer freeze the agent.** v1.3.0 waited for PowerShell with `waitExit()`, during which MeshAgent stopped serving its server connection, and a PowerShell that hung held the agent forever. The scan now runs asynchronously, a watchdog kills PowerShell after 165 seconds, and the script stops itself after 150 seconds. A request that arrives while a scan is running is answered by that scan.
- **Collection runs in independent sections** that run side by side (three at a time, two on dual-core machines; sections that load Windows modules one at a time), each with its own time limit (15 to 60 seconds). One section failing or timing out no longer stops the rest.
- **Fewer queries.** The Windows device list (`Win32_PnPEntity`) is read once per scan; v1.3.0 read it once for every keyboard and mouse entry and once more for webcams. `Win32_DiskDrive` is read only when `Get-PhysicalDisk` is unavailable. The software checklist is matched in a single pass.
- The script writes plain ASCII JSON (non-ASCII characters are `\u`-escaped), so names with accents or symbols no longer depend on the console code page.

### Fixed

- **Windows product key was wrong on Windows 8 and later.** The decoder skipped the highest byte and the "N" marker. Decoded keys now match (verified by round-tripping 300 generated keys: v1.3.0 0 of 300, now 300 of 300). The key is read from the registry directly; v1.3.0 pinged the computer's own name and made a remote-style WMI call to itself first, which also failed on machines that block ping.
- **Installed software with no version number showed as not installed** (for example a program that records no `DisplayVersion`). It is now ticked.
- **Per-user programs were never found** (Viber, Zoom, AnyDesk and similar) because the agent runs as SYSTEM and `HKCU` is SYSTEM's own hive. Loaded user hives are now searched.
- **An unreadable Administrators group emptied the user list.** The members are now read by the well-known group id (also works on non-English Windows) and a failure there no longer hides the local users.
- **Failed reads no longer look like real values.** USB Storage no longer says "Enabled" when the registry could not be read, Connection no longer says "Not detected" when the adapter query failed, Built Category no longer says "Server" when the operating system could not be read, and an empty software list no longer unticks everything silently.
- Login Name no longer shows the computer account (`PC-001$`) when nobody is logged on.
- The processor row no longer shows `undefined`/`null` when the processor could not be read.

Update **both** `itprofile.js` files together (the server and the agent side changed), restart MeshCentral, and hard-refresh the browser (Ctrl+F5). Agents receive the new agent-side file from the server after the restart.

## 1.2.0

### Fixed
Fixed false nothing to print yet on print 
Caches each scan model per device.
Restores that model before printing if MeshCentral reattached/rebuilt the tab DOM.
Clears both the DOM state and cache when scan permission is revoked.
Retains the prior delegated click and popup/iframe printing fixes.

## 1.1.9

### Fixed
Added delegated Print / Export click wiring that survives MeshCentral tab rebuilds/restored results.
Removed fragile per-element onclick wiring.
Scoped form data, hardware rows, status, and permission checks to the active preserved profile root.
Kept popup opening and print() synchronous with the click.
Replaced the hidden delayed iframe fallback with an off-screen iframe printed synchronously.
Preserved scan-result persistence, editable-field commits, and permission gating.
Bumped displayed plugin version to v1.1.9.

## 1.1.8

### Added

- **The plugin version is shown next to the title of the tab** (small grey `v1.1.8`), so it is clear which copy of the script the browser page is really running.
- **Clicking Print / Export Form is acknowledged at once** in the status line ("Preparing the printout ... If no print dialog or window appears, allow pop-ups for this site."). The message goes away after 8 seconds and the status line gets its earlier text back.

If the tab shows no version, or an older one, the page is not running this file: check that the file was replaced in the folder MeshCentral actually loads the plugin from, restart MeshCentral, and hard-refresh the browser (Ctrl+F5).

Update `itprofile.js` (the agent-side file did not change), restart MeshCentral, and hard-refresh the browser (Ctrl+F5).

## 1.1.7

### Fixed

- **Print / Export Form did nothing when the browser blocked the new window.** The print window is opened with a script, and a pop-up blocker (or a browser setting for this site) makes that fail; the button then did nothing and said nothing. The form is now printed from a hidden frame in the page when the window is blocked, so printing works with pop-ups blocked.
- **A print that cannot happen now says why** in the status line for a few seconds, instead of doing nothing: the permission for the device is not confirmed yet, nothing has been scanned yet, or the error that stopped it.

Update `itprofile.js` (the agent-side file did not change), restart MeshCentral, and hard-refresh the browser (Ctrl+F5).

## 1.1.6

### Fixed

- **The status line stayed on "Ready." after clicking Scan Device.** Since 1.1.5 it changed only when the seconds counter made its first tick, a second after the click; it now changes at the moment of the click.
- **A click that could not start a scan did nothing, with no word.** It now says why in the status line: the server has not confirmed the permission for this device yet, the IT Profile tab is not on screen, this browser page has an old copy of the plugin (restart MeshCentral and hard-refresh), or the error that stopped the scan from starting. The Scan Device button is switched back on after such an error.
- A tab dropped while a scan was running can no longer be left marked as scanning.

Update `itprofile.js` (the agent-side file did not change), restart MeshCentral, and hard-refresh the browser (Ctrl+F5).

## 1.1.5

### Fixed

- **"A scan is already running on this device" after a scan that seemed to stop.** That message appears only while the server is still waiting for the device's answer to an earlier scan. Two things made it show up, and both are fixed:
  - **The Scan Device button came back on in the middle of a scan.** MeshCentral refreshes the device page often, and every refresh switched the button on again. A second click sent a second request, the server refused it, and the refusal replaced what was on screen. The button now stays off until the scan ends (result, error or time-out), the status line counts the seconds, and a click while a scan is running is ignored.
  - **A scan the device never answered locked the device without a word.** The server now releases a scan when the device has reconnected (the old request can never be answered), and cancels one that got no answer within 3 minutes, telling the user who asked ("The device did not answer within 3 minutes ..."). Before, the device stayed locked until the next scan attempt after the 3 minutes, with no message. The tab also lets go by itself after 190 seconds if no message arrives.
- **A refused or failed scan no longer takes the result away.** The "already running" notice, and any other scan error, now appears in the status line when a result is on screen; the result and everything typed into it stay. Clicking Scan Device no longer clears the earlier result either: it is replaced when the new result arrives. The "already running" notice says how long ago the other scan started.
- Server console lines when a scan is released: `scan on <device> got no answer within 180 s and was released` and `released a scan on <device>: the device reconnected`.

Update `itprofile.js` (the agent-side file did not change), restart MeshCentral, and hard-refresh the browser (Ctrl+F5).

## 1.1.4

### Fixed

- **The scan result no longer disappears on its own.** It stays on screen, with everything typed or edited in it, until you scan again or refresh the browser page. Four things could take it away, or close the tab and send you back to the General tab:
  - **One failed permission check was enough.** The server answers "no" whenever a permission lookup fails, even for a moment, and the tab dropped the result at the first "no". Now the earlier answer stays in force, the server is asked again after 3 seconds, and the tab and result are removed only after a second "no" in a row. A real revoke therefore applies within about 15 seconds instead of 10.
  - **Permission answers no longer run out after 60 seconds.** No answers arrive while the browser tab is in the background, so after a minute away the next MeshCentral refresh did not put the tab back, and the result was gone from view. The latest answer now stands until the next one replaces it (every 10 seconds while the page is visible, at once when you come back to the browser tab).
  - **A tab that is only missing is put back, not torn down.** When an answer arrived just after MeshCentral had rebuilt the tab bar, the plugin removed the tab, which also closed the Plugins view and jumped to the General tab. It now puts the tab back as it was. The tab is removed only when the tab permission is really gone.
  - **A result that finishes while the tab is not on screen is no longer thrown away.** Scan results and scan errors are stored in the tab of the device they belong to, even if the tab bar is being rebuilt or another device is open, and are there when you come back.
- The scroll position of the result is kept when MeshCentral rebuilds the tab bar.
- The status line after a scan now says that the result stays until you scan again or refresh the page.

Update `itprofile.js` (the agent-side file did not change), restart MeshCentral, and hard-refresh the browser (Ctrl+F5).

## 1.1.3

### Changed

- **The scan result now stays on screen until the browser page is refreshed.** MeshCentral rebuilds the plugin tab bar on every device refresh, which used to wipe the whole tab and the result with it. The tab is now kept in memory for each device (the ten most recent) and put back after every refresh, together with everything typed into it: record details, hardware property numbers, costs, sign-off names and edits. Opening another device and coming back shows the earlier result. It is dropped when the permission is revoked or changed, and a new scan replaces it.
- **Compact header.** The title, Scan Device, Print / Export Form and the status now share one row, and the record details (date, control no., name of user, dept./branch) are one short row. The result area was capped at 250 px; it now uses the rest of the window height (never less than 240 px) and follows window resizes.
- **Edit buttons on the System Information and Software Applications Installed headers.** The pencil turns the values into inputs (for software: a checkbox and a version/note per application). The check button saves, the cross cancels; Enter saves and Escape cancels. Edited values are underlined, and hovering shows what was scanned. Hardware specifications are still click-to-edit as before. The "All detected installed programs" list stays read-only.
- **Print / Export uses what is on screen.** System Information and the software checklist are printed from the (edited) data instead of the scanned data, anything still being edited is included, and the Sign-off names typed in the tab are now printed (they were left out before). The duplicated section headings in the printout are gone.
- Permission answers are kept per device and are trusted for 60 seconds; coming back to the browser tab asks the server at once.

Update `itprofile.js` (the agent-side file did not change), restart MeshCentral, and hard-refresh the browser (Ctrl+F5).

## 1.1.2

### Changed

- **The IT Profile tab is hidden from users who do not have the `deviceTab` permission.** It is not added to the device page at all (no "no permission" notice), and the **Plugins** entry in the device top bar stays hidden unless another plugin adds a tab. The tab appears when the server confirms the permission, usually within a second of opening the device, and is removed again, with any scan result on screen, if the permission is revoked while the page is open. If another plugin's tab is present it takes over; if IT Profile was the last tab, the empty Plugins view is left.
- Permission re-checks now run only while a Windows device is open in a visible browser tab: every 10 seconds, and every 30 seconds after a refusal.
- Access checks are throttled per session and per device, so switching quickly between two devices answers both.

### Removed

- The in-tab "no permission" notice and its "Check again" link.

Update `itprofile.js` (the agent-side file did not change), restart MeshCentral, and hard-refresh the browser (Ctrl+F5).

## 1.1.1

### Security: closing ways around the permission check

- **Breaking change: `runScan` now also needs `deviceTab`.** Scanning is managing what you are allowed to view, so a user granted only `runScan` can no longer scan. Grant both to the people who should scan.
- The agent now accepts only the request the plugin's server side sends after it has checked the user. Before, MeshCentral could hand the agent a scan request that never passed the server check: a browser command flagged `routeToNode`, and the device console (`plugin itprofile ...`). Both are refused on the agent; the console now says the plugin has no console commands.
- Scan requests carry a one-time random request id instead of the browser session id. An answer is accepted once, only from the device that was asked, and only while the user still has the permissions. Before, an answer could be replayed and a different device could answer for a pending scan.
- Agents can no longer start scans. Before, any connected agent could make the server start a scan on another device.
- The device and its device group are taken from MeshCentral's own records (`GetNodeWithRights`). A `meshid` or `sessionid` sent by the browser is never used, so a grant made on one device group cannot be borrowed for a device in another.
- The user is re-read from MeshCentral on every decision, so a deleted or changed account takes effect at once.
- One scan per device at a time (3-minute timeout), at most one access check per session every 2 seconds, one scan per 5 seconds on the agent, results over 2 MB discarded, agent error text capped at 2000 characters.
- Server log lines no longer contain session ids or raw browser input (control characters are stripped), the log throttle table is bounded, and every scan start is logged with the user and device.
- The tab ignores answers that belong to another device and shows nothing from a late answer.

### Removed

- The code that guessed the `getAccessPermissions` signature by parsing the function's source, the permission-API description log line, the debug console logging of node and session ids, an unused helper, and a second copy of the escaping code. The agent no longer receives or returns session or node ids.
- `meshid` is no longer sent by the tab; the server ignored it for decisions anyway.

### Fixed

- `config.json` pointed `changelogUrl` at `changelog.md`; the file is `CHANGELOG.md`.
- README install steps were numbered out of order and mixed two install methods.

Update both `itprofile.js` files together (the server and the agent side changed), restart MeshCentral, and hard-refresh the browser (Ctrl+F5).

## 1.1.0

### Security: permissions, default denied

- **Breaking change: the default for every permission is denied. After this update nobody can use IT Profile until a MeshCentral administrator grants a permission. Existing users must be granted access.**
- New plugin permissions, managed in MeshCentral's permissions dialog (global, device group, device):
  - `deviceTab`: view the IT Profile tab on a device
  - `runScan`: run an inventory scan and view or print the result
- The server refuses `getInventory` without `runScan` and without MeshCentral rights on the device. The check fails closed on any error.
- Scan results are delivered only to the requesting session and only while the user still has `runScan`. Browser sessions can no longer send `inventoryData` / `inventoryError` messages to other sessions, and a supplied `sessionid` is ignored.
- The tab asks the server what the user may do (`checkAccess`), shows a notice when denied, hides the scan button without `runScan`, and re-checks on every device refresh and every 10 seconds, so grants and revokes apply without a reload.
- Every decision is logged (user, `siteadmin`, permission, result, API call shape), throttled per user, permission and device.
- Limits: see the Permissions section of the README. After updating, restart MeshCentral and hard-refresh the browser (Ctrl+F5).