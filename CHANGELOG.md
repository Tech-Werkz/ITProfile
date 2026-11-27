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
