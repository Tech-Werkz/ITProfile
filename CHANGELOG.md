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