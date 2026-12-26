# IT Profile for MeshCentral

IT Profile is a MeshCentral plugin that collects a Windows endpoint inventory and presents it as an editable, printable IT asset profile.

It is intended for device profiling, asset documentation, and handover records. The scan runs on the endpoint through the MeshCentral agent and does not require a separate agent install.

## Requirements

- MeshCentral `>= 1.3.1`
- Windows endpoints managed by the MeshCentral agent
- PowerShell and Windows CIM/WMI available on the endpoint

## Installation

1. Log in to your MeshCentral server as an Administrator.
2. Navigate to **My Server** -> **Plugins**.
3. Click the **Download Plugin** button.
4. Paste the raw URL of the `config.json` file from this repository:

   [https://raw.githubusercontent.com/Tech-Werkz/ITProfile/refs/heads/main/config.json](https://raw.githubusercontent.com/Tech-Werkz/ITProfile/refs/heads/main/config.json)

5. Click **OK** to install.
6. Make sure the plugin is enabled (green checkmark under the "Status" column).
7. **Restart the MeshCentral service** to load the new UI components, for example `systemctl restart meshcentral`.
8. Open a Windows device, select the **IT Profile** tab, and choose **Scan Device** (after an administrator has granted the permissions below).

### Manual installation

Copy the files to `meshcentral-data/plugins/ITProfile/` and keep the directory structure, then restart MeshCentral:

```text
ITProfile/
├── config.json
├── itprofile.js
└── modules_meshcore/
    └── itprofile.js
```

`itprofile-debug.ps1`, `tools/` and `tests/` are not needed on the server; they are for diagnosis and development (see below).

> When updating the plugin, replace **both** `itprofile.js` files, restart MeshCentral, hard-refresh the browser (Ctrl+F5), and run a new scan. The root file renders the tab and enforces the permissions on the server; `modules_meshcore/itprofile.js` collects endpoint data. A mixed old/new pair does not work.

## Using the IT Profile tab

- **Scan Device** collects the inventory. The result stays on screen until you scan again or refresh the browser page: it survives MeshCentral's own device refreshes, the browser tab being in the background, and switching to another device and back (the ten most recent devices are kept; a scan that finishes while another device is open is waiting in its own device's tab). It is dropped if your permission is taken away. While a scan runs the **Scan Device** button stays off and the status line counts the seconds; a rescan keeps the earlier result on screen until the new one arrives, and a failed scan leaves it in place and reports the error in the status line.
- **Edit.** The pencil next to **System Information** and **Software Applications Installed** makes those values editable. Use the check button (or Enter) to save and the cross (or Escape) to cancel. A value you changed by hand shows **(modified)** beside it (also on the printed form), and hovering over a specification or system value shows the scanned one; putting the scanned value back removes the mark. Hardware specifications are edited by clicking them. The long "All detected installed programs" list is read-only.
- **Print / Export Form** prints what is on screen, including your edits, the record details, the sign-off names and the Collection notes.
- **Collection notes** appear above the form when part of the scan could not be collected in full (a section reported `partial`, `failed` or `timeout`). Values from such a section say **Not collected** instead of looking like an empty result; a blank or unticked value there means unknown, not absent.
- **Scan timing** (collapsed, below the form, never printed) lists how many seconds each part of the scan took on the device.
- **Save, Saved profiles and Delete saved** appear for users who have the `saveRecord` permission when the server's database is on (see *Database*). **Save** stores the whole form (record details, edited values, property numbers, dates, costs, sign-offs). The **Saved profiles** list opens an earlier version. A device that has saved profiles opens on its newest saved form. **Delete saved** needs two clicks and removes every saved profile of that device.
- Without the database (or without the permission) nothing you type or edit is sent to the server or stored; it lives in the browser page until it is refreshed.

## Permissions (default: denied)

**Nobody can use IT Profile until a MeshCentral administrator grants a permission. Every permission defaults to *denied*, including for users who could use the plugin before 1.1.0.**

The plugin registers two permissions with MeshCentral's plugin permission system:

| Permission | Allows |
| --- | --- |
| **IT Profile: View the IT Profile tab on a device** (`deviceTab`) | Open the IT Profile tab on a device. |
| **IT Profile: Run an inventory scan** (`runScan`) | Start a scan, and view or print its result. **Also needs `deviceTab`** (from 1.1.1). |
| **IT Profile: Save, open and delete saved profiles** (`saveRecord`) | Save the profile of a device to the database, open saved profiles, delete them. **Also needs `deviceTab` and `runScan`** (from 1.4.0). Denied by default, so updating to 1.4.0 gives nobody access to saved data. |

