# IT Profile inventory collector. Source of truth for the endpoint script embedded in modules_meshcore/itprofile.js
# (tools/build-agent.js flattens it to one line, because it is sent to "powershell -Command -" over stdin).
# Rules for editing: end every statement with a semicolon (a newline is not a separator once flattened) and
# use only full-line comments that start with "#".
$ProgressPreference = 'SilentlyContinue';
$WarningPreference = 'SilentlyContinue';
$ErrorActionPreference = 'SilentlyContinue';
$itpStart = [Diagnostics.Stopwatch]::StartNew();
$itpMaxParallel = 3;
if ([Environment]::ProcessorCount -le 2) { $itpMaxParallel = 2 };
$itpDeadlineMs = 150000;

# Prepended to every section. Each section runs in its own runspace and returns @{ data; warn }.
$itpInit = {
$ProgressPreference = 'SilentlyContinue';
$WarningPreference = 'SilentlyContinue';
$ErrorActionPreference = 'SilentlyContinue';
$warn = New-Object System.Collections.ArrayList;
function Add-Gap([string]$text, $record) {
    $native = '';
    if ($record -and $record.Exception) { $native = [string]$record.Exception.NativeErrorCode };
    if ($native -eq 'NotSupported') { $text = $text + ' (not supported on this device)' };
    [void]$warn.Add($text)
};
function Get-Cim([string]$class, [string]$namespace = 'root\cimv2') {
    $err = $null;
    $result = Get-CimInstance -Namespace $namespace -ClassName $class -OperationTimeoutSec 30 -ErrorAction SilentlyContinue -ErrorVariable err;
    if ($err) { Add-Gap ($class + ' could not be read') $err[0] };
    $result
};
function Get-CleanSerial($value) {
    $s = ([string]$value) -replace '[\x00-\x1F\x7F|]', '';
    $s = ($s -replace '\s+', ' ').Trim().TrimEnd('.').Trim();
    if (-not $s) { return $null };
    if ($s -match '^(?i:[0\s_.\-]+|N/?A|UNKNOWN|NONE|DEFAULT STRING|TO BE FILLED BY O\.E\.M\.?)$') { return $null };
    return $s
};
};

$itpSystem = {
$cs = Get-Cim Win32_ComputerSystem;
$bios = Get-Cim Win32_BIOS;
$enclosure = Get-Cim Win32_SystemEnclosure;
$baseboard = Get-Cim Win32_BaseBoard;
$os = Get-Cim Win32_OperatingSystem;
$cpu = Get-Cim Win32_Processor | Select-Object -First 1;
$laptopChassis = @(8,9,10,11,12,14,18,21,30,31,32);
$isLaptop = $false;
foreach ($ct in $enclosure.ChassisTypes) { if ($laptopChassis -contains $ct) { $isLaptop = $true } };
$builtType = $null;
if ($enclosure) { if ($isLaptop) { $builtType = 'Laptop' } else { $builtType = 'System Unit' } };
$builtCategory = $null;
if ($os) { if ($os.ProductType -eq 1) { $builtCategory = 'Terminal' } else { $builtCategory = 'Server' } };
$procArch = '86-based';
if ([Environment]::Is64BitOperatingSystem) { $procArch = '64-based' };
$loginName = $null;
if ($cs) { $loginName = $cs.UserName };
if (-not $loginName -and $env:USERNAME -and $env:USERNAME -notlike '*$') { $loginName = $env:USERNAME };
$imageDate = $null;
if ($os -and $os.InstallDate) { $imageDate = $os.InstallDate.ToString('yyyy-MM-dd') };
$memTotal = $null;
if ($os -and $os.TotalVisibleMemorySize) { $memTotal = [math]::Round(($os.TotalVisibleMemorySize / 1MB), 2) };
@{ warn = $warn; data = @{
    builtType = $builtType;
    manufacturer = $cs.Manufacturer;
    model = $cs.Model;
    serialNumber = $bios.SerialNumber;
    biosVersion = $bios.SMBIOSBIOSVersion;
    motherboard = @{ manufacturer = $baseboard.Manufacturer; product = $baseboard.Product; serialNumber = $baseboard.SerialNumber };
    cpu = @{ name = $cpu.Name; manufacturer = $cpu.Manufacturer; cores = $cpu.NumberOfCores; logicalProcessors = $cpu.NumberOfLogicalProcessors };
    memoryTotalGB = $memTotal;
    builtCategory = $builtCategory;
    processorType = $procArch;
    operatingSystem = $os.Caption;
    osVersion = $os.Version;
    systemType = $os.OSArchitecture;
    computerName = $cs.Name;
    loginName = $loginName;
    windowsImageDate = $imageDate
} }
};

