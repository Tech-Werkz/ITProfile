/**
 * @description MeshCentral IT Profile Plugin - Agent Side
 * @note Runs in MeshCore (duktape) - ES5 compliant. All code and comments in English.
 */

"use strict";

var mesh;
var obj = this;

// Time limits, innermost first: the script stops itself at 150 s (tools/collect.ps1), this agent kills PowerShell at
// 165 s, the server gives up at 180 s and the browser tab at 190 s, so each outer layer only acts if the inner one failed.
var WATCHDOG_MS = 165000;
var END_MARK = '#ITPROFILE-END#';
var MAX_OUTPUT_CHARS = 3 * 1024 * 1024;

var lastScanStart = 0;
var scan = null;    // the scan that is running now: { reqid, job }. Kept at module level so the child process is not garbage collected.

/**
 * Entry point called by the MeshCore engine for every plugin message.
 *
 * Only the plugin's own server-side request is accepted. MeshCentral can hand an agent a plugin
 * message by two other routes that never pass the server-side permission check: a browser command
 * flagged routeToNode, and the device console ("plugin itprofile ..."). Both are refused here.
 */
function consoleaction(args, rights, sessionid, parent) {
    if (args != null && typeof args['_'] !== 'undefined') {
        return 'IT Profile has no console commands. Use the IT Profile tab on the device.';
    }

    if (rights != null || sessionid != null || !isServerRequest(args)) {
        return;
    }

    mesh = parent;

    // A scan is already running (for example the server released the older request because the device reconnected).
    // Do not start a second PowerShell: the running scan answers the newest request, which is the only one the server accepts.
    if (scan != null) {
        scan.reqid = args.reqid;
        return;
    }

    // Scans are heavy (PowerShell + WMI), so do not chain them back to back.
    var now = new Date().getTime();

    if (lastScanStart != 0 && (now - lastScanStart) < 5000) {
        sendResult('inventoryError', false, null, 'A scan ran moments ago. Try again in a few seconds.', args.reqid);
        return;
    }

    lastScanStart = now;
    doGetInventory(args.reqid);
}

/**
 * True only for the request the plugin's server side builds after it has checked the user.
 * That request carries a one-time reqid and none of the fields MeshCentral adds when it routes a
 * browser command to the agent (userid, username, sessionid, rights).
 */
function isServerRequest(args) {
    if (args == null || typeof args !== 'object') { return false; }
    if (args.action !== 'plugin' || args.plugin !== 'itprofile' || args.pluginaction !== 'getInventory') { return false; }
    if (typeof args.reqid !== 'string' || !/^[0-9a-f]{32}$/.test(args.reqid)) { return false; }
    if (args.userid != null || args.username != null || args.sessionid != null || args.rights != null) { return false; }
    return true;
}

/**
 * Runs the inventory script in PowerShell without blocking the agent.
 *
 * v1.3.0 used child.waitExit(), which keeps only timers and child processes alive: for the whole scan the agent
 * stopped serving its server connection, and nothing could end a PowerShell that hung. Here the agent stays
 * responsive, the output is complete as soon as the script's end marker arrives, and a watchdog kills PowerShell
 * if it has not finished in WATCHDOG_MS. The script is a fixed string: nothing from the server or the browser is
 * ever placed in it.
 *
 * callback(failure, stdout, stderr): failure is null on success, otherwise a short text such as 'timeout'.
 */
function runPowerShell(command, callback) {
    var job = { child: null, chunks: [], size: 0, err: '', done: false, timer: null, grace: null };

    // MeshCore throws "Invalid Parameter" when a timer is cleared from inside its own callback, so timers are
    // always released through this guarded helper, and a timer that is firing is forgotten before finish() runs.
    function release(name) {
        var t = job[name];
        job[name] = null;
        if (t) { try { clearTimeout(t); } catch (clearErr) { } }
    }

    function finish(failure) {
        if (job.done) { return; }
        job.done = true;
        release('timer');
        release('grace');
        if (failure != null) { try { job.child.kill(); } catch (killErr) { } }
        try { callback(failure, job.chunks.join(''), job.err); } catch (cbErr) { }
    }

    try {
        job.child = require('child_process').execFile(
            process.env['windir'] + '\\system32\\WindowsPowerShell\\v1.0\\powershell.exe',
            ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-']
        );

        job.child.stdout.on('data', function (chunk) {
            if (job.done) { return; }
            var text = chunk.toString();
            job.chunks.push(text);
            job.size += text.length;
            if (job.size > MAX_OUTPUT_CHARS) { finish('output too large'); return; }
            // The marker is written last; look for it only in the newest text (it may straddle two chunks).
            var tail = (job.chunks.length > 1) ? (job.chunks[job.chunks.length - 2].slice(-END_MARK.length) + text) : text;
            if (tail.indexOf(END_MARK) >= 0) { finish(null); }
        });

        job.child.stderr.on('data', function (chunk) {
            if (job.err.length < 2000) { job.err += chunk.toString(); }
        });

        job.child.on('exit', function (code) {
            // The exit event can arrive before the last output: give the pipe a moment, then decide.
            if (job.done || job.grace) { return; }
            job.grace = setTimeout(function () {
                job.grace = null;
                finish(job.chunks.join('').indexOf(END_MARK) >= 0 ? null : ('PowerShell exited with code ' + code + ' before the scan finished.'));
            }, 1500);
        });

        job.timer = setTimeout(function () { job.timer = null; finish('timeout'); }, WATCHDOG_MS);

        // "-Command -" makes PowerShell read the script from standard input.
        job.child.stdin.write(command);
        job.child.stdin.write('\r\nexit\r\n');
    } catch (e) {
        finish('Could not start PowerShell: ' + ((e && e.message) ? e.message : e));
    }

    return job;
}