Grant them in MeshCentral's permissions dialog at the global, device group or device level. The most specific level wins (device, then device group, then global, then the default of *denied*); "inherited" falls through to the next level. A user also needs normal MeshCentral rights on the device; the plugin permission does not replace them. Full site administrators always pass, as everywhere in MeshCentral.

A user without the tab permission does not see the IT Profile tab at all: it is never added to the device page, and the **Plugins** entry in the device top bar stays hidden unless another plugin adds a tab. The tab appears once the server confirms the permission (usually within a second of opening the device). Changes apply while a Windows device is open, without a page reload: a newly granted user gets the tab (within about 10 seconds, about 30 seconds after a refusal), and a revoked user loses the tab and any scan result on screen (within about 15 seconds). A revoke is acted on only after two refusals in a row, a few seconds apart, so one failed permission check does not take away a result someone is working on.

## Database (saved profiles)

From 1.4.0 the plugin can keep profiles in its own database: a NeDB file (`plugin-itprofile.db`, the same engine MeshCentral uses by default, whichever database MeshCentral itself runs on) in MeshCentral's data folder.

### What is stored

- **Every completed scan**: the result as the server delivered it, kept per device (the newest 3). Nothing is stored from a scan until it has finished and the user still had the scan permission.
- **Saved forms**, when a user presses **Save**: only what the technician added or changed (record details, edited specifications, changed system values and program ticks, property numbers, dates, costs, sign-offs) together with the scan result it belongs to (the newest 10 per device). The browser never sends scan data; the server attaches the scan it holds itself, so a saved profile cannot contain a scan that no device produced.
- Who saved it and when. Nothing else: no passwords, no tokens, no session data.
- The **Windows product key** is part of the scan result and is stored with it. Set `"storeProductKey": false` (below) to leave it out.

### How it is protected

- **Encrypted at rest.** Every line of the file (records, indexes, deletions) is encrypted and authenticated with AES-256-GCM (a fresh random value for each line). Without the key the file reveals nothing, not even device ids, and a changed line is detected instead of accepted.
- **Key.** Either the environment variable `ITPROFILE_DB_KEY` (64 hexadecimal characters) or the file `plugin-itprofile.key` in MeshCentral's data folder, created on first start with a random key that only its owner can read (permissions `600` on Linux; on Windows, protect the folder with NTFS permissions). **Back the key up with the database: without it the data cannot be read.** Both files live in MeshCentral's data folder, so MeshCentral's own automatic backup copies them together; if backups leave the server, set the key in the environment variable `ITPROFILE_DB_KEY` instead and keep it somewhere else, so that a copy of the database alone is unreadable.
- **Fails closed.** If the file cannot be opened (wrong key, a changed or damaged line, or the key file is missing while the database exists) storage stays off, the file is not modified, a line in the MeshCentral console says why, and scanning works as before. To recover, restore the matching key or a backup; do not delete the file unless you want to lose the data.
- **Access.** Every request is checked on the server against MeshCentral's rights on that device and the `saveRecord`, `runScan` and `deviceTab` permissions. A profile can only be opened on the device it belongs to. Requests count against the same per-session limits as scans; saving and deleting are limited to one per second per session and 120 per hour per user.
- **Not covered:** the encryption detects a changed line but not a removed, reordered or replayed one, so someone who can write the file (without the key) could roll profiles back or delete them; someone with access to the server's running process or to both the file and the key can read the data (the same is true of MeshCentral's own database); and MeshCentral administrators can grant themselves any permission.

### Options

All optional. Put them in `plugin-itprofile.json` in MeshCentral's data folder (read when MeshCentral starts):

```json
{ "database": true, "autoSaveScans": true, "keepScans": 3, "keepForms": 10, "storeProductKey": true }
```

| Option | Default | Meaning |
| --- | --- | --- |
| `database` | `true` | `false` turns the database off completely (no file or key is created). The environment variable `ITPROFILE_DB=off` does the same. |
| `autoSaveScans` | `true` | Store every completed scan. With `false`, only forms that a user saves are stored (using the scan the server still holds in memory). |
| `keepScans` | `3` | Scans kept per device (0 to 20). |
| `keepForms` | `10` | Saved forms kept per device (1 to 100). |
| `storeProductKey` | `true` | `false` removes the product key from stored scans. A key a technician types by hand into the form is that person's data and is stored. |

Values that are not valid fall back to the defaults. The file is compacted automatically every hour. Scans are stored compressed, because NeDB keeps all of its data in memory.

### Operating it