$itpMemory = {
$modules = @(Get-Cim Win32_PhysicalMemory | ForEach-Object {
    [PSCustomObject]@{
        capacityGB = [math]::Round($_.Capacity / 1GB, 2);
        speedMHz = $_.Speed;
        manufacturer = ([string]$_.Manufacturer).Trim();
        partNumber = ([string]$_.PartNumber).Trim();
        serialNumber = Get-CleanSerial $_.SerialNumber;
        bankLabel = $_.BankLabel;
        deviceLocator = $_.DeviceLocator;
        tag = $_.Tag;
        formFactor = $_.FormFactor
    }
});
@{ warn = $warn; data = @{ memoryModules = $modules } }
};

# Storage Device Serial Number and Storage Adapter Serial Number are read from separate properties and are never
# swapped or copied into each other. The adapter serial is taken from the same Get-PhysicalDisk object; only when
# that property is missing is the matching Get-Disk object used, and only if disk number, serial and name all agree.
$itpStorage = {
$disks = @();
$physical = @();
$err = $null;
try {
    $disks = @(Get-Disk -ErrorAction SilentlyContinue -ErrorVariable err);
    if ($err -and $disks.Count -eq 0) { Add-Gap 'Get-Disk could not be read' $err[0] }
} catch { Add-Gap 'Get-Disk could not be read' $_ };
$err = $null;
try {
    $physical = @(Get-PhysicalDisk -ErrorAction SilentlyContinue -ErrorVariable err);
    if ($err -and $physical.Count -eq 0) { Add-Gap 'Get-PhysicalDisk could not be read' $err[0] }
} catch { Add-Gap 'Get-PhysicalDisk could not be read' $_ };
$storage = @();
foreach ($pd in $physical) {
    $serial = Get-CleanSerial $pd.SerialNumber;
    $adapter = Get-CleanSerial $pd.AdapterSerialNumber;
    if (-not $adapter) {
        $same = @($disks | Where-Object { ([string]$_.Number -eq [string]$pd.DeviceId) -and ((Get-CleanSerial $_.SerialNumber) -eq $serial) -and ($_.FriendlyName -eq $pd.FriendlyName) });
        if ($same.Count -eq 1) { $adapter = Get-CleanSerial $same[0].AdapterSerialNumber }
    };
    if ($adapter -and $serial -and ($adapter -eq $serial)) { $adapter = $null };
    $storage += [PSCustomObject]@{
        model = $pd.FriendlyName;
        sizeGB = [math]::Round($pd.Size / 1GB, 2);
        serialNumber = $serial;
        adapterSerialNumber = $adapter;
        mediaType = [string]$pd.MediaType;
        busType = [string]$pd.BusType;
        healthStatus = [string]$pd.HealthStatus
    }
};
if ($storage.Count -eq 0) {
    $storage = @(Get-Cim Win32_DiskDrive | ForEach-Object {
        [PSCustomObject]@{
            model = $_.Model;
            sizeGB = [math]::Round($_.Size / 1GB, 2);
            serialNumber = Get-CleanSerial $_.SerialNumber;
            adapterSerialNumber = $null;
            mediaType = $null;
            busType = [string]$_.InterfaceType;
            healthStatus = $null
        }
    });
    if ($storage.Count -gt 0) { Add-Gap 'Storage details come from Win32_DiskDrive: media type, health and adapter serial numbers are not available' }
};
$external = @();
foreach ($d in $disks) {
    if ($d.BusType -eq 'USB') {
        $s = Get-CleanSerial $d.SerialNumber;
        $a = Get-CleanSerial $d.AdapterSerialNumber;
        if ($a -and $s -and ($a -eq $s)) { $a = $null };
        $external += [PSCustomObject]@{ model = $d.FriendlyName; sizeGB = [math]::Round($d.Size / 1GB, 2); serialNumber = $s; adapterSerialNumber = $a }
    }
};
@{ warn = $warn; data = @{ storage = $storage; externalDrives = $external } }
};