/**
 * Sends the result to the server. The server matches it to the request by reqid and to the device
 * by the agent connection it arrived on, so nothing else identifies the requester here.
 */
function sendResult(action, success, data, message, reqid) {
    mesh.SendCommand({
        action: 'plugin',
        plugin: 'itprofile',
        pluginaction: action,
        success: success,
        data: data,
        message: message,
        reqid: reqid
    });
}

// The endpoint script. It is generated from tools/collect.ps1 and sent to PowerShell as one line.
// BEGIN GENERATED (tools/build-agent.js from tools/collect.ps1). Do not edit by hand.
var SCRIPT_LINES = [
    "$ProgressPreference = 'SilentlyContinue';",
    "$WarningPreference = 'SilentlyContinue';",
    "$ErrorActionPreference = 'SilentlyContinue';",
    "$itpStart = [Diagnostics.Stopwatch]::StartNew();",
    "$itpMaxParallel = 3;",
    "if ([Environment]::ProcessorCount -le 2) { $itpMaxParallel = 2 };",
    "$itpDeadlineMs = 150000;",
    "$itpInit = {",
    "$ProgressPreference = 'SilentlyContinue';",
    "$WarningPreference = 'SilentlyContinue';",
    "$ErrorActionPreference = 'SilentlyContinue';",
    "$warn = New-Object System.Collections.ArrayList;",
    "function Add-Gap([string]$text, $record) {",
    "$native = '';",
    "if ($record -and $record.Exception) { $native = [string]$record.Exception.NativeErrorCode };",
    "if ($native -eq 'NotSupported') { $text = $text + ' (not supported on this device)' };",
    "[void]$warn.Add($text)",
    "};",
    "function Get-Cim([string]$class, [string]$namespace = 'root\\cimv2') {",
    "$err = $null;",
    "$result = Get-CimInstance -Namespace $namespace -ClassName $class -OperationTimeoutSec 30 -ErrorAction SilentlyContinue -ErrorVariable err;",
    "if ($err) { Add-Gap ($class + ' could not be read') $err[0] };",
    "$result",
    "};",
    "function Get-CleanSerial($value) {",
    "$s = ([string]$value) -replace '[\\x00-\\x1F\\x7F|]', '';",
    "$s = ($s -replace '\\s+', ' ').Trim().TrimEnd('.').Trim();",
    "if (-not $s) { return $null };",
    "if ($s -match '^(?i:[0\\s_.\\-]+|N/?A|UNKNOWN|NONE|DEFAULT STRING|TO BE FILLED BY O\\.E\\.M\\.?)$') { return $null };",
    "return $s",
    "};",
    "};",
    "$itpSystem = {",
    "$cs = Get-Cim Win32_ComputerSystem;",
    "$bios = Get-Cim Win32_BIOS;",
    "$enclosure = Get-Cim Win32_SystemEnclosure;",
    "$baseboard = Get-Cim Win32_BaseBoard;",
    "$os = Get-Cim Win32_OperatingSystem;",
    "$cpu = Get-Cim Win32_Processor | Select-Object -First 1;",
    "$laptopChassis = @(8,9,10,11,12,14,18,21,30,31,32);",
    "$isLaptop = $false;",
    "foreach ($ct in $enclosure.ChassisTypes) { if ($laptopChassis -contains $ct) { $isLaptop = $true } };",
    "$builtType = $null;",
    "if ($enclosure) { if ($isLaptop) { $builtType = 'Laptop' } else { $builtType = 'System Unit' } };",
    "$builtCategory = $null;",
    "if ($os) { if ($os.ProductType -eq 1) { $builtCategory = 'Terminal' } else { $builtCategory = 'Server' } };",
    "$procArch = '86-based';",
    "if ([Environment]::Is64BitOperatingSystem) { $procArch = '64-based' };",
    "$loginName = $null;",
    "if ($cs) { $loginName = $cs.UserName };",
    "if (-not $loginName -and $env:USERNAME -and $env:USERNAME -notlike '*$') { $loginName = $env:USERNAME };",
    "$imageDate = $null;",
    "if ($os -and $os.InstallDate) { $imageDate = $os.InstallDate.ToString('yyyy-MM-dd') };",
    "$memTotal = $null;",
    "if ($os -and $os.TotalVisibleMemorySize) { $memTotal = [math]::Round(($os.TotalVisibleMemorySize / 1MB), 2) };",
    "@{ warn = $warn; data = @{",
    "builtType = $builtType;",
    "manufacturer = $cs.Manufacturer;",
    "model = $cs.Model;",
    "serialNumber = $bios.SerialNumber;",
    "biosVersion = $bios.SMBIOSBIOSVersion;",
    "motherboard = @{ manufacturer = $baseboard.Manufacturer; product = $baseboard.Product; serialNumber = $baseboard.SerialNumber };",
    "cpu = @{ name = $cpu.Name; manufacturer = $cpu.Manufacturer; cores = $cpu.NumberOfCores; logicalProcessors = $cpu.NumberOfLogicalProcessors };",
    "memoryTotalGB = $memTotal;",
    "builtCategory = $builtCategory;",
    "processorType = $procArch;",
    "operatingSystem = $os.Caption;",
    "osVersion = $os.Version;",
    "systemType = $os.OSArchitecture;",
    "computerName = $cs.Name;",
    "loginName = $loginName;",
    "windowsImageDate = $imageDate",
    "} }",
    "};",
    "$itpMemory = {",
    "$modules = @(Get-Cim Win32_PhysicalMemory | ForEach-Object {",
    "[PSCustomObject]@{",
    "capacityGB = [math]::Round($_.Capacity / 1GB, 2);",
    "speedMHz = $_.Speed;",
    "manufacturer = ([string]$_.Manufacturer).Trim();",
    "partNumber = ([string]$_.PartNumber).Trim();",
    "serialNumber = Get-CleanSerial $_.SerialNumber;",
    "bankLabel = $_.BankLabel;",
    "deviceLocator = $_.DeviceLocator;",
    "tag = $_.Tag;",
    "formFactor = $_.FormFactor",
    "}",
    "});",
    "@{ warn = $warn; data = @{ memoryModules = $modules } }",
    "};",
    "$itpStorage = {",
    "$disks = @();",
    "$physical = @();",
    "$err = $null;",
    "try {",
    "$disks = @(Get-Disk -ErrorAction SilentlyContinue -ErrorVariable err);",
    "if ($err -and $disks.Count -eq 0) { Add-Gap 'Get-Disk could not be read' $err[0] }",
    "} catch { Add-Gap 'Get-Disk could not be read' $_ };",
    "$err = $null;",
    "try {",
    "$physical = @(Get-PhysicalDisk -ErrorAction SilentlyContinue -ErrorVariable err);",
    "if ($err -and $physical.Count -eq 0) { Add-Gap 'Get-PhysicalDisk could not be read' $err[0] }",
    "} catch { Add-Gap 'Get-PhysicalDisk could not be read' $_ };",
    "$storage = @();",
    "foreach ($pd in $physical) {",
    "$serial = Get-CleanSerial $pd.SerialNumber;",
    "$adapter = Get-CleanSerial $pd.AdapterSerialNumber;",
    "if (-not $adapter) {",
    "$same = @($disks | Where-Object { ([string]$_.Number -eq [string]$pd.DeviceId) -and ((Get-CleanSerial $_.SerialNumber) -eq $serial) -and ($_.FriendlyName -eq $pd.FriendlyName) });",
    "if ($same.Count -eq 1) { $adapter = Get-CleanSerial $same[0].AdapterSerialNumber }",
    "};",
    "if ($adapter -and $serial -and ($adapter -eq $serial)) { $adapter = $null };",
    "$storage += [PSCustomObject]@{",
    "model = $pd.FriendlyName;",
    "sizeGB = [math]::Round($pd.Size / 1GB, 2);",
    "serialNumber = $serial;",
    "adapterSerialNumber = $adapter;",
    "mediaType = [string]$pd.MediaType;",
    "busType = [string]$pd.BusType;",
    "healthStatus = [string]$pd.HealthStatus",
    "}",
    "};",
    "if ($storage.Count -eq 0) {",
    "$storage = @(Get-Cim Win32_DiskDrive | ForEach-Object {",
    "[PSCustomObject]@{",
    "model = $_.Model;",
    "sizeGB = [math]::Round($_.Size / 1GB, 2);",
    "serialNumber = Get-CleanSerial $_.SerialNumber;",
    "adapterSerialNumber = $null;",
    "mediaType = $null;",
    "busType = [string]$_.InterfaceType;",
    "healthStatus = $null",
    "}",
    "});",
    "if ($storage.Count -gt 0) { Add-Gap 'Storage details come from Win32_DiskDrive: media type, health and adapter serial numbers are not available' }",
    "};",
    "$external = @();",
    "foreach ($d in $disks) {",
    "if ($d.BusType -eq 'USB') {",
    "$s = Get-CleanSerial $d.SerialNumber;",
    "$a = Get-CleanSerial $d.AdapterSerialNumber;",
    "if ($a -and $s -and ($a -eq $s)) { $a = $null };",
    "$external += [PSCustomObject]@{ model = $d.FriendlyName; sizeGB = [math]::Round($d.Size / 1GB, 2); serialNumber = $s; adapterSerialNumber = $a }",
    "}",
    "};",
    "@{ warn = $warn; data = @{ storage = $storage; externalDrives = $external } }",
    "};",
    "$itpDevices = {",
    "$video = @(Get-Cim Win32_VideoController | ForEach-Object {",
    "$vram = $null;",
    "if ($_.AdapterRAM) { $vram = [math]::Round($_.AdapterRAM / 1GB, 2) };",
    "[PSCustomObject]@{ name = $_.Name; vramGB = $vram }",
    "});",
    "$optical = @(Get-Cim Win32_CDROMDrive | ForEach-Object { $_.Caption });",
    "$audio = @(Get-Cim Win32_SoundDevice | ForEach-Object { $_.Name });",
    "@{ warn = $warn; data = @{ video = $video; optical = $optical; audioDevices = $audio } }",
    "};",
    "$itpPrinters = {",
    "$printers = @(Get-Cim Win32_Printer | ForEach-Object { $_.Name });",
    "@{ warn = $warn; data = @{ printers = $printers } }",
    "};",
    "$itpMonitors = {",
    "$monitors = @();",
    "foreach ($m in @(Get-Cim WmiMonitorID 'root\\wmi')) {",
    "$mfg = -join ($m.ManufacturerName | Where-Object { $_ -ne 0 } | ForEach-Object { [char]$_ });",
    "$nm = -join ($m.UserFriendlyName | Where-Object { $_ -ne 0 } | ForEach-Object { [char]$_ });",
    "$sn = -join ($m.SerialNumberID | Where-Object { $_ -ne 0 } | ForEach-Object { [char]$_ });",
    "$monitors += [PSCustomObject]@{ manufacturer = $mfg; model = $nm; serialNumber = $sn }",
    "};",
    "@{ warn = $warn; data = @{ monitors = $monitors } }",
    "};",
    "$itpPeripherals = {",
    "$keyboards = @(Get-Cim Win32_Keyboard);",
    "$mice = @(Get-Cim Win32_PointingDevice);",
    "$pnpAll = @(Get-Cim Win32_PnPEntity);",
    "function Get-InputLabels($devices, [string]$pnpClass, [string]$fallback) {",
    "$labels = @();",
    "foreach ($dev in $devices) {",
    "$name = [string]$dev.Name;",
    "if ($dev.Description) { $name = [string]$dev.Description };",
    "if (-not $name) { $name = $fallback };",
    "$deviceId = [string]$dev.DeviceID;",
    "$isWireless = $false;",
    "if ($deviceId -match '(?i)^BTH|Bluetooth') { $isWireless = $true };",
    "if (-not $isWireless) {",
    "foreach ($p in $pnpAll) {",
    "if ($p.DeviceID -eq $deviceId -or ($p.PNPClass -eq $pnpClass -and $p.Name -eq $name)) {",
    "if (([string]$p.DeviceID) -match '(?i)^BTH' -or ([string]$p.Name) -match '(?i)Bluetooth|Wireless|2\\.4.?G|Receiver|Unifying|Bolt') { $isWireless = $true };",
    "break",
    "}",
    "}",
    "};",
    "if ($isWireless) { $labels += ($name + ' (Wireless)') } else { $labels += ($name + ' (Wired)') }",
    "};",
    "if ($labels.Count -gt 0) { return (($labels | Select-Object -Unique) -join ', ') };",
    "return $null",
    "};",
    "$keyboard = Get-InputLabels $keyboards 'Keyboard' 'Keyboard';",
    "$pointing = Get-InputLabels $mice 'Mouse' 'Pointing Device';",
    "$webcam = @($pnpAll | Where-Object { $_.Name -match 'camera|webcam' } | ForEach-Object { $_.Name } | Select-Object -Unique);",
    "@{ warn = $warn; data = @{ keyboard = $keyboard; pointingDevice = $pointing; webcam = $webcam } }",
    "};",
    "$itpNetwork = {",
    "$adapters = @();",
    "$adaptersOk = $true;",
    "$err = $null;",
    "try {",
    "$adapters = @(Get-NetAdapter -Physical -ErrorAction SilentlyContinue -ErrorVariable err);",
    "if ($err -and $adapters.Count -eq 0) { $adaptersOk = $false; Add-Gap 'Get-NetAdapter could not be read' $err[0] }",
    "} catch { $adaptersOk = $false; Add-Gap 'Get-NetAdapter could not be read' $_ };",
    "$hasWifi = @($adapters | Where-Object { $_.NdisPhysicalMedium -eq 9 -or $_.Name -match 'wi-?fi|wireless' -or $_.InterfaceDescription -match 'wi-?fi|wireless' }).Count -gt 0;",
    "$hasLan = @($adapters | Where-Object { ($_.MediaType -eq '802.3' -or $_.NdisPhysicalMedium -eq 14) -and $_.Name -notmatch 'wi-?fi|wireless' -and $_.InterfaceDescription -notmatch 'wi-?fi|wireless' }).Count -gt 0;",
    "$types = @();",
    "if ($hasWifi) { $types += 'WiFi' };",
    "if ($hasLan) { $types += 'LAN' };",
    "$connType = $null;",
    "if ($types.Count -gt 0) { $connType = $types -join ' / ' } elseif ($adaptersOk) { $connType = 'Not detected' };",
    "$active = $null;",
    "$err = $null;",
    "try {",
    "$active = Get-NetIPConfiguration -ErrorAction SilentlyContinue -ErrorVariable err | Where-Object { $_.IPv4DefaultGateway -ne $null -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1;",
    "if ($err -and -not $active) { Add-Gap 'Get-NetIPConfiguration could not be read' $err[0] }",
    "} catch { Add-Gap 'Get-NetIPConfiguration could not be read' $_ };",
    "$ipv4 = $null; $gateway = $null; $dns = $null; $subnet = $null;",
    "if ($active) {",
    "$ipv4 = ($active.IPv4Address | Select-Object -First 1).IPAddress;",
    "$gateway = ($active.IPv4DefaultGateway | Select-Object -First 1).NextHop;",
    "$dns = ($active.DNSServer | Where-Object { $_.AddressFamily -eq 2 } | Select-Object -First 1).ServerAddresses -join ', ';",
    "$prefixLen = ($active.IPv4Address | Select-Object -First 1).PrefixLength;",
    "if ($prefixLen) { $subnet = ([System.Net.IPAddress]([math]::Pow(2,32) - [math]::Pow(2,32-$prefixLen))).IPAddressToString }",
    "};",
    "@{ warn = $warn; data = @{ connectionType = $connType; ipv4Address = $ipv4; subnetMask = $subnet; defaultGateway = $gateway; preferredDNS = $dns } }",
    "};",
    "$itpAccounts = {",
    "$adminNames = @();",
    "$err = $null;",
    "try {",
    "$adminNames = @(Get-LocalGroupMember -SID 'S-1-5-32-544' -ErrorAction SilentlyContinue -ErrorVariable err | ForEach-Object { $_.Name });",
    "if ($err) { Add-Gap 'Administrators group membership could not be fully read' $err[0] }",
    "} catch { Add-Gap 'Administrators group membership could not be read' $_ };",
    "$localUsers = @();",
    "$err = $null;",
    "try {",
    "$allUsers = @(Get-LocalUser -ErrorAction SilentlyContinue -ErrorVariable err);",
    "if ($err -and $allUsers.Count -eq 0) { Add-Gap 'Local user accounts could not be read' $err[0] };",
    "foreach ($u in $allUsers) {",
    "if ($u.Enabled -eq $true) { $localUsers += [PSCustomObject]@{ name = $u.Name; isAdmin = ($adminNames -contains ($env:COMPUTERNAME + '\\' + $u.Name)) } }",
    "}",
    "} catch { Add-Gap 'Local user accounts could not be read' $_ };",
    "$usb = $null;",
    "try {",
    "$usbStart = (Get-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\USBSTOR' -Name Start -ErrorAction Stop).Start;",
    "if ($usbStart -eq 4) { $usb = 'Disabled' } else { $usb = 'Enabled' }",
    "} catch { Add-Gap 'USB storage policy could not be read' $_ };",
    "@{ warn = $warn; data = @{ localUsers = $localUsers; usbStorage = $usb } }",
    "};",
    "$itpSoftware = {",
    "$paths = @(",
    "'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',",
    "'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',",
    "'Registry::HKEY_USERS\\*\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'",
    ");",
    "$apps = New-Object System.Collections.ArrayList;",
    "foreach ($p in $paths) {",
    "try {",
    "foreach ($i in @(Get-ItemProperty -Path $p -ErrorAction SilentlyContinue)) {",
    "if ($i.DisplayName) { [void]$apps.Add([PSCustomObject]@{ name = [string]$i.DisplayName; version = [string]$i.DisplayVersion }) }",
    "}",
    "} catch { Add-Gap 'A software registry location could not be read' $_ }",
    "};",
    "if ($apps.Count -eq 0) { Add-Gap 'No installed software entries could be read' };",
    "$installed = @($apps | Sort-Object name -Unique);",
    "$checklist = @(",
    "'Visual Basic 6(Manual Check)', 'AnyDesk', 'Google Chrome', 'Foxit PDF Reader', 'HWiNFO', 'WPS', 'Zoom', '7-Zip', 'Hamachi',",
    "'MySQL Connector', 'Google Drive', 'pCloud', 'MySQL Tools', 'MySQL Server', 'SmartPSS', 'Viber', 'WhatsApp', 'SIDConnect',",
    "'FortiClient', 'Wazuh', 'MySQL Connector Net', 'Microsoft Access Database Engine', 'SAP Crystal Reports Runtime', 'DigitalPersona'",
    ");",
    "$checklistResult = @{};",
    "if ($apps.Count -gt 0) {",
    "foreach ($item in $checklist) {",
    "$pattern = [Regex]::Escape($item);",
    "$hit = $null;",
    "foreach ($app in $installed) { if ($app.name -match $pattern) { $hit = $app; break } };",
    "if ($hit) { $checklistResult[$item] = [string]$hit.version } else { $checklistResult[$item] = $null }",
    "}",
    "};",
    "@{ warn = $warn; data = @{ installedSoftwareChecklist = $checklistResult; installedSoftwareAll = $installed } }",
    "};",
    "$itpRestore = {",
    "$restorePointDate = $null;",
    "try {",
    "$rp = Get-ComputerRestorePoint -ErrorAction Stop | Sort-Object CreationTime -Descending | Select-Object -First 1;",
    "if ($rp) { $restorePointDate = $rp.ConvertToDateTime($rp.CreationTime).ToString('yyyy-MM-dd HH:mm:ss') }",
    "} catch { Add-Gap 'Restore points could not be read' $_ };",
    "@{ warn = $warn; data = @{ restorePointDate = $restorePointDate } }",
    "};",
    "$itpProductKey = {",
    "$productKey = 'Not retrievable - check Settings > Activation';",
    "try {",
    "$raw = (Get-ItemProperty -Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion' -Name DigitalProductId -ErrorAction Stop).DigitalProductId;",
    "if ($raw -and $raw.Length -ge 67) {",
    "$b = [byte[]]$raw[52..66];",
    "$hasN = (($b[14] -band 8) -ne 0);",
    "$b[14] = [byte]($b[14] -band 247);",
    "$map = 'BCDFGHJKMPQRTVWXY2346789';",
    "$key = '';",
    "$last = 0;",
    "for ($i = 24; $i -ge 0; $i--) {",
    "$r = 0;",
    "for ($j = 14; $j -ge 0; $j--) {",
    "$r = ($r * 256) + $b[$j];",
    "$b[$j] = [byte][math]::Floor($r / 24);",
    "$r = $r % 24",
    "};",
    "$key = [string]$map[$r] + $key;",
    "$last = $r",
    "};",
    "if ($hasN) { $key = $key.Substring(1).Insert($last, 'N') };",
    "for ($i = 5; $i -lt $key.Length; $i += 6) { $key = $key.Insert($i, '-') };",
    "$productKey = $key",
    "} else { Add-Gap 'Windows product key data is not present' }",
    "} catch { Add-Gap 'Windows product key could not be read' $_ };",
    "@{ warn = $warn; data = @{ productKey = $productKey } }",
    "};",
    "$itpSections = [ordered]@{",
    "storage = @{ lane = 'module'; limit = 60; body = $itpStorage };",
    "software = @{ lane = 'cim'; limit = 60; body = $itpSoftware };",
    "peripherals = @{ lane = 'cim'; limit = 60; body = $itpPeripherals };",
    "network = @{ lane = 'module'; limit = 45; body = $itpNetwork };",
    "accounts = @{ lane = 'module'; limit = 45; body = $itpAccounts };",
    "system = @{ lane = 'cim'; limit = 60; body = $itpSystem };",
    "memory = @{ lane = 'cim'; limit = 45; body = $itpMemory };",
    "devices = @{ lane = 'cim'; limit = 45; body = $itpDevices };",
    "monitors = @{ lane = 'cim'; limit = 30; body = $itpMonitors };",
    "printers = @{ lane = 'cim'; limit = 30; body = $itpPrinters };",
    "restore = @{ lane = 'cim'; limit = 30; body = $itpRestore };",
    "productKey = @{ lane = 'cim'; limit = 15; body = $itpProductKey }",
    "};",
    "try {",
    "$itpData = @{};",
    "$itpStatus = @{};",
    "$itpTimings = @{};",
    "$itpWarnings = New-Object System.Collections.ArrayList;",
    "$itpPending = New-Object System.Collections.ArrayList;",
    "foreach ($n in $itpSections.Keys) { [void]$itpPending.Add($n) };",
    "$itpRunning = @{};",
    "$itpPool = [runspacefactory]::CreateRunspacePool(1, $itpSections.Count);",
    "$itpPool.Open();",
    "while ($itpPending.Count -gt 0 -or $itpRunning.Count -gt 0) {",
    "if ($itpStart.ElapsedMilliseconds -gt $itpDeadlineMs) {",
    "foreach ($n in @($itpRunning.Keys)) {",
    "[void]$itpRunning[$n].ps.BeginStop($null, $null);",
    "$itpStatus[$n] = 'timeout';",
    "$itpTimings[$n] = $itpStart.ElapsedMilliseconds - $itpRunning[$n].started;",
    "[void]$itpWarnings.Add($n + ': stopped, the overall time limit was reached')",
    "};",
    "$itpRunning.Clear();",
    "foreach ($n in @($itpPending)) { $itpStatus[$n] = 'timeout'; [void]$itpWarnings.Add($n + ': not started, the overall time limit was reached') };",
    "$itpPending.Clear();",
    "break",
    "};",
    "foreach ($n in @($itpPending)) {",
    "if ($itpRunning.Count -ge $itpMaxParallel) { break };",
    "if ($itpSections[$n].lane -eq 'module') {",
    "$busy = $false;",
    "foreach ($r in @($itpRunning.Keys)) { if ($itpSections[$r].lane -eq 'module') { $busy = $true } };",
    "if ($busy) { continue }",
    "};",
    "$ps = [PowerShell]::Create();",
    "$ps.RunspacePool = $itpPool;",
    "[void]$ps.AddScript($itpInit.ToString() + $itpSections[$n].body.ToString());",
    "$itpRunning[$n] = @{ ps = $ps; handle = $ps.BeginInvoke(); started = $itpStart.ElapsedMilliseconds };",
    "$itpPending.Remove($n)",
    "};",
    "Start-Sleep -Milliseconds 40;",
    "foreach ($n in @($itpRunning.Keys)) {",
    "$job = $itpRunning[$n];",
    "$ms = $itpStart.ElapsedMilliseconds - $job.started;",
    "if ($job.handle.IsCompleted) {",
    "try {",
    "$out = @($job.ps.EndInvoke($job.handle));",
    "$res = $out[$out.Count - 1];",
    "if (-not $res -or -not $res.data) { throw 'The section returned no data.' };",
    "foreach ($k in @($res.data.Keys)) { $itpData[$k] = $res.data[$k] };",
    "if ($res.warn.Count -gt 0) {",
    "$itpStatus[$n] = 'partial';",
    "foreach ($w in $res.warn) { [void]$itpWarnings.Add($n + ': ' + $w) }",
    "} else { $itpStatus[$n] = 'ok' }",
    "} catch {",
    "$itpStatus[$n] = 'failed';",
    "[void]$itpWarnings.Add($n + ': collection failed')",
    "};",
    "$job.ps.Dispose()",
    "} elseif ($ms -gt ($itpSections[$n].limit * 1000)) {",
    "[void]$job.ps.BeginStop($null, $null);",
    "$itpStatus[$n] = 'timeout';",
    "[void]$itpWarnings.Add($n + ': timed out after ' + $itpSections[$n].limit + ' s');",
    "} else { continue };",
    "$itpTimings[$n] = $ms;",
    "$itpRunning.Remove($n)",
    "}",
    "};",
    "$itpData.scanStatus = $itpStatus;",
    "$itpData.scanTimings = $itpTimings;",
    "$itpData.scanDurationMs = $itpStart.ElapsedMilliseconds;",
    "$itpData.scanWarnings = @($itpWarnings);",
    "$itpData.collectedAt = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss');",
    "$itpJson = $itpData | ConvertTo-Json -Compress -Depth 6;",
    "$itpJson = [Regex]::Replace($itpJson, '[^\\x20-\\x7E]', [Text.RegularExpressions.MatchEvaluator]{ param($m) ('\\u{0:x4}' -f [int][char]$m.Value) });",
    "} catch {",
    "$itpJson = (@{ error = ('The inventory script failed: ' + ([string]$_.Exception.Message)); collectedAt = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss') } | ConvertTo-Json -Compress);",
    "$itpJson = [Regex]::Replace($itpJson, '[^\\x20-\\x7E]', [Text.RegularExpressions.MatchEvaluator]{ param($m) ('\\u{0:x4}' -f [int][char]$m.Value) });",
    "};",
    "if ($Global:ItpDebug -eq $true) {",
    "Write-Host ('Total: ' + $itpStart.ElapsedMilliseconds + ' ms');",
    "foreach ($n in @($itpStatus.Keys | Sort-Object)) { Write-Host ('{0,-12} {1,-8} {2,7} ms' -f $n, $itpStatus[$n], $itpTimings[$n]) };",
    "foreach ($w in @($itpWarnings)) { Write-Host ('  note: ' + $w) };",
    "$itpJson",
    "} else {",
    "[Console]::Out.Write($itpJson + [Environment]::NewLine + '#ITPROFILE-END#');",
    "[Console]::Out.Flush();",
    "[Environment]::Exit(0)",
    "}"
];
// END GENERATED

