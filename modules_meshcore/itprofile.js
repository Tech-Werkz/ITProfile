/**
 * @description MeshCentral IT Profile Plugin - Agent Side
 * @note Runs in MeshCore (duktape) - ES5 compliant. All code and comments in English.
 */

"use strict";

var mesh;
var obj = this;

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

    // Scans are heavy (PowerShell + WMI) and block this thread, so do not chain them back to back.
    var now = new Date().getTime();

    if (lastScanStart != 0 && (now - lastScanStart) < 5000) {
        sendResult('inventoryError', false, null, 'A scan ran moments ago. Try again in a few seconds.', args.reqid);
        return;
    }

    lastScanStart = now;
    doGetInventory(args.reqid);
}

var lastScanStart = 0;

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
 * Executes a PowerShell command synchronously using waitExit()
 */
function runPowerShell(command, callback) {
    var Xerr = null;
    var Xstdout = '';
    var Xstderr = '';

    try {
        var child = require('child_process').execFile(
            process.env['windir'] +
            '\\system32\\WindowsPowerShell\\v1.0\\powershell.exe',
            [
                '-NoLogo',
                '-NoProfile',
                '-NonInteractive',
                '-ExecutionPolicy',
                'Bypass',
                '-Command',
                '-'
            ]
        );

        if (child && child.stdout) {
            child.stdout.str = '';

            child.stdout.on('data', function (chunk) {
                this.str += chunk.toString();
            });
        }

        if (child && child.stderr) {
            child.stderr.str = '';

            child.stderr.on('data', function (chunk) {
                this.str += chunk.toString();
            });
        }

        /*
         * Send the complete PowerShell script through stdin.
         *
         * Using "-" with -Command tells PowerShell to read
         * the command/script from standard input.
         */
        if (child && child.stdin) {
            child.stdin.write(command);
            child.stdin.write('\r\nexit\r\n');
        }

        /*
         * MeshCore uses waitExit() for synchronous child execution.
         */
        child.waitExit();

        if (
            child &&
            child.stdout &&
            typeof child.stdout.str === 'string'
        ) {
            Xstdout = child.stdout.str.trim();
        }

        if (
            child &&
            child.stderr &&
            typeof child.stderr.str === 'string'
        ) {
            Xstderr = child.stderr.str.trim();
        }

        if (
            child &&
            typeof child.exitCode === 'number' &&
            child.exitCode !== 0
        ) {
            Xerr = child.exitCode;
        }

        callback(Xerr, Xstdout, Xstderr);

    } catch (e) {
        callback(e, null, null);
    }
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

/**
 * Collects a full IT-asset inventory via PowerShell, matching the fields
 * used on the "IT Inventory Profile" (SIDC-SS-F-ICT-013) form as closely
 * as can be determined automatically.
 *
 * Fields that require a physical look at the machine
 * (UPS, AVR/AVS, barcode scanner, cash drawer, document scanner,
 * property tags, acquisition cost, etc.) are intentionally left
 * for the technician to fill in on the client side.
 *
 * Individual queries use -ErrorAction SilentlyContinue so one missing
 * WMI class (e.g. no monitor EDID) doesn't blank out the rest of the
 * report; the outer try/catch is only a last-resort safety net.
 */
function doGetInventory(reqid) {
    if (process.platform !== 'win32') {
        sendResult(
            'inventoryError',
            false,
            null,
            'Platform not supported. Windows only.',
            reqid
        );

        return;
    }

    var psCommand =
        "$ProgressPreference = 'SilentlyContinue'; " +
        "$WarningPreference = 'SilentlyContinue'; " +
        "$ErrorActionPreference = 'SilentlyContinue'; " +

        "try { " +

        "$cs = Get-CimInstance Win32_ComputerSystem; " +
        "$bios = Get-CimInstance Win32_BIOS; " +
        "$enclosure = Get-CimInstance Win32_SystemEnclosure; " +
        "$baseboard = Get-CimInstance Win32_BaseBoard; " +
        "$os = Get-CimInstance Win32_OperatingSystem; " +

        "$laptopChassis = @(8,9,10,11,12,14,18,21,30,31,32); " +
        "$isLaptop = $false; " +

        "foreach ($ct in $enclosure.ChassisTypes) { " +
        "    if ($laptopChassis -contains $ct) { " +
        "        $isLaptop = $true " +
        "    } " +
        "}; " +

        "$builtType = if ($isLaptop) { 'Laptop' } else { 'System Unit' }; " +

        "$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1; " +

        "$cleanSerial = { " +
        "    param($value) " +
        "    $serial = ($value -as [string]).Trim(); " +
        "    if (-not $serial -or $serial -match '^(?i:0+|N/?A|UNKNOWN|NONE|DEFAULT STRING|TO BE FILLED BY O\\.E\\.M\\.)$') { " +
        "        return $null " +
        "    } " +
        "    return $serial " +
        "}; " +

        "$memModules = @( " +
        "    Get-CimInstance Win32_PhysicalMemory | " +
        "    ForEach-Object { " +
        "        [PSCustomObject]@{ " +
        "            capacityGB = [math]::Round($_.Capacity / 1GB, 2); " +
        "            speedMHz = $_.Speed; " +
        "            manufacturer = ($_.Manufacturer -as [string]).Trim(); " +
        "            partNumber = ($_.PartNumber -as [string]).Trim(); " +
        "            serialNumber = & $cleanSerial $_.SerialNumber; " +
        "            bankLabel = $_.BankLabel; " +
        "            deviceLocator = $_.DeviceLocator; " +
        "            tag = $_.Tag; " +
        "            formFactor = $_.FormFactor " +
        "        } " +
        "    } " +
        "); " +

        "$memTotalGB = if ($os -and $os.TotalVisibleMemorySize) { " +
        "    [math]::Round(($os.TotalVisibleMemorySize / 1MB), 2) " +
        "} else { " +
        "    $null " +
        "}; " +

        "$diskDriveSerials = @{}; " +
        "$getDiskSerials = @{}; " +

        "try { " +
        "    Get-CimInstance Win32_DiskDrive -ErrorAction SilentlyContinue | " +
        "    ForEach-Object { " +
        "        $rawSerial = ([string]$_.SerialNumber).Trim(); " +
        "        $adapterSerial = & $cleanSerial $_.AdapterSerialNumber; " +
        "        $diskSerial = $null; " +

        "        if ($rawSerial -match '^(?i:[0-9A-F]{4}_[0-9A-F]{4}_[0-9A-F]{4}_[0-9A-F]{4,})\\.?$') { " +
        "            if ($adapterSerial) { $diskSerial = $adapterSerial } " +
        "        } else { " +
        "            $diskSerial = & $cleanSerial $rawSerial; " +
        "        } " +

        "        if ($diskSerial) { " +
        "            $diskDriveSerials[[string]$_.Index] = $diskSerial " +
        "        } " +
        "    } " +
        "} catch {} ; " +

        
        "$storage = @( " +
        "    Get-PhysicalDisk -ErrorAction SilentlyContinue | " +
        "    ForEach-Object { " +
        "        $rawSerial = ([string]$_.SerialNumber).Trim(); " +
        "        $rawAdapterSerial = ([string]$_.AdapterSerialNumber).Trim(); " +
        "        $adapterSerial = & $cleanSerial $rawAdapterSerial; " +
        "        $physicalDiskSerial = & $cleanSerial $rawSerial; " +
        "        $serial = $null; " +

        "        if ($rawSerial -match '^(?i:[0-9A-F]{4}_[0-9A-F]{4}_[0-9A-F]{4}_[0-9A-F]{4,})\\.?$') { " +
        "            if ($adapterSerial) { " +
        "                $serial = $adapterSerial " +
        "            } " +
        "            elseif ($diskDriveSerials.ContainsKey([string]$_.DeviceId)) { " +
        "                $serial = $diskDriveSerials[[string]$_.DeviceId] " +
        "            } " +
        "            elseif ($getDiskSerials.ContainsKey([string]$_.DeviceId)) { " +
        "                $serial = $getDiskSerials[[string]$_.DeviceId] " +
        "            } " +
        "        } " +
        "        else { " +
        "            $serial = $physicalDiskSerial " +
        "        }; " +

        "        [PSCustomObject]@{ " +
        "            model = $_.FriendlyName; " +
        "            sizeGB = [math]::Round($_.Size / 1GB, 2); " +
        "            serialNumber = $serial; " +
        "            mediaType = $_.MediaType; " +
        "            busType = $_.BusType; " +
        "            healthStatus = $_.HealthStatus " +
        "        } " +
        "    } " +
        "); " +

        "$video = @( " +
        "    Get-CimInstance Win32_VideoController | " +
        "    ForEach-Object { " +
        "        [PSCustomObject]@{ " +
        "            name = $_.Name; " +
        "            vramGB = if ($_.AdapterRAM) { " +
        "                [math]::Round($_.AdapterRAM / 1GB, 2) " +
        "            } else { " +
        "                $null " +
        "            } " +
        "        } " +
        "    } " +
        "); " +

        "$optical = @( " +
        "    Get-CimInstance Win32_CDROMDrive | " +
        "    ForEach-Object { $_.Caption } " +
        "); " +

        "$keyboard = $null; " +
        "$pointing = $null; " +

        /*
         * Keyboard detection.
         *
         * Detects:
         * - Bluetooth
         * - Wireless
         * - 2.4GHz receivers
         * - Logitech Unifying/Bolt receivers
         */
        "try { " +
        "    $keyboardResults = @(); " +
        "    $keyboards = @(Get-CimInstance Win32_Keyboard -ErrorAction SilentlyContinue); " +

        "    foreach ($kbd in $keyboards) { " +
        "        $name = if ($kbd.Description) { " +
        "            [string]$kbd.Description " +
        "        } else { " +
        "            [string]$kbd.Name " +
        "        }; " +

        "        if (-not $name) { " +
        "            $name = 'Keyboard' " +
        "        }; " +

        "        $deviceId = [string]$kbd.DeviceID; " +
        "        $isWireless = $false; " +

        "        if ($deviceId -match '(?i)^BTH|Bluetooth') { " +
        "            $isWireless = $true " +
        "        } " +

        "        if (-not $isWireless) { " +
        "            try { " +
        "                $pnp = Get-CimInstance Win32_PnPEntity -ErrorAction SilentlyContinue | " +
        "                Where-Object { " +
        "                    $_.DeviceID -eq $deviceId -or " +
        "                    ($_.PNPClass -eq 'Keyboard' -and $_.Name -eq $name) " +
        "                } | " +
        "                Select-Object -First 1; " +

        "                if ($pnp) { " +
        "                    if ( " +
        "                        ([string]$pnp.DeviceID) -match '(?i)^BTH' -or " +
        "                        ([string]$pnp.Name) -match '(?i)Bluetooth|Wireless|2\\.4.?G|Receiver|Unifying|Bolt' " +
        "                    ) { " +
        "                        $isWireless = $true " +
        "                    } " +
        "                } " +
        "            } catch {} " +
        "        } " +

        "        if ($isWireless) { " +
        "            $keyboardResults += ($name + ' (Wireless)'); " +
        "        } else { " +
        "            $keyboardResults += ($name + ' (Wired)'); " +
        "        } " +
        "    } " +

        "    if ($keyboardResults.Count -gt 0) { " +
        "        $keyboard = ($keyboardResults | Select-Object -Unique) -join ', '; " +
        "    } else { " +
        "        $keyboard = $null; " +
        "    } " +
        "} catch { " +
        "    $keyboard = $null; " +
        "}; " +

        /*
         * Mouse / pointing-device detection.
         */
        "try { " +
        "    $mouseResults = @(); " +
        "    $mice = @(Get-CimInstance Win32_PointingDevice -ErrorAction SilentlyContinue); " +

        "    foreach ($mouse in $mice) { " +
        "        $name = if ($mouse.Description) { " +
        "            [string]$mouse.Description " +
        "        } else { " +
        "            [string]$mouse.Name " +
        "        }; " +

        "        if (-not $name) { " +
        "            $name = 'Pointing Device' " +
        "        }; " +

        "        $deviceId = [string]$mouse.DeviceID; " +
        "        $isWireless = $false; " +

        "        if ($deviceId -match '(?i)^BTH|Bluetooth') { " +
        "            $isWireless = $true " +
        "        } " +

        "        if (-not $isWireless) { " +
        "            try { " +
        "                $pnp = Get-CimInstance Win32_PnPEntity -ErrorAction SilentlyContinue | " +
        "                Where-Object { " +
        "                    $_.DeviceID -eq $deviceId -or " +
        "                    ($_.PNPClass -eq 'Mouse' -and $_.Name -eq $name) " +
        "                } | " +
        "                Select-Object -First 1; " +

        "                if ($pnp) { " +
        "                    if ( " +
        "                        ([string]$pnp.DeviceID) -match '(?i)^BTH' -or " +
        "                        ([string]$pnp.Name) -match '(?i)Bluetooth|Wireless|2\\.4.?G|Receiver|Unifying|Bolt' " +
        "                    ) { " +
        "                        $isWireless = $true " +
        "                    } " +
        "                } " +
        "            } catch {} " +
        "        } " +

        "        if ($isWireless) { " +
        "            $mouseResults += ($name + ' (Wireless)'); " +
        "        } else { " +
        "            $mouseResults += ($name + ' (Wired)'); " +
        "        } " +
        "    } " +

        "    if ($mouseResults.Count -gt 0) { " +
        "        $pointing = ($mouseResults | Select-Object -Unique) -join ', '; " +
        "    } else { " +
        "        $pointing = $null; " +
        "    } " +
        "} catch { " +
        "    $pointing = $null; " +
        "}; " +

        "$monitors = @(); " +

        "try { " +
        "    $edids = @(Get-CimInstance WmiMonitorID -Namespace root\\wmi); " +

        "    foreach ($m in $edids) { " +
        "        $mfg = -join ( " +
        "            $m.ManufacturerName | " +
        "            Where-Object { $_ -ne 0 } | " +
        "            ForEach-Object { [char]$_ } " +
        "        ); " +

        "        $nm = -join ( " +
        "            $m.UserFriendlyName | " +
        "            Where-Object { $_ -ne 0 } | " +
        "            ForEach-Object { [char]$_ } " +
        "        ); " +

        "        $sn = -join ( " +
        "            $m.SerialNumberID | " +
        "            Where-Object { $_ -ne 0 } | " +
        "            ForEach-Object { [char]$_ } " +
        "        ); " +

        "        $monitors += [PSCustomObject]@{ " +
        "            manufacturer = $mfg; " +
        "            model = $nm; " +
        "            serialNumber = $sn " +
        "        } " +
        "    } " +
        "} catch {} ; " +

        "$printers = @( " +
        "    Get-CimInstance Win32_Printer | " +
        "    ForEach-Object { $_.Name } " +
        "); " +

        "$externalDrives = @(); " +

        "try { " +
        "    Get-Disk | " +
        "    Where-Object { $_.BusType -eq 'USB' } | " +
        "    ForEach-Object { " +
        "        $externalDrives += [PSCustomObject]@{ " +
        "            model = $_.FriendlyName; " +
        "            sizeGB = [math]::Round($_.Size / 1GB, 2); " +
        "            serialNumber = & $cleanSerial $_.SerialNumber " +
        "        } " +
        "    } " +
        "} catch {} ; " +

        "$webcam = @( " +
        "    Get-CimInstance Win32_PnPEntity | " +
        "    Where-Object { $_.Name -match 'camera|webcam' } | " +
        "    ForEach-Object { $_.Name } | " +
        "    Select-Object -Unique " +
        "); " +

        "$audioDevices = @( " +
        "    Get-CimInstance Win32_SoundDevice | " +
        "    ForEach-Object { $_.Name } " +
        "); " +

        "$builtCategory = if ($os -and $os.ProductType -eq 1) { " +
        "    'Terminal' " +
        "} else { " +
        "    'Server' " +
        "}; " +

        "$procArch = if ([Environment]::Is64BitOperatingSystem) { " +
        "    '64-based' " +
        "} else { " +
        "    '86-based' " +
        "}; " +

        "$osSystemType = if ($os) { " +
        "    $os.OSArchitecture " +
        "} else { " +
        "    $null " +
        "}; " +

        /*
         * Windows Product Key
         *
         * Uses the supplied Get-ProductKey algorithm based on
         * DigitalProductId instead of OA3xOriginalProductKey.
         */
        "$productKey = $null; " +

        "function Get-ProductKey { " +
        "    [cmdletbinding()] " +

        "    Param ( " +
        "        [parameter(ValueFromPipeLine=$True,ValueFromPipeLineByPropertyName=$True)] " +
        "        [Alias('CN','__Server','IPAddress','Server')] " +
        "        [string[]]$Computername = $Env:Computername " +
        "    ) " +

        "    Begin { " +
        "        $map='BCDFGHJKMPQRTVWXY2346789'; " +
        "        $hklm=2147483650; " +
        "        $regPath='Software\\Microsoft\\Windows NT\\CurrentVersion'; " +
        "        $regValue='DigitalProductId' " +
        "    } " +

        "    Process { " +
        "        ForEach ($Computer in $Computername) { " +

        "            If (Test-Connection -ComputerName $Computer -Count 1 -Quiet) { " +

        "                Try { " +
        "                    $OS = Get-WmiObject " +
        "                        -ComputerName $Computer " +
        "                        Win32_OperatingSystem " +
        "                        -ErrorAction Stop " +
        "                } Catch { " +
        "                    $OS = New-Object PSObject -Property @{ " +
        "                        Caption = $_.Exception.Message; " +
        "                        Version = $_.Exception.Message " +
        "                    } " +
        "                } " +

        "                Try { " +
        "                    $remoteReg = [WMIClass]( " +
        "                        '\\\\' + $Computer + '\\root\\default:stdRegProv' " +
        "                    ); " +

        "                    $data = $remoteReg.GetBinaryValue( " +
        "                        $hklm, " +
        "                        $regPath, " +
        "                        $regValue " +
        "                    ); " +

        "                    $value = ($data.uValue)[51..66]; " +
        "                    $ProductKey = ''; " +

        "                    for ($i = 24; $i -ge 0; $i--) { " +
        "                        $r = 0; " +

        "                        for ($j = 14; $j -ge 1; $j--) { " +
        "                            $r = ($r * 256) + $value[$j]; " +
        "                            $value[$j] = [math]::Floor([double]($r / 24)); " +
        "                            $r = $r % 24 " +
        "                        }; " +

        "                        $ProductKey = $map[$r] + $ProductKey; " +

        "                        if (($i % 5) -eq 0 -and $i -ne 0) { " +
        "                            $ProductKey = '-' + $ProductKey " +
        "                        } " +
        "                    } " +

        "                } Catch { " +
        "                    $ProductKey = $_.Exception.Message " +
        "                } " +

        "                New-Object PSObject -Property @{ " +
        "                    Computername = $Computer; " +
        "                    ProductKey = $ProductKey; " +
        "                    OSDescription = $OS.Caption; " +
        "                    OSVersion = $OS.Version " +
        "                } " +

        "            } else { " +

        "                New-Object PSObject -Property @{ " +
        "                    Computername = $Computer; " +
        "                    ProductKey = 'Unreachable'; " +
        "                    OSDescription = 'Unreachable'; " +
        "                    OSVersion = 'Unreachable' " +
        "                } " +
        "            } " +
        "        } " +
        "    } " +
        "} " +

        "$productKeyResult = @( " +
        "    Get-ProductKey -Computername $env:COMPUTERNAME | " +
        "    Select-Object -First 1 " +
        "); " +

        "if ( " +
        "    $productKeyResult -and " +
        "    $productKeyResult[0].ProductKey -and " +
        "    $productKeyResult[0].ProductKey -notin @('Unreachable') " +
        ") { " +
        "    $productKey = $productKeyResult[0].ProductKey " +
        "} else { " +
        "    $productKey = 'Not retrievable - check Settings > Activation' " +
        "}; " +

        "$physicalAdapters = @( " +
        "    Get-NetAdapter -Physical -ErrorAction SilentlyContinue " +
        "); " +

        "$hasWifi = @( " +
        "    $physicalAdapters | " +
        "    Where-Object { " +
        "        $_.NdisPhysicalMedium -eq 9 -or " +
        "        $_.Name -match 'wi-?fi|wireless' -or " +
        "        $_.InterfaceDescription -match 'wi-?fi|wireless' " +
        "    } " +
        ").Count -gt 0; " +

        "$hasLan = @( " +
        "    $physicalAdapters | " +
        "    Where-Object { " +
        "        ($_.MediaType -eq '802.3' -or $_.NdisPhysicalMedium -eq 14) -and " +
        "        $_.Name -notmatch 'wi-?fi|wireless' -and " +
        "        $_.InterfaceDescription -notmatch 'wi-?fi|wireless' " +
        "    } " +
        ").Count -gt 0; " +

        "$connectionTypes = @(); " +

        "if ($hasWifi) { " +
        "    $connectionTypes += 'WiFi' " +
        "}; " +

        "if ($hasLan) { " +
        "    $connectionTypes += 'LAN' " +
        "}; " +

        "$connType = if ($connectionTypes.Count) { " +
        "    $connectionTypes -join ' / ' " +
        "} else { " +
        "    'Not detected' " +
        "}; " +

        "$activeAdapter = " +
        "    Get-NetIPConfiguration | " +
        "    Where-Object { " +
        "        $_.IPv4DefaultGateway -ne $null -and " +
        "        $_.NetAdapter.Status -eq 'Up' " +
        "    } | " +
        "    Select-Object -First 1; " +

        "$ipv4 = $null; " +
        "$gateway = $null; " +
        "$dns = $null; " +
        "$subnet = $null; " +

        "if ($activeAdapter) { " +
        "    $ipv4 = ( " +
        "        $activeAdapter.IPv4Address | " +
        "        Select-Object -First 1 " +
        "    ).IPAddress; " +

        "    $gateway = ( " +
        "        $activeAdapter.IPv4DefaultGateway | " +
        "        Select-Object -First 1 " +
        "    ).NextHop; " +

        "    $dns = ( " +
        "        $activeAdapter.DNSServer | " +
        "        Where-Object { $_.AddressFamily -eq 2 } | " +
        "        Select-Object -First 1 " +
        "    ).ServerAddresses -join ', '; " +

        "    $prefixLen = ( " +
        "        $activeAdapter.IPv4Address | " +
        "        Select-Object -First 1 " +
        "    ).PrefixLength; " +

        "    if ($prefixLen) { " +
        "        $subnet = ( " +
        "            [System.Net.IPAddress]( " +
        "                [math]::Pow(2,32) - " +
        "                [math]::Pow(2,32-$prefixLen) " +
        "            ) " +
        "        ).IPAddressToString " +
        "    } " +
        "}; " +

        "$loginName = if ($cs) { " +
        "    $cs.UserName " +
        "} else { " +
        "    $null " +
        "}; " +

        "if (-not $loginName) { " +
        "    $loginName = $env:USERNAME " +
        "}; " +

        "$localUsers = @(); " +

        "try { " +
        "    $admins = @( " +
        "        Get-LocalGroupMember -Group 'Administrators' -ErrorAction Stop | " +
        "        ForEach-Object { $_.Name } " +
        "    ); " +

        "    Get-LocalUser | " +
        "    Where-Object { $_.Enabled -eq $true } | " +
        "    ForEach-Object { " +
        "        $isAdmin = $admins -contains ( " +
        "            $env:COMPUTERNAME + '\\' + $_.Name " +
        "        ); " +

        "        $localUsers += [PSCustomObject]@{ " +
        "            name = $_.Name; " +
        "            isAdmin = $isAdmin " +
        "        } " +
        "    } " +
        "} catch {} ; " +

        "$usbStorage = 'Enabled'; " +

        "try { " +
        "    $usbStart = ( " +
        "        Get-ItemProperty " +
        "            -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\USBSTOR' " +
        "            -Name Start " +
        "            -ErrorAction Stop " +
        "    ).Start; " +

        "    if ($usbStart -eq 4) { " +
        "        $usbStorage = 'Disabled' " +
        "    } " +
        "} catch {} ; " +

        "$windowsImageDate = if ($os -and $os.InstallDate) { " +
        "    $os.InstallDate.ToString('yyyy-MM-dd') " +
        "} else { " +
        "    $null " +
        "}; " +

        "$restorePointDate = $null; " +

        "try { " +
        "    $rp = " +
        "        Get-ComputerRestorePoint | " +
        "        Sort-Object CreationTime -Descending | " +
        "        Select-Object -First 1; " +

        "    if ($rp) { " +
        "        $restorePointDate = " +
        "            $rp.ConvertToDateTime($rp.CreationTime).ToString('yyyy-MM-dd HH:mm:ss') " +
        "    } " +
        "} catch {} ; " +

        "$uninstallPaths = @( " +
        "    'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*', " +
        "    'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*', " +
        "    'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' " +
        "); " +

        "$installedRaw = @(); " +

        "foreach ($p in $uninstallPaths) { " +
        "    try { " +
        "        $items = Get-ItemProperty $p -ErrorAction SilentlyContinue; " +

        "        foreach ($i in $items) { " +
        "            if ($i.DisplayName) { " +
        "                $installedRaw += [PSCustomObject]@{ " +
        "                    name = [string]$i.DisplayName; " +
        "                    version = [string]$i.DisplayVersion " +
        "                } " +
        "            } " +
        "        } " +
        "    } catch {} " +
        "}; " +

        "$installedRaw = @( " +
        "    $installedRaw | " +
        "    Sort-Object name -Unique " +
        "); " +

        "$checklist = @( " +
        "    'Visual Basic 6(Manual Check)', " +
        "    'AnyDesk', " +
        "    'Google Chrome', " +
        "    'Foxit PDF Reader', " +
        "    'HWiNFO', " +
        "    'WPS', " +
        "    'Zoom', " +
        "    '7-Zip', " +
        "    'Hamachi', " +
        "    'MySQL Connector', " +
        "    'Google Drive', " +
        "    'pCloud', " +
        "    'MySQL Tools', " +
        "    'MySQL Server', " +
        "    'SmartPSS', " +
        "    'Viber', " +
        "    'WhatsApp', " +
        "    'SIDConnect', " +
        "    'FortiClient', " +
        "    'Wazuh', " +
        "    'MySQL Connector Net', " +
        "    'Microsoft Access Database Engine', " +
        "    'SAP Crystal Reports Runtime', " +
        "    'DigitalPersona' " +
        "); " +

        "$checklistResult = @{}; " +

        "foreach ($item in $checklist) { " +
        "    $found = " +
        "        $installedRaw | " +
        "        Where-Object { $_.name -match [Regex]::Escape($item) } | " +
        "        Select-Object -First 1; " +

        "    $checklistResult[$item] = if ($found) { " +
        "        $found.version " +
        "    } else { " +
        "        $null " +
        "    } " +
        "}; " +

        "$result = @{ " +

        "    builtType = $builtType; " +

        "    manufacturer = if ($cs) { " +
        "        $cs.Manufacturer " +
        "    } else { " +
        "        $null " +
        "    }; " +

        "    model = if ($cs) { " +
        "        $cs.Model " +
        "    } else { " +
        "        $null " +
        "    }; " +

        "    serialNumber = if ($bios) { " +
        "        $bios.SerialNumber " +
        "    } else { " +
        "        $null " +
        "    }; " +

        "    biosVersion = if ($bios) { " +
        "        $bios.SMBIOSBIOSVersion " +
        "    } else { " +
        "        $null " +
        "    }; " +

        "    motherboard = @{ " +
        "        manufacturer = if ($baseboard) { " +
        "            $baseboard.Manufacturer " +
        "        } else { " +
        "            $null " +
        "        }; " +

        "        product = if ($baseboard) { " +
        "            $baseboard.Product " +
        "        } else { " +
        "            $null " +
        "        }; " +

        "        serialNumber = if ($baseboard) { " +
        "            $baseboard.SerialNumber " +
        "        } else { " +
        "            $null " +
        "        } " +
        "    }; " +

        "    cpu = @{ " +
        "        name = if ($cpu) { " +
        "            $cpu.Name " +
        "        } else { " +
        "            $null " +
        "        }; " +

        "        manufacturer = if ($cpu) { " +
        "            $cpu.Manufacturer " +
        "        } else { " +
        "            $null " +
        "        }; " +

        "        cores = if ($cpu) { " +
        "            $cpu.NumberOfCores " +
        "        } else { " +
        "            $null " +
        "        }; " +

        "        logicalProcessors = if ($cpu) { " +
        "            $cpu.NumberOfLogicalProcessors " +
        "        } else { " +
        "            $null " +
        "        } " +
        "    }; " +

        "    memoryModules = $memModules; " +
        "    memoryTotalGB = $memTotalGB; " +
        "    storage = $storage; " +
        "    video = $video; " +
        "    optical = $optical; " +
        "    keyboard = $keyboard; " +
        "    pointingDevice = $pointing; " +
        "    monitors = $monitors; " +
        "    printers = $printers; " +
        "    externalDrives = $externalDrives; " +
        "    webcam = $webcam; " +
        "    audioDevices = $audioDevices; " +

        "    builtCategory = $builtCategory; " +
        "    processorType = $procArch; " +

        "    operatingSystem = if ($os) { " +
        "        $os.Caption " +
        "    } else { " +
        "        $null " +
        "    }; " +

        "    osVersion = if ($os) { " +
        "        $os.Version " +
        "    } else { " +
        "        $null " +
        "    }; " +

        "    productKey = $productKey; " +
        "    systemType = $osSystemType; " +
        "    ipv4Address = $ipv4; " +
        "    subnetMask = $subnet; " +
        "    defaultGateway = $gateway; " +
        "    preferredDNS = $dns; " +
        "    connectionType = $connType; " +

        "    computerName = if ($cs) { " +
        "        $cs.Name " +
        "    } else { " +
        "        $null " +
        "    }; " +

        "    loginName = $loginName; " +
        "    localUsers = $localUsers; " +
        "    usbStorage = $usbStorage; " +
        "    windowsImageDate = $windowsImageDate; " +
        "    restorePointDate = $restorePointDate; " +
        "    installedSoftwareChecklist = $checklistResult; " +
        "    installedSoftwareAll = $installedRaw; " +
        "    collectedAt = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss') " +

        "}; " +

        "$result | ConvertTo-Json -Compress -Depth 6; " +

        "} catch { " +
        "    $errorResult = @{ " +
        "        error = $_.Exception.Message; " +
        "        collectedAt = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss') " +
        "    }; " +

        "    $errorResult | ConvertTo-Json -Compress -Depth 6; " +
        "    exit 0; " +
        "}";

    runPowerShell(psCommand, function (err, stdout, stderr) {
        var data = null;
        var isSuccess = false;

        if (stdout && stdout.length > 0) {
            try {
                data = JSON.parse(stdout);
                isSuccess = !!(data && !data.error);
            } catch (e) {
                // Parsing failed
            }
        }

        if (isSuccess) {
            sendResult(
                'inventoryData',
                true,
                data,
                null,
                reqid
            );
        } else {
            var errorDetails = 'PowerShell Execution Failed. ';

            if (err) {
                errorDetails += 'Exit Code: ' + err + ' | ';
            }

            if (stderr) {
                errorDetails += 'StdErr: ' + stderr + ' | ';
            }

            if (stdout) {
                errorDetails += 'StdOut: ' + stdout;
            }

            sendResult(
                'inventoryError',
                false,
                null,
                errorDetails.substring(0, 2000),
                reqid
            );
        }
    });
}

/**
 * Expose functions to the MeshCore engine
 */
module.exports = {
    consoleaction: consoleaction
};