- **Backup**: copy `plugin-itprofile.db` and `plugin-itprofile.key` (or note the environment key) together, while MeshCentral is stopped or from MeshCentral's own backup. **Restore**: put both back and restart MeshCentral.
- **Moving or rotating the key** is not supported in place; to start fresh, stop MeshCentral, move both files away, and start it again.
- **Delete a device's profiles**: the **Delete saved** button, or remove the device's records by restarting with a fresh file. Records of devices that you delete from MeshCentral are not removed automatically.
- Console lines to look for: `IT Profile database: on, encrypted (AES-256-GCM)` or `OFF - <reason>` at start, and `<user> saved a profile of <device>` / `deleted the saved profiles of <device>` for changes.

### What is enforced, and what is not

- **Enforced on the server, for every request:** the user is re-read from MeshCentral, the device and its device group come from MeshCentral's own records (anything the browser sends about them is ignored), and the user needs rights on the device plus the plugin permission (`deviceTab` and `runScan` for a scan).
- **Saved profiles:** see *Database*. They are read and written only on the server, after the same checks as a scan plus the `saveRecord` permission.
- **Results:** each scan gets a one-time random request id. The answer is accepted once, only from the device that was asked, only within 3 minutes, and is delivered only to the session that asked, and only if the user still has the permissions when it arrives. Browsers cannot send agent messages, and agents cannot start scans. Only one scan runs per device at a time.
- **Results are rebuilt on the server:** nothing an agent sends reaches the browser as it arrived. The server keeps only known fields, forces their types, limits their sizes, removes control characters and drops everything else, and the tab escapes every value again when it draws it. A compromised device can therefore return wrong inventory data for itself, but cannot put markup or script into an administrator's page.
- **Limits:** one browser session may send 60 plugin requests per 10 seconds and one scan request per device every 2 seconds; one user may have 10 scans in flight; one scan runs per device at a time.
- **Enforced on the agent:** the agent runs a scan only for the request the plugin's server side builds. A plugin command that MeshCentral routes straight to the agent (`routeToNode`) and the device console command `plugin itprofile` are both refused. The PowerShell script is a fixed string: no value from a request is ever placed in it.
- **Enforced in the tab only:** showing the tab, hiding the scan button, and the print/export window. These run in the user's browser, so they stop normal use but are not a security boundary.
- **Not covered by this plugin:** anything MeshCentral itself allows without going through the plugin, for example a user with MeshCentral console or run-command rights running commands on the device directly. Remove those rights in MeshCentral if that is not wanted. Someone who can open a plugin data tunnel to an agent can still make it start a scan (at most one every 5 seconds), but the result is never delivered to anyone.
- **Failure mode:** if the permission check fails for any reason, access is denied. If this MeshCentral version has no working plugin permission API, only full site administrators can use the plugin.
- **Known MeshCentral issue:** on MeshCentral 1.3.1 with MySQL, saved permissions may fail to load with `parent.db.getPluginPermissions is not a function` (MeshCentral issue #8307). This is a MeshCentral bug that a plugin cannot fix; until it is fixed, grants may not take effect.

After updating, restart MeshCentral and hard-refresh the browser (Ctrl+F5). A cached old tab has no permission checks.

## Inventory collected

### Hardware

- System unit/laptop manufacturer, model, BIOS, and serial number
- Processor and motherboard
- Individual RAM modules, including capacity, speed, manufacturer, available serial number, and **Built-in** or **Removable** status
- Individual storage devices, including model, capacity, media type, health, and the **storage serial number and adapter serial number** (shown as `Storage Serial Number | Adapter Serial Number`, see below)
- Video adapters, optical drives, keyboards, mice, monitors, printers, USB/external drives, webcams, and audio devices
- Manual asset rows for UPS, AVR/AVS, document scanner, barcode scanner, and cash drawer

Each detected physical device is shown on its own row so property number, acquisition date, and acquisition cost can be entered independently.

### System and network information

- Windows edition/version, architecture, Windows product key (decoded from the registry; it appears in the tab and in the printout), image date, and restore-point date
- Computer name, logged-in user, local users, IP address, subnet mask, gateway, and DNS
- Available network interfaces shown as `WiFi`, `LAN`, or `WiFi / LAN`
- USB storage policy and installed software checklist

## Storage serial numbers

Each storage row shows two identifiers, read from separate properties on the device and never swapped or copied into each other:

`Storage Serial Number | Adapter Serial Number`

- With only one of them available, only that value is shown; with neither, `N/A`; with two identical values, the value once.
- The adapter serial number comes from the same disk object (`Get-PhysicalDisk`). If that property is missing, the matching `Get-Disk` object is used, but only when its disk number, serial number and name all agree. If no reliable match exists the adapter serial is left out rather than taken from an unrelated controller.
- Serial numbers are trimmed; control characters, trailing dots and `|` are removed; placeholder values (zeros, `N/A`, `Unknown`, `None`, `To be filled by O.E.M.`) are treated as unavailable.
- **NVMe:** Windows reports the namespace id (`0025_3885_91B2_4C1A`) as the storage serial number and the NVMe controller serial, which is the number printed on the drive's label, as the adapter serial number. On NVMe drives the label number therefore appears after the `|`.
- If `Get-PhysicalDisk` is unavailable, the storage rows come from `Win32_DiskDrive` (no media type, health or adapter serial) and the Collection notes say so.
- Hardware RAID controllers present the logical volume, not the member disks, so that is what is listed.
- External / Flash Drive rows use the same format.

## RAM and storage details

RAM status is determined from SMBIOS/WMI form-factor and locator information:

- **Built-in** — firmware identifies a surface-mounted, soldered, embedded, or onboard module.
- **Removable** — no built-in indicator is reported.

RAM serial numbers are displayed only when firmware returns a usable value. Placeholder values such as `00000000`, `N/A`, `Unknown`, and `Default String` are omitted.

Serial numbers are read from the Windows Storage API (see *Storage serial numbers*). As with all hardware inventory tools, the values ultimately depend on what the device firmware and driver expose to Windows.

## Troubleshooting

If a scan fails or returns incomplete information:

1. Confirm the device is online and running a current MeshCentral agent.
2. Restart MeshCentral after any plugin update.
3. Run `itprofile-debug.ps1` locally on the affected Windows endpoint in an elevated Windows PowerShell prompt (`.\itprofile-debug.ps1`). It is the same endpoint script the plugin sends, in readable form. It prints how long each section took, any notes, then the JSON. The JSON contains the Windows product key: do not share it.
4. Check that CIM/WMI queries such as `Get-CimInstance Win32_PhysicalMemory` and `Get-PhysicalDisk` work on the endpoint.

If a scan never returns, the tab says so after 3 minutes and the device is free again; one scan per device runs at a time, and a second request meanwhile gets "A scan is already running on this device". The MeshCentral server console then shows `IT Profile: scan on <device> got no answer within 180 s and was released`, or `released a scan on <device>: the device reconnected` when the agent connection dropped during the scan. The scan runs in a separate PowerShell process and the agent keeps working while it runs. The script stops each section after its time limit (15 to 60 seconds) and the whole scan after 150 seconds; if PowerShell itself hangs, the agent ends it after 165 seconds and the tab reports it. A slow device shows up in the **Scan timing** line under the form, or by running `itprofile-debug.ps1` locally.

If someone is refused unexpectedly, look for the `IT Profile: refused ...` lines in the MeshCentral server console (each reason is logged once a minute per user and device), and send them along when asking for help. Scan starts are logged too (`IT Profile: scan started by ...`).

## License

This project is licensed under the [Apache License 2.0](LICENSE).

## Development

- `tools/collect.ps1` is the source of the endpoint script. `node tools/build-agent.js` flattens it into `modules_meshcore/itprofile.js` (it is sent to `powershell -Command -` as one line) and regenerates `itprofile-debug.ps1`. Edit `collect.ps1`, never the generated block. Rules for editing are at the top of that file.
- `tests/` holds the test suite (`cd tests && npm install && npm test`). The PowerShell tests need PowerShell 7 (`PWSH=/path/to/pwsh`) and run the real endpoint script against mocked Windows cmdlets; the agent tests need a MeshAgent built from [Ylianst/MeshAgent](https://github.com/Ylianst/MeshAgent) (`MESHAGENT=/path/to/meshagent`) and are skipped without one. None of them can replace a scan on real Windows hardware, so the first step of any rollout is to run `itprofile-debug.ps1` on a test device and compare it with what the tab shows.
- `tests/plugins.browser.test.js` registers a second plugin after IT Profile in a real Chrome engine (MeshCentral's tab registration rewrites the HTML of the tab area, which used to disable editing); it needs the same optional packages.
- `tests/database.test.js` tests the database against the real NeDB package (encryption at rest, key handling, tampering, authorization, isolation between devices, retention). `tests/stack.browser.test.js` runs server code, a real NeDB file and a real Chrome together (scan, edit, save, reload, reopen, delete).
- `tests/layout.browser.test.js` checks the page layout in a real Chrome engine; it needs `puppeteer-core` and `@sparticuz/chromium` (listed as optional dependencies) and is skipped without them.
- `tools/benchmark.ps1` times the scan on a Windows endpoint, for comparing releases (see the header of that file).