/**
 * Collects the IT-asset inventory for the "IT Inventory Profile" (SIDC-SS-F-ICT-013) form.
 *
 * Fields that need a physical look at the machine (UPS, AVR/AVS, barcode scanner, cash drawer, document scanner,
 * property tags, acquisition cost) are left for the technician to fill in on the client side.
 *
 * The script collects in independent sections (see tools/collect.ps1). One section failing or timing out is
 * reported in scanStatus / scanWarnings and does not stop the others.
 */
function doGetInventory(reqid) {
    if (process.platform !== 'win32') {
        sendResult('inventoryError', false, null, 'Platform not supported. Windows only.', reqid);
        return;
    }

    scan = { reqid: reqid, job: null };

    var job = runPowerShell(SCRIPT_LINES.join(' '), function (failure, stdout, stderr) {
        var current = scan;
        scan = null;                                  // free the slot first: a result below can never leave it taken
        if (current == null) { return; }
        var answerTo = current.reqid;                 // the newest request, if the server asked again while this ran

        var data = null;
        var cut = (typeof stdout === 'string') ? stdout.indexOf(END_MARK) : -1;
        if (failure == null || cut >= 0) {
            // The JSON object starts at the first "{" and ends where the end marker begins; anything printed before it
            // (terminal control codes, a banner added by some security product) is ignored.
            var start = stdout.indexOf('{');
            try { data = JSON.parse(stdout.substring(start >= 0 ? start : 0, cut >= 0 ? cut : stdout.length)); } catch (parseErr) { data = null; }
        }

        if (data != null && typeof data === 'object' && !data.error) {
            sendResult('inventoryData', true, data, null, answerTo);
            return;
        }

        // Never forward raw script output: it can hold the product key and other inventory data. Say what went wrong.
        var message;
        if (failure === 'timeout') { message = 'The inventory script did not finish within ' + Math.round(WATCHDOG_MS / 1000) + ' seconds and was stopped.'; }
        else if (data != null && data.error) { message = String(data.error); }
        else if (failure != null) { message = String(failure); }
        else { message = 'The inventory script returned data that could not be read.'; }
        var firstError = (typeof stderr === 'string') ? stderr.replace(/[\r\n]+/g, ' ').replace(/^\s+|\s+$/g, '').substring(0, 300) : '';
        if (firstError.length > 0) { message += ' PowerShell said: ' + firstError; }
        sendResult('inventoryError', false, null, message.substring(0, 2000), answerTo);
    });

    if (scan != null) { scan.job = job; }
}

/**
 * Expose functions to the MeshCore engine
 */
module.exports = {
    consoleaction: consoleaction
};
