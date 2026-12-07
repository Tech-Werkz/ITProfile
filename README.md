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

> When updating the plugin, replace **both** `itprofile.js` files, restart MeshCentral, hard-refresh the browser (Ctrl+F5), and run a new scan. The root file renders the tab and enforces the permissions on the server; `modules_meshcore/itprofile.js` collects endpoint data. A mixed old/new pair does not work.

## Using the IT Profile tab

- **Scan Device** collects the inventory. The result stays on screen until you scan again or refresh the browser page: it survives MeshCentral's own device refreshes, the browser tab being in the background, and switching to another device and back (the ten most recent devices are kept; a scan that finishes while another device is open is waiting in its own device's tab). It is dropped if your permission is taken away. While a scan runs the **Scan Device** button stays off and the status line counts the seconds; a rescan keeps the earlier result on screen until the new one arrives, and a failed scan leaves it in place and reports the error in the status line.
- **Edit.** The pencil next to **System Information** and **Software Applications Installed** makes those values editable. Use the check button (or Enter) to save and the cross (or Escape) to cancel. Edited values are underlined; hover to see the scanned value. Hardware specifications are edited by clicking them. The long "All detected installed programs" list is read-only.
- **Print / Export Form** prints what is on screen, including your edits, the record details and the sign-off names.
- Nothing you type or edit is sent to the server or stored; it lives in the browser page until it is refreshed.

## Permissions (default: denied)

**Nobody can use IT Profile until a MeshCentral administrator grants a permission. Every permission defaults to *denied*, including for users who could use the plugin before 1.1.0.**

The plugin registers two permissions with MeshCentral's plugin permission system:

| Permission | Allows |
| --- | --- |
| **IT Profile: View the IT Profile tab on a device** (`deviceTab`) | Open the IT Profile tab on a device. |
| **IT Profile: Run an inventory scan** (`runScan`) | Start a scan, and view or print its result. **Also needs `deviceTab`** (from 1.1.1). |

Grant them in MeshCentral's permissions dialog at the global, device group or device level. The most specific level wins (device, then device group, then global, then the default of *denied*); "inherited" falls through to the next level. A user also needs normal MeshCentral rights on the device; the plugin permission does not replace them. Full site administrators always pass, as everywhere in MeshCentral.

A user without the tab permission does not see the IT Profile tab at all: it is never added to the device page, and the **Plugins** entry in the device top bar stays hidden unless another plugin adds a tab. The tab appears once the server confirms the permission (usually within a second of opening the device). Changes apply while a Windows device is open, without a page reload: a newly granted user gets the tab (within about 10 seconds, about 30 seconds after a refusal), and a revoked user loses the tab and any scan result on screen (within about 15 seconds). A revoke is acted on only after two refusals in a row, a few seconds apart, so one failed permission check does not take away a result someone is working on.

### What is enforced, and what is not

- **Enforced on the server, for every request:** the user is re-read from MeshCentral, the device and its device group come from MeshCentral's own records (anything the browser sends about them is ignored), and the user needs rights on the device plus the plugin permission (`deviceTab` and `runScan` for a scan).
- **Results:** each scan gets a one-time random request id. The answer is accepted once, only from the device that was asked, only within 3 minutes, and is delivered only to the session that asked, and only if the user still has the permissions when it arrives. Browsers cannot send agent messages, and agents cannot start scans. Only one scan runs per device at a time.
- **Enforced on the agent:** the agent runs a scan only for the request the plugin's server side builds. A plugin command that MeshCentral routes straight to the agent (`routeToNode`) and the device console command `plugin itprofile` are both refused.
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
- Individual storage devices, including model, capacity, media type, health, and serial number
- Video adapters, optical drives, keyboards, mice, monitors, printers, USB/external drives, webcams, and audio devices
- Manual asset rows for UPS, AVR/AVS, document scanner, barcode scanner, and cash drawer

Each detected physical device is shown on its own row so property number, acquisition date, and acquisition cost can be entered independently.

### System and network information

- Windows edition/version, architecture, Windows product key (decoded from the registry; it appears in the tab and in the printout), image date, and restore-point date
- Computer name, logged-in user, local users, IP address, subnet mask, gateway, and DNS
- Available network interfaces shown as `WiFi`, `LAN`, or `WiFi / LAN`
- USB storage policy and installed software checklist

## RAM and storage details

RAM status is determined from SMBIOS/WMI form-factor and locator information:

- **Built-in** — firmware identifies a surface-mounted, soldered, embedded, or onboard module.
- **Removable** — no built-in indicator is reported.

RAM serial numbers are displayed only when firmware returns a usable value. Placeholder values such as `00000000`, `N/A`, `Unknown`, and `Default String` are omitted.

NVMe serial numbers are read directly from the Windows Storage API to avoid mismatching an NVMe device with a different controller index. As with all hardware inventory tools, the values ultimately depend on what the device firmware and driver expose to Windows.

## Troubleshooting

If a scan fails or returns incomplete information:

1. Confirm the device is online and running a current MeshCentral agent.
2. Restart MeshCentral after any plugin update.
3. Run `itprofile-debug.ps1` locally on the affected Windows endpoint as an administrator. It is a readable diagnostic version of the endpoint collection script and shows PowerShell errors directly.
4. Check that CIM/WMI queries such as `Get-CimInstance Win32_PhysicalMemory` and `Get-PhysicalDisk` work on the endpoint.

If a scan never returns, the tab says so after 3 minutes and the device is free again; one scan per device runs at a time, and a second request meanwhile gets "A scan is already running on this device". The MeshCentral server console then shows `IT Profile: scan on <device> got no answer within 180 s and was released`, or `released a scan on <device>: the device reconnected` when the agent connection dropped during the scan. The scan runs in PowerShell on the agent's single thread (the agent does nothing else until it ends), so a query that hangs on the endpoint holds the agent up; running `itprofile-debug.ps1` locally and timing it shows how long the scan really takes on that device.

If someone is refused unexpectedly, look for the `IT Profile: refused ...` lines in the MeshCentral server console (each reason is logged once a minute per user and device), and send them along when asking for help. Scan starts are logged too (`IT Profile: scan started by ...`).

## License

This project is licensed under the [Apache License 2.0](LICENSE).