$itpDevices = {
$video = @(Get-Cim Win32_VideoController | ForEach-Object {
    $vram = $null;
    if ($_.AdapterRAM) { $vram = [math]::Round($_.AdapterRAM / 1GB, 2) };
    [PSCustomObject]@{ name = $_.Name; vramGB = $vram }
});
$optical = @(Get-Cim Win32_CDROMDrive | ForEach-Object { $_.Caption });
$audio = @(Get-Cim Win32_SoundDevice | ForEach-Object { $_.Name });
@{ warn = $warn; data = @{ video = $video; optical = $optical; audioDevices = $audio } }
};

$itpPrinters = {
$printers = @(Get-Cim Win32_Printer | ForEach-Object { $_.Name });
@{ warn = $warn; data = @{ printers = $printers } }
};

$itpMonitors = {
$monitors = @();
foreach ($m in @(Get-Cim WmiMonitorID 'root\wmi')) {
    $mfg = -join ($m.ManufacturerName | Where-Object { $_ -ne 0 } | ForEach-Object { [char]$_ });
    $nm = -join ($m.UserFriendlyName | Where-Object { $_ -ne 0 } | ForEach-Object { [char]$_ });
    $sn = -join ($m.SerialNumberID | Where-Object { $_ -ne 0 } | ForEach-Object { [char]$_ });
    $monitors += [PSCustomObject]@{ manufacturer = $mfg; model = $nm; serialNumber = $sn }
};
@{ warn = $warn; data = @{ monitors = $monitors } }
};

# Keyboard, mouse and webcam all need the PnP device list. It is read once here (v1.3.0 read it once per input
# device plus once for webcams, and Win32_PnPEntity is one of the slowest WMI classes).
$itpPeripherals = {
$keyboards = @(Get-Cim Win32_Keyboard);
$mice = @(Get-Cim Win32_PointingDevice);
$pnpAll = @(Get-Cim Win32_PnPEntity);
function Get-InputLabels($devices, [string]$pnpClass, [string]$fallback) {
    $labels = @();
    foreach ($dev in $devices) {
        $name = [string]$dev.Name;
        if ($dev.Description) { $name = [string]$dev.Description };
        if (-not $name) { $name = $fallback };
        $deviceId = [string]$dev.DeviceID;
        $isWireless = $false;
        if ($deviceId -match '(?i)^BTH|Bluetooth') { $isWireless = $true };
        if (-not $isWireless) {
            foreach ($p in $pnpAll) {
                if ($p.DeviceID -eq $deviceId -or ($p.PNPClass -eq $pnpClass -and $p.Name -eq $name)) {
                    if (([string]$p.DeviceID) -match '(?i)^BTH' -or ([string]$p.Name) -match '(?i)Bluetooth|Wireless|2\.4.?G|Receiver|Unifying|Bolt') { $isWireless = $true };
                    break
                }
            }
        };
        if ($isWireless) { $labels += ($name + ' (Wireless)') } else { $labels += ($name + ' (Wired)') }
    };
    if ($labels.Count -gt 0) { return (($labels | Select-Object -Unique) -join ', ') };
    return $null
};
$keyboard = Get-InputLabels $keyboards 'Keyboard' 'Keyboard';
$pointing = Get-InputLabels $mice 'Mouse' 'Pointing Device';
$webcam = @($pnpAll | Where-Object { $_.Name -match 'camera|webcam' } | ForEach-Object { $_.Name } | Select-Object -Unique);
@{ warn = $warn; data = @{ keyboard = $keyboard; pointingDevice = $pointing; webcam = $webcam } }
};

$itpNetwork = {
$adapters = @();
$adaptersOk = $true;
$err = $null;
try {
    $adapters = @(Get-NetAdapter -Physical -ErrorAction SilentlyContinue -ErrorVariable err);
    if ($err -and $adapters.Count -eq 0) { $adaptersOk = $false; Add-Gap 'Get-NetAdapter could not be read' $err[0] }
} catch { $adaptersOk = $false; Add-Gap 'Get-NetAdapter could not be read' $_ };
$hasWifi = @($adapters | Where-Object { $_.NdisPhysicalMedium -eq 9 -or $_.Name -match 'wi-?fi|wireless' -or $_.InterfaceDescription -match 'wi-?fi|wireless' }).Count -gt 0;
$hasLan = @($adapters | Where-Object { ($_.MediaType -eq '802.3' -or $_.NdisPhysicalMedium -eq 14) -and $_.Name -notmatch 'wi-?fi|wireless' -and $_.InterfaceDescription -notmatch 'wi-?fi|wireless' }).Count -gt 0;
$types = @();
if ($hasWifi) { $types += 'WiFi' };
if ($hasLan) { $types += 'LAN' };
$connType = $null;
if ($types.Count -gt 0) { $connType = $types -join ' / ' } elseif ($adaptersOk) { $connType = 'Not detected' };
$active = $null;
$err = $null;
try {
    $active = Get-NetIPConfiguration -ErrorAction SilentlyContinue -ErrorVariable err | Where-Object { $_.IPv4DefaultGateway -ne $null -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1;
    if ($err -and -not $active) { Add-Gap 'Get-NetIPConfiguration could not be read' $err[0] }
} catch { Add-Gap 'Get-NetIPConfiguration could not be read' $_ };
$ipv4 = $null; $gateway = $null; $dns = $null; $subnet = $null;
if ($active) {
    $ipv4 = ($active.IPv4Address | Select-Object -First 1).IPAddress;
    $gateway = ($active.IPv4DefaultGateway | Select-Object -First 1).NextHop;
    $dns = ($active.DNSServer | Where-Object { $_.AddressFamily -eq 2 } | Select-Object -First 1).ServerAddresses -join ', ';
    $prefixLen = ($active.IPv4Address | Select-Object -First 1).PrefixLength;
    if ($prefixLen) { $subnet = ([System.Net.IPAddress]([math]::Pow(2,32) - [math]::Pow(2,32-$prefixLen))).IPAddressToString }
};
@{ warn = $warn; data = @{ connectionType = $connType; ipv4Address = $ipv4; subnetMask = $subnet; defaultGateway = $gateway; preferredDNS = $dns } }
};

$itpAccounts = {
$adminNames = @();
$err = $null;
try {
    $adminNames = @(Get-LocalGroupMember -SID 'S-1-5-32-544' -ErrorAction SilentlyContinue -ErrorVariable err | ForEach-Object { $_.Name });
    if ($err) { Add-Gap 'Administrators group membership could not be fully read' $err[0] }
} catch { Add-Gap 'Administrators group membership could not be read' $_ };
$localUsers = @();
$err = $null;
try {
    $allUsers = @(Get-LocalUser -ErrorAction SilentlyContinue -ErrorVariable err);
    if ($err -and $allUsers.Count -eq 0) { Add-Gap 'Local user accounts could not be read' $err[0] };
    foreach ($u in $allUsers) {
        if ($u.Enabled -eq $true) { $localUsers += [PSCustomObject]@{ name = $u.Name; isAdmin = ($adminNames -contains ($env:COMPUTERNAME + '\' + $u.Name)) } }
    }
} catch { Add-Gap 'Local user accounts could not be read' $_ };
$usb = $null;
try {
    $usbStart = (Get-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Services\USBSTOR' -Name Start -ErrorAction Stop).Start;
    if ($usbStart -eq 4) { $usb = 'Disabled' } else { $usb = 'Enabled' }
} catch { Add-Gap 'USB storage policy could not be read' $_ };
@{ warn = $warn; data = @{ localUsers = $localUsers; usbStorage = $usb } }
};

# HKEY_USERS\* replaces HKCU: the agent runs as SYSTEM, so HKCU is SYSTEM's own hive and per-user installs
# (Viber, Zoom, AnyDesk, ...) were never seen.
$itpSoftware = {
$paths = @(
    'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'Registry::HKEY_USERS\*\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
);
$apps = New-Object System.Collections.ArrayList;
foreach ($p in $paths) {
    try {
        foreach ($i in @(Get-ItemProperty -Path $p -ErrorAction SilentlyContinue)) {
            if ($i.DisplayName) { [void]$apps.Add([PSCustomObject]@{ name = [string]$i.DisplayName; version = [string]$i.DisplayVersion }) }
        }
    } catch { Add-Gap 'A software registry location could not be read' $_ }
};
if ($apps.Count -eq 0) { Add-Gap 'No installed software entries could be read' };
$installed = @($apps | Sort-Object name -Unique);
$checklist = @(
    'Visual Basic 6(Manual Check)', 'AnyDesk', 'Google Chrome', 'Foxit PDF Reader', 'HWiNFO', 'WPS', 'Zoom', '7-Zip', 'Hamachi',
    'MySQL Connector', 'Google Drive', 'pCloud', 'MySQL Tools', 'MySQL Server', 'SmartPSS', 'Viber', 'WhatsApp', 'SIDConnect',
    'FortiClient', 'Wazuh', 'MySQL Connector Net', 'Microsoft Access Database Engine', 'SAP Crystal Reports Runtime', 'DigitalPersona'
);
$checklistResult = @{};
if ($apps.Count -gt 0) {
    foreach ($item in $checklist) {
        $pattern = [Regex]::Escape($item);
        $hit = $null;
        foreach ($app in $installed) { if ($app.name -match $pattern) { $hit = $app; break } };
        if ($hit) { $checklistResult[$item] = [string]$hit.version } else { $checklistResult[$item] = $null }
    }
};
@{ warn = $warn; data = @{ installedSoftwareChecklist = $checklistResult; installedSoftwareAll = $installed } }
};

$itpRestore = {
$restorePointDate = $null;
try {
    $rp = Get-ComputerRestorePoint -ErrorAction Stop | Sort-Object CreationTime -Descending | Select-Object -First 1;
    if ($rp) { $restorePointDate = $rp.ConvertToDateTime($rp.CreationTime).ToString('yyyy-MM-dd HH:mm:ss') }
} catch { Add-Gap 'Restore points could not be read' $_ };
@{ warn = $warn; data = @{ restorePointDate = $restorePointDate } }
};

# Reads DigitalProductId from the registry. v1.3.0 went through WMI to the computer's own name (ping first, then a
# remote-style DCOM call) and its decoder skipped the top byte, which is wrong for Windows 8 and later keys.
$itpProductKey = {
$productKey = 'Not retrievable - check Settings > Activation';
try {
    $raw = (Get-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' -Name DigitalProductId -ErrorAction Stop).DigitalProductId;
    if ($raw -and $raw.Length -ge 67) {
        $b = [byte[]]$raw[52..66];
        $hasN = (($b[14] -band 8) -ne 0);
        $b[14] = [byte]($b[14] -band 247);
        $map = 'BCDFGHJKMPQRTVWXY2346789';
        $key = '';
        $last = 0;
        for ($i = 24; $i -ge 0; $i--) {
            $r = 0;
            for ($j = 14; $j -ge 0; $j--) {
                $r = ($r * 256) + $b[$j];
                $b[$j] = [byte][math]::Floor($r / 24);
                $r = $r % 24
            };
            $key = [string]$map[$r] + $key;
            $last = $r
        };
        if ($hasN) { $key = $key.Substring(1).Insert($last, 'N') };
        for ($i = 5; $i -lt $key.Length; $i += 6) { $key = $key.Insert($i, '-') };
        $productKey = $key
    } else { Add-Gap 'Windows product key data is not present' }
} catch { Add-Gap 'Windows product key could not be read' $_ };
@{ warn = $warn; data = @{ productKey = $productKey } }
};

# lane 'module' sections use cmdlets from auto-loaded modules (Storage, NetAdapter, NetTCPIP, LocalAccounts); only one
# of them runs at a time so that two runspaces never load a module simultaneously. limit = seconds for that section.
$itpSections = [ordered]@{
    storage = @{ lane = 'module'; limit = 60; body = $itpStorage };
    software = @{ lane = 'cim'; limit = 60; body = $itpSoftware };
    peripherals = @{ lane = 'cim'; limit = 60; body = $itpPeripherals };
    network = @{ lane = 'module'; limit = 45; body = $itpNetwork };
    accounts = @{ lane = 'module'; limit = 45; body = $itpAccounts };
    system = @{ lane = 'cim'; limit = 60; body = $itpSystem };
    memory = @{ lane = 'cim'; limit = 45; body = $itpMemory };
    devices = @{ lane = 'cim'; limit = 45; body = $itpDevices };
    monitors = @{ lane = 'cim'; limit = 30; body = $itpMonitors };
    printers = @{ lane = 'cim'; limit = 30; body = $itpPrinters };
    restore = @{ lane = 'cim'; limit = 30; body = $itpRestore };
    productKey = @{ lane = 'cim'; limit = 15; body = $itpProductKey }
};

try {
    $itpData = @{};
    $itpStatus = @{};
    $itpTimings = @{};
    $itpWarnings = New-Object System.Collections.ArrayList;
    $itpPending = New-Object System.Collections.ArrayList;
    foreach ($n in $itpSections.Keys) { [void]$itpPending.Add($n) };
    $itpRunning = @{};
    $itpPool = [runspacefactory]::CreateRunspacePool(1, $itpSections.Count);
    $itpPool.Open();
    while ($itpPending.Count -gt 0 -or $itpRunning.Count -gt 0) {
        if ($itpStart.ElapsedMilliseconds -gt $itpDeadlineMs) {
            foreach ($n in @($itpRunning.Keys)) {
                [void]$itpRunning[$n].ps.BeginStop($null, $null);
                $itpStatus[$n] = 'timeout';
                $itpTimings[$n] = $itpStart.ElapsedMilliseconds - $itpRunning[$n].started;
                [void]$itpWarnings.Add($n + ': stopped, the overall time limit was reached')
            };
            $itpRunning.Clear();
            foreach ($n in @($itpPending)) { $itpStatus[$n] = 'timeout'; [void]$itpWarnings.Add($n + ': not started, the overall time limit was reached') };
            $itpPending.Clear();
            break
        };
        foreach ($n in @($itpPending)) {
            if ($itpRunning.Count -ge $itpMaxParallel) { break };
            if ($itpSections[$n].lane -eq 'module') {
                $busy = $false;
                foreach ($r in @($itpRunning.Keys)) { if ($itpSections[$r].lane -eq 'module') { $busy = $true } };
                if ($busy) { continue }
            };
            $ps = [PowerShell]::Create();
            $ps.RunspacePool = $itpPool;
            [void]$ps.AddScript($itpInit.ToString() + $itpSections[$n].body.ToString());
            $itpRunning[$n] = @{ ps = $ps; handle = $ps.BeginInvoke(); started = $itpStart.ElapsedMilliseconds };
            $itpPending.Remove($n)
        };
        Start-Sleep -Milliseconds 40;
        foreach ($n in @($itpRunning.Keys)) {
            $job = $itpRunning[$n];
            $ms = $itpStart.ElapsedMilliseconds - $job.started;
            if ($job.handle.IsCompleted) {
                try {
                    $out = @($job.ps.EndInvoke($job.handle));
                    $res = $out[$out.Count - 1];
                    if (-not $res -or -not $res.data) { throw 'The section returned no data.' };
                    foreach ($k in @($res.data.Keys)) { $itpData[$k] = $res.data[$k] };
                    if ($res.warn.Count -gt 0) {
                        $itpStatus[$n] = 'partial';
                        foreach ($w in $res.warn) { [void]$itpWarnings.Add($n + ': ' + $w) }
                    } else { $itpStatus[$n] = 'ok' }
                } catch {
                    $itpStatus[$n] = 'failed';
                    [void]$itpWarnings.Add($n + ': collection failed')
                };
                $job.ps.Dispose()
            } elseif ($ms -gt ($itpSections[$n].limit * 1000)) {
                [void]$job.ps.BeginStop($null, $null);
                $itpStatus[$n] = 'timeout';
                [void]$itpWarnings.Add($n + ': timed out after ' + $itpSections[$n].limit + ' s');
            } else { continue };
            $itpTimings[$n] = $ms;
            $itpRunning.Remove($n)
        }
    };
    $itpData.scanStatus = $itpStatus;
    $itpData.scanTimings = $itpTimings;
    $itpData.scanDurationMs = $itpStart.ElapsedMilliseconds;
    $itpData.scanWarnings = @($itpWarnings);
    $itpData.collectedAt = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss');
    $itpJson = $itpData | ConvertTo-Json -Compress -Depth 6;
    $itpJson = [Regex]::Replace($itpJson, '[^\x20-\x7E]', [Text.RegularExpressions.MatchEvaluator]{ param($m) ('\u{0:x4}' -f [int][char]$m.Value) });
} catch {
    $itpJson = (@{ error = ('The inventory script failed: ' + ([string]$_.Exception.Message)); collectedAt = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss') } | ConvertTo-Json -Compress);
    $itpJson = [Regex]::Replace($itpJson, '[^\x20-\x7E]', [Text.RegularExpressions.MatchEvaluator]{ param($m) ('\u{0:x4}' -f [int][char]$m.Value) });
};
if ($Global:ItpDebug -eq $true) {
    Write-Host ('Total: ' + $itpStart.ElapsedMilliseconds + ' ms');
    foreach ($n in @($itpStatus.Keys | Sort-Object)) { Write-Host ('{0,-12} {1,-8} {2,7} ms' -f $n, $itpStatus[$n], $itpTimings[$n]) };
    foreach ($w in @($itpWarnings)) { Write-Host ('  note: ' + $w) };
    $itpJson
} else {
    [Console]::Out.Write($itpJson + [Environment]::NewLine + '#ITPROFILE-END#');
    [Console]::Out.Flush();
    [Environment]::Exit(0)
}
