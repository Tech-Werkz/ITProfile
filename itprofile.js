"use strict";

var crypto = require('crypto');

module.exports.itprofile = function (parent) {
    var obj = {};
    obj.parent = parent;
    obj.meshServer = parent.parent;

    // Functions exposed to the frontend browser. MeshCentral serializes each one with toString(), so they must be
    // self-contained: no closure variables, only pluginHandler.itprofile.* and browser globals.
    obj.exports = ['onDeviceRefreshEnd', 'loadInventoryData', 'loadInventoryError', 'buildPrintable',
        'esc', 'forCurrentNode', 'elCan', 'requestAccess', 'removeTab', 'onAccess', 'applyPermissions'];

    obj.server_startup = function () {
        obj._permsRegistered = obj.registerPermissions();
        console.log('IT Profile plugin loaded on server. ' + (obj._permsRegistered
            ? 'Plugin permissions registered (default: denied).'
            : 'No working plugin permission API: only full administrators can use it.'));
    };

    // ==========================================
    // Part 1: Client-Side Code (Injected into browser)
    // ==========================================

    obj.onDeviceRefreshEnd = function () {
        if (typeof currentNode === 'undefined' || currentNode == null) return;
        if (!currentNode.osdesc || currentNode.osdesc.toLowerCase().indexOf('windows') === -1) return;

        // Permission gate: the server decides what this user may do on this device (the answer arrives in onAccess).
        // Without the tab permission the tab is never registered, so the user does not see it at all.
        var ph = pluginHandler.itprofile;
        ph.requestAccess();
        // Keep asking while a Windows device is open so a grant or revoke applies without a page reload:
        // every 10 s, every 30 s once the server has said no (throttled again in requestAccess).
        if (!ph._accessTimer) ph._accessTimer = setInterval(function () {
            try {
                if (document.hidden || typeof currentNode === 'undefined' || currentNode == null) return;
                if (!currentNode.osdesc || currentNode.osdesc.toLowerCase().indexOf('windows') === -1) return;
                var known = ph.access, denied = (known != null && known.nodeid == currentNode._id && known.allowed.deviceTab !== true);
                if (denied && ((ph._idle = (ph._idle || 0) + 1) % 3) !== 0) return;
                ph.requestAccess();
            } catch (e) { }
        }, 10000);
        if (!ph.elCan('deviceTab')) return;

        var fresh = !document.getElementById('pluginItProfile');
        pluginHandler.registerPluginTab({ tabTitle: 'IT Profile', tabId: 'pluginItProfile' });
        if (fresh) {
            // The answer usually arrives after MeshCentral built the tab bar, so show our tab the way MeshCentral would have.
            var span = document.getElementById('p19ph-pluginItProfile'), page = document.getElementById('pluginItProfile');
            var last = (typeof getstore === 'function') ? getstore('_curPluginPage', null) : null;
            if (span && last === 'pluginItProfile') pluginHandler.callPluginPage('pluginItProfile', span);
            else if (span && page && !span.classList.contains('on')) page.style.display = 'none';
        }
        if (document.getElementById('itprofRoot')) { ph.applyPermissions(); return; }   // already built: leave it alone

        var today = new Date().toISOString().slice(0, 10);

        var html = ''
            + '<div style="padding:12px;" id="itprofRoot">'
            + '  <div style="font-size:18px;font-weight:bold;margin-bottom:10px;">IT Inventory Profile</div>'
            + '  <div id="itprofStatus" style="margin-bottom:10px; opacity:0.7;">Ready.</div>'
            + '  <div style="margin-bottom:15px;">'
            + '    <button id="itprofRefreshBtn" class="btn btn-primary">Scan Device</button> '
            + '    <button id="itprofPrintBtn" class="btn btn-default" disabled>Print / Export Form</button>'
            + '  </div>'
            + '  <div style="margin-bottom:12px; font-size:14px; background: rgba(128,128,128,0.1); padding:12px; border-radius:5px; border:1px solid rgba(128,128,128,0.2);">'
            + '    <div style="font-weight:bold; margin-bottom:8px;">Record Details (manual)</div>'
            + '    <div style="display:grid; grid-template-columns: 1fr 1fr; gap:8px;">'
            + '      <div>Date of Profiling: <input type="date" id="itprofDate" value="' + today + '" style="width:100%;"></div>'
            + '      <div>Control No.: <input type="text" id="itprofControlNo" style="width:100%;"></div>'
            + '      <div>Name of User: <input type="text" id="itprofUserName" style="width:100%;"></div>'
            + '      <div>Dept./Branch: <input type="text" id="itprofDept" style="width:100%;"></div>'
            + '    </div>'
            + '  </div>'
            + '  <div id="itprofSummary" style="margin-bottom:12px; font-size:13px; line-height:1.5; max-height:250px; overflow-y:auto; overflow-x:hidden;"></div>'
            + '</div>';

        QA('pluginItProfile', html);
        ph.applyPermissions();

        // One delegated handler for the Scan Device button (the tab is re-rendered by MeshCentral from time to time).
        if (!document._itprofileScanHandler) {
            document._itprofileScanHandler = true;
            document.addEventListener('click', function (event) {
                var btn = event ? event.target : null;
                while (btn && btn !== document && btn.id !== 'itprofRefreshBtn') btn = btn.parentNode;
                if (!btn || btn === document) return;
                event.preventDefault();

                var p = pluginHandler.itprofile;
                // The server checks again; this only avoids sending a request that is certain to be refused.
                if (!p.elCan('deviceTab') || !p.elCan('runScan')) return;
                if (typeof currentNode === 'undefined' || currentNode == null || !currentNode._id) { p.loadInventoryError(null, { message: 'No device selected.' }); return; }

                QH('itprofSummary', '');
                QH('itprofStatus', 'Scanning endpoint for inventory data... (first run may take longer while WMI/CIM queries complete.)');
                var printButton = document.getElementById('itprofPrintBtn');
                if (printButton) printButton.disabled = true;
                btn.disabled = true;    // stays off until the answer arrives (applyPermissions), or after 3 minutes

                try {
                    meshserver.send({ action: 'plugin', plugin: 'itprofile', pluginaction: 'getInventory', nodeid: currentNode._id });
                } catch (err) {
                    p.loadInventoryError(null, { message: 'Could not send the request: ' + (err && err.message ? err.message : String(err)) });
                    return;
                }
                setTimeout(function () { try { pluginHandler.itprofile.applyPermissions(); } catch (e) { } }, 180000);
            }, false);
        }
    };

    obj.loadInventoryData = function (serverObj, msg) {
        var ph = pluginHandler.itprofile, esc = ph.esc;
        // Not allowed on this device (any more), or a late answer that belongs to another device: show nothing.
        if (!ph.elCan('deviceTab') || !ph.elCan('runScan') || !ph.forCurrentNode(msg)) return;
        ph.applyPermissions();   // the scan is over: re-enable the button

        var statusEl = document.getElementById('itprofStatus');
        var summaryEl = document.getElementById('itprofSummary');

        if (statusEl) statusEl.innerText = 'Scan complete.';

        if (!msg || !msg.data) {
            if (summaryEl) summaryEl.innerHTML = '<span style="color:#d9534f; font-weight:bold;">No data returned from Agent.</span>';
            return;
        }

        var d = msg.data;

        if (d.error) {
            if (summaryEl) summaryEl.innerHTML = '<span style="color:#d9534f;"><b>Agent reported an error:</b> ' + esc(d.error) + '</span>';
            return;
        }

        // ---- Build Computer Hardware Information rows ----
        // Each detected physical device receives its own row.
        // This keeps its serial/property number, acquisition date and cost separate.

        var rows = [
            [d.builtType || 'System Unit', (d.manufacturer || '') + ' ' + (d.model || '') + (d.biosVersion ? (' | BIOS ' + d.biosVersion) : ''), d.serialNumber || '', false],
            ['Processor', d.cpu ? (d.cpu.name + ' (' + d.cpu.cores + 'C/' + d.cpu.logicalProcessors + 'T)') : '', '', false],
            ['Motherboard', d.motherboard ? ((d.motherboard.manufacturer || '') + ' ' + (d.motherboard.product || '')) : '', d.motherboard ? (d.motherboard.serialNumber || '') : '', false]
        ];

        // SMBIOS/WMI FormFactor 14 is an SMD (soldered) memory device. Some
        // systems report the same fact only through their slot/locator label.
        function getMemoryMountStatus(memoryModule) {
            var formFactor = memoryModule.formFactor;
            var formFactorNumber = parseInt(formFactor, 10);
            var formFactorText = String(formFactor).toLowerCase();
            var location = [memoryModule.deviceLocator, memoryModule.bankLabel, memoryModule.tag, memoryModule.slot, memoryModule.location].join(' ').toLowerCase();
            if (formFactorNumber === 14 || formFactorText === 'smd' || formFactorText === 'surface mount' || location.indexOf('onboard') >= 0 || location.indexOf('on-board') >= 0 || location.indexOf('soldered') >= 0 || location.indexOf('embedded') >= 0) return 'Built-in';
            return 'Removable';
        }

        if (d.memoryModules && d.memoryModules.length) {
            for (var memIdx = 0; memIdx < d.memoryModules.length; memIdx++) {
                var memoryModule = d.memoryModules[memIdx];
                rows.push([
                    'Memory (RAM)',
                    (memoryModule.capacityGB || '?') + 'GB @ ' + (memoryModule.speedMHz || '?') + 'MHz ' + (memoryModule.manufacturer || '') + ' (' + getMemoryMountStatus(memoryModule) + ')',
                    memoryModule.serialNumber || '',
                    false
                ]);
            }
        } else {
            rows.push(['Memory (RAM)', (d.memoryTotalGB || '?') + 'GB Total', '', false]);
        }

        if (d.storage && d.storage.length) {
            for (var storageIdx = 0; storageIdx < d.storage.length; storageIdx++) {
                var storageDevice = d.storage[storageIdx];
                rows.push([
                    'Storage Device',
                    (storageDevice.model || 'Unknown') + ' ' + (storageDevice.sizeGB || '?') + 'GB (' + (storageDevice.mediaType || '?') + ', ' + (storageDevice.healthStatus || '?') + ')',
                    storageDevice.serialNumber || '',
                    false
                ]);
            }
        } else {
            rows.push(['Storage Device', 'Not detected', '', false]);
        }

        function addDetectedRows(component, devices, noDeviceText, specification, serialNumber) {
            var deviceList, deviceIdx, device;
            if (!devices || devices.length === 0) {
                rows.push([component, noDeviceText, '', false]);
                return;
            }
            deviceList = Object.prototype.toString.call(devices) === '[object Array]' ? devices : [devices];
            for (deviceIdx = 0; deviceIdx < deviceList.length; deviceIdx++) {
                device = deviceList[deviceIdx];
                rows.push([component, specification(device), serialNumber ? serialNumber(device) : '', false]);
            }
        }

        addDetectedRows('Video Card', d.video, 'Not detected', function (video) {
            return (video.name || 'Unknown') + (video.vramGB ? (' (' + video.vramGB + 'GB)') : '');
        });
        addDetectedRows('CD / DVD-ROM', d.optical, 'Not detected', function (opticalDrive) {
            return opticalDrive || 'Unknown';
        });
        addDetectedRows('Keyboard', d.keyboard, 'Not detected', function (keyboard) {
            return keyboard || 'Unknown';
        });
        addDetectedRows('Mouse', d.pointingDevice, 'Not detected', function (pointingDevice) {
            return pointingDevice || 'Unknown';
        });
        addDetectedRows('Monitor', d.monitors, 'Not detected (needs active display/driver)', function (monitor) {
            return (monitor.manufacturer || '') + ' ' + (monitor.model || '');
        }, function (monitor) {
            return monitor.serialNumber || '';
        });

        rows = rows.concat([
            ['UPS', '', '', true],
            ['AVR / AVS', '', '', true],
            ['Document Scanner', '', '', true],
            ['Barcode Scanner', '', '', true],
            ['Cash Drawer', '', '', true]
        ]);

        addDetectedRows('Printer/s', d.printers, 'None detected', function (printer) {
            return printer || 'Unknown';
        });
        addDetectedRows('External / Flash Drive', d.externalDrives, 'None connected at scan time', function (externalDrive) {
            return (externalDrive.model || 'Unknown') + ' ' + (externalDrive.sizeGB || '?') + 'GB';
        }, function (externalDrive) {
            return externalDrive.serialNumber || '';
        });
        addDetectedRows('Webcam', d.webcam, 'Not detected', function (webcam) {
            return webcam || 'Unknown';
        });
        addDetectedRows('Speaker / Headset', d.audioDevices, 'Not detected', function (audioDevice) {
            return audioDevice || 'Unknown';
        });

        var hwRowsHtml = '';
        for (var r = 0; r < rows.length; r++) {
            var comp = rows[r][0], spec = rows[r][1], serial = rows[r][2], manualOnly = rows[r][3];
            hwRowsHtml += '<tr>'
                + '<td style="padding:4px 6px; border:1px solid rgba(128,128,128,0.3);">' + esc(comp) + '</td>'
                + '<td style="padding:4px 6px; border:1px solid rgba(128,128,128,0.3);">' + (manualOnly ? '<input type="text" placeholder="Manual entry" style="width:100%;">' : '<span class="itprofEditableSpec" tabindex="0" title="Click to edit" style="display:block; min-height:16px; cursor:text;">' + esc(spec) + '</span>') + '</td>'
                + '<td style="padding:4px 6px; border:1px solid rgba(128,128,128,0.3);"><input type="text" value="' + esc(serial) + '" placeholder="Property No." style="width:100%;"></td>'
                + '<td style="padding:4px 6px; border:1px solid rgba(128,128,128,0.3);"><input type="date" style="width:100%;"></td>'
                + '<td style="padding:4px 6px; border:1px solid rgba(128,128,128,0.3);"><input type="text" placeholder="Cost" style="width:100%;"></td>'
                + '</tr>';
        }

        var hwTableHtml = '<table style="width:100%; border-collapse:collapse; font-size:12px;">'
            + '<thead><tr>'
            + '<th style="padding:4px 6px; border:1px solid rgba(128,128,128,0.3); text-align:left;">Component</th>'
            + '<th style="padding:4px 6px; border:1px solid rgba(128,128,128,0.3); text-align:left;">Specifications</th>'
            + '<th style="padding:4px 6px; border:1px solid rgba(128,128,128,0.3); text-align:left;">Property No./Serial</th>'
            + '<th style="padding:4px 6px; border:1px solid rgba(128,128,128,0.3); text-align:left;">Acquisition Date</th>'
            + '<th style="padding:4px 6px; border:1px solid rgba(128,128,128,0.3); text-align:left;">Acquisition Cost</th>'
            + '</tr></thead><tbody>' + hwRowsHtml + '</tbody></table>';

        // ---- System Information ----
        var localUsersStr = '';
        if (d.localUsers) {
            var uParts = [];
            for (var uIdx = 0; uIdx < d.localUsers.length; uIdx++) {
                uParts.push(d.localUsers[uIdx].name + (d.localUsers[uIdx].isAdmin ? ' (Admin)' : ''));
            }
            localUsersStr = uParts.join(', ');
        }

        var sysInfoPairs = [
            ['Built Category', esc(d.builtCategory)],
            ['Processor Type', esc(d.processorType)],
            ['Operative System', esc(d.operatingSystem) + ' (' + esc(d.osVersion) + ')'],
            ['Product Key', esc(d.productKey)],
            ['Connection', esc(d.connectionType)],
            ['System Type', esc(d.systemType)],
            ['IPv4 Address', esc(d.ipv4Address)],
            ['Computer Name', esc(d.computerName)],
            ['Subnet Mask', esc(d.subnetMask)],
            ['Login Name', esc(d.loginName)],
            ['Default Gateway', esc(d.defaultGateway)],
            ['User Accounts', esc(localUsersStr)],
            ['Preferred DNS', esc(d.preferredDNS)],
            ['Windows Image Date', esc(d.windowsImageDate)],
            ['USB Storage', esc(d.usbStorage)],
            ['Windows Restore Point Date', esc(d.restorePointDate) || 'None found']
        ];

        var sysInfoHtml = '<div style="display:grid; grid-template-columns: 1fr 1fr; gap:4px 16px;">';
        for (var sp = 0; sp < sysInfoPairs.length; sp++) {
            sysInfoHtml += '<div><b>' + sysInfoPairs[sp][0] + ':</b> ' + (sysInfoPairs[sp][1] || '<i style="opacity:0.6;">Not available</i>') + '</div>';
        }
        sysInfoHtml += '</div>';

        // ---- Software checklist ----
        var checklistHtml = '<div style="display:grid; grid-template-columns: 1fr 1fr; gap:2px 12px;">';
        if (d.installedSoftwareChecklist) {
            var keys = Object.keys(d.installedSoftwareChecklist);
            for (var ck = 0; ck < keys.length; ck++) {
                var found = d.installedSoftwareChecklist[keys[ck]];
                checklistHtml += '<div>'
                    + '<input type="checkbox" ' + (found ? 'checked' : '') + ' disabled> '
                    + esc(keys[ck]) + (found ? (' <span style="opacity:0.6;">(' + esc(found) + ')</span>') : '')
                    + '</div>';
            }
        }
        checklistHtml += '</div>';

        var allSoftwareHtml = '<details class="itprofAllSoftware" style="margin-top:8px;"><summary style="cursor:pointer;">All detected installed programs (' + (d.installedSoftwareAll ? d.installedSoftwareAll.length : 0) + ')</summary>'
            + '<div class="itprofAllSoftwareList" style="max-height:180px; overflow-y:auto; font-size:12px; margin-top:6px;">';
        if (d.installedSoftwareAll) {
            for (var asIdx = 0; asIdx < d.installedSoftwareAll.length; asIdx++) {
                var sw = d.installedSoftwareAll[asIdx];
                allSoftwareHtml += '<div>' + esc(sw.name) + (sw.version ? (' <span style="opacity:0.6;">v' + esc(sw.version) + '</span>') : '') + '</div>';
            }
        }
        allSoftwareHtml += '</div></details>';

        // ---- Sign-off (always manual) ----
        var signoffHtml = '<div style="display:grid; grid-template-columns: 1fr 1fr 1fr; gap:8px; margin-top:8px;">'
            + '<div>Profiled by: <input type="text" style="width:100%;" placeholder="Technician in-charge"></div>'
            + '<div>Accepted by: <input type="text" style="width:100%;" placeholder="User / Accountable Person"></div>'
            + '<div>Evaluated by: <input type="text" style="width:100%;" placeholder="InfoSec Team"></div>'
            + '</div>';

        var sectionStyle = 'margin-bottom:12px; background: rgba(128,128,128,0.1); padding:12px; border-radius:5px; border:1px solid rgba(128,128,128,0.2);';

        var summaryHtml = ''
            + '<div style="' + sectionStyle + '"><div style="font-weight:bold; margin-bottom:8px;">Computer Hardware Information</div>' + hwTableHtml + '</div>'
            + '<div style="' + sectionStyle + '"><div style="font-weight:bold; margin-bottom:8px;">System Information</div>' + sysInfoHtml + '</div>'
            + '<div style="' + sectionStyle + '"><div style="font-weight:bold; margin-bottom:8px;">Software Applications Installed</div>' + checklistHtml + allSoftwareHtml + '</div>'
            + '<div style="' + sectionStyle + '"><div style="font-weight:bold; margin-bottom:8px;">Sign-off</div>' + signoffHtml + '</div>'
            + '<div style="margin-top:10px; opacity:0.6; font-size:12px; text-align:right;"><i>Scanned at: ' + esc(d.collectedAt) + '</i></div>';

        if (summaryEl) summaryEl.innerHTML = summaryHtml;

        var pBtn = document.getElementById('itprofPrintBtn');
        if (pBtn) {
            pBtn.disabled = false;
            pBtn.onclick = function () { pluginHandler.itprofile.buildPrintable(d); };
        }

        if (summaryEl) {
            summaryEl.onclick = function (event) {
                var target = event ? (event.target || event.srcElement) : null;
                if (!target || target.className !== 'itprofEditableSpec') return;

                var oldValue = target.textContent || target.innerText || '';
                var editor = document.createElement(oldValue.length > 80 ? 'textarea' : 'input');
                editor.type = 'text';
                editor.value = oldValue;
                editor.style.width = '100%';
                editor.style.boxSizing = 'border-box';
                if (editor.tagName.toLowerCase() === 'textarea') {
                    editor.rows = 3;
                }

                function saveSpecification() {
                    if (!editor.parentNode) return;
                    var replacement = document.createElement('span');
                    replacement.className = 'itprofEditableSpec';
                    replacement.tabIndex = 0;
                    replacement.title = 'Click to edit';
                    replacement.style.display = 'block';
                    replacement.style.minHeight = '16px';
                    replacement.style.cursor = 'text';
                    replacement.appendChild(document.createTextNode(editor.value));
                    editor.parentNode.replaceChild(replacement, editor);
                }

                editor.onblur = saveSpecification;
                editor.onkeydown = function (keyEvent) {
                    keyEvent = keyEvent || window.event;
                    if (keyEvent.keyCode === 13 && editor.tagName.toLowerCase() !== 'textarea') {
                        if (keyEvent.preventDefault) keyEvent.preventDefault();
                        saveSpecification();
                    } else if (keyEvent.keyCode === 27) {
                        editor.value = oldValue;
                        saveSpecification();
                    }
                };

                target.parentNode.replaceChild(editor, target);
                editor.focus();
                if (editor.select) editor.select();
            };
        }

        pluginHandler.itprofile._lastScan = d;
    };


    obj.buildPrintable = function (dOverride) {
        var ph = pluginHandler.itprofile, esc = ph.esc;
        if (!ph.elCan('deviceTab') || !ph.elCan('runScan')) return;
        var d = dOverride || ph._lastScan;
        if (!d) return;

        function val(id) {
            var el = document.getElementById(id);
            return el ? esc(el.value) : '';
        }

        var rowsForPrint = document.querySelectorAll('#itprofSummary table tbody tr');
        var hwRowsPrintHtml = '';
        for (var i = 0; i < rowsForPrint.length; i++) {
            var cells = rowsForPrint[i].querySelectorAll('td');
            var cellVals = [];
            for (var c = 0; c < cells.length; c++) {
                var inp = cells[c].querySelector('input, textarea');
                cellVals.push(esc(inp ? inp.value : cells[c].innerText));
            }
            hwRowsPrintHtml += '<tr><td>' + cellVals.join('</td><td>') + '</td></tr>';
        }

        var w = window.open('', '_blank');
        if (!w) return;

        var allSoftwarePrintHtml = '<div style="font-size:12px; margin-top:6px;"><b>All detected installed programs (' + (d.installedSoftwareAll ? d.installedSoftwareAll.length : 0) + ')</b>';
        if (d.installedSoftwareAll) {
            for (var asPrintIdx = 0; asPrintIdx < d.installedSoftwareAll.length; asPrintIdx++) {
                var printSw = d.installedSoftwareAll[asPrintIdx];
                allSoftwarePrintHtml += '<div>' + esc(printSw.name) + (printSw.version ? (' <span style="opacity:0.6;">v' + esc(printSw.version) + '</span>') : '') + '</div>';
            }
        }
        allSoftwarePrintHtml += '</div>';

        var softwareChecklistHtml = '';
        if (d.installedSoftwareChecklist) {
            var printChecklistKeys = Object.keys(d.installedSoftwareChecklist);
            softwareChecklistHtml = '<div style="display:grid; grid-template-columns:1fr 1fr; gap:2px 12px;">';
            for (var printCk = 0; printCk < printChecklistKeys.length; printCk++) {
                var printChecklistName = printChecklistKeys[printCk];
                var printFound = d.installedSoftwareChecklist[printChecklistName];
                softwareChecklistHtml += '<div>' + (printFound ? '&#9745;' : '&#9744;') + ' ' + esc(printChecklistName) + (printFound ? (' <span style="opacity:0.6;">(' + esc(printFound) + ')</span>') : '') + '</div>';
            }
            softwareChecklistHtml += '</div>';
        }

        var printHtml = '<!DOCTYPE html><html><head><title>IT Inventory Profile - ' + esc(d.computerName) + '</title>'
            + '<style>body{font-family:Arial,sans-serif;font-size:12px;margin:24px;} table{width:100%;border-collapse:collapse;margin-bottom:16px;} '
            + 'td,th{border:1px solid #333;padding:4px 6px;text-align:left;} h1{font-size:18px;} h2{font-size:14px;margin-top:20px;}</style></head><body>'
            + '<h1>IT Inventory Profile (SIDC-SS-F-ICT-013)</h1>'
            + '<table><tr><td><b>Date of Profiling:</b> ' + val('itprofDate') + '</td><td><b>Control No.:</b> ' + val('itprofControlNo') + '</td></tr>'
            + '<tr><td><b>Name of User:</b> ' + val('itprofUserName') + '</td><td><b>Dept./Branch:</b> ' + val('itprofDept') + '</td></tr></table>'
            + '<h2>Computer Hardware Information</h2>'
            + '<table><thead><tr><th>Component</th><th>Specifications</th><th>Property No./Serial</th><th>Acquisition Date</th><th>Acquisition Cost</th></tr></thead>'
            + '<tbody>' + hwRowsPrintHtml + '</tbody></table>'
            + '<h2>System Information</h2>' + document.getElementById('itprofSummary').children[1].innerHTML
            + '<h2>Software Applications Installed</h2>' + softwareChecklistHtml + allSoftwarePrintHtml
            + '<h2>Sign-off</h2>' + document.getElementById('itprofSummary').children[3].innerHTML
            + '<script>window.onload = function(){ window.print(); };<\/script>'
            + '</body></html>';

        w.document.open();
        w.document.write(printHtml);
        w.document.close();
    };


    obj.loadInventoryError = function (serverObj, msg) {
        var ph = pluginHandler.itprofile;
        if (msg != null && msg.nodeid != null && !ph.forCurrentNode(msg)) return;   // late answer for another device

        var statusEl = document.getElementById('itprofStatus');
        var summaryEl = document.getElementById('itprofSummary');

        if (statusEl) statusEl.innerText = 'Failed to load inventory data.';

        if (summaryEl) {
            var errorText = (msg && msg.message) ? msg.message : 'Unknown error occurred.';
            summaryEl.innerHTML = '<span style="color:#d9534f;"><b>Error:</b> ' + ph.esc(errorText) + '</span>';
        }
        ph.applyPermissions();
    };

    // ==========================================
    // Part 1b: Client-side permission handling (exported, serialized with toString: keep self-contained)
    // The browser only mirrors what the server decided. The server enforces every rule again on every request.
    // ==========================================

    obj.esc = function (s) {
        if (s == null) return '';
        return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    };

    obj.forCurrentNode = function (msg) {                     // true when a server message is about the device on screen
        return (msg != null && typeof currentNode != 'undefined' && currentNode != null && msg.nodeid === currentNode._id);
    };

    obj.elCan = function (key) {                              // true only when the server said yes for THIS device
        var a = pluginHandler.itprofile.access;
        return (a != null && typeof currentNode != 'undefined' && currentNode != null && a.nodeid == currentNode._id && a.allowed[key] === true);
    };

    obj.requestAccess = function () {                         // one request per device and 5 s
        var ph = pluginHandler.itprofile;
        if (typeof currentNode == 'undefined' || currentNode == null) return;
        var now = Date.now(), asked = ph._accessAsked;
        if (asked != null && asked.nodeid == currentNode._id && (now - asked.t) < 5000) return;
        ph._accessAsked = { nodeid: currentNode._id, t: now };
        meshserver.send({ action: 'plugin', plugin: 'itprofile', pluginaction: 'checkAccess', nodeid: currentNode._id });
    };

    obj.removeTab = function () {                             // take the tab, and anything on screen in it, out of the page
        var span = document.getElementById('p19ph-pluginItProfile'), page = document.getElementById('pluginItProfile');
        var wasActive = (span != null && span.classList.contains('on'));
        if (span && span.parentNode) span.parentNode.removeChild(span);
        if (page && page.parentNode) page.parentNode.removeChild(page);
        var left = document.querySelectorAll('#p19headers span');
        if (left.length === 0) {                              // no plugin tab is left: hide "Plugins" and leave its (now empty) view
            QV('MainDevPlugins', false);
            if (typeof xxcurrentView !== 'undefined' && xxcurrentView === 19) go(10);
        } else if (wasActive) {
            pluginHandler.callPluginPage(left[0].id.replace('p19ph-', ''), left[0]);
        }
    };

    obj.applyPermissions = function () {                      // hide what this user may not use (tab already built)
        var ph = pluginHandler.itprofile, can = ph.elCan('runScan');
        var b = document.getElementById('itprofRefreshBtn');
        if (b) { b.disabled = !can; b.style.display = can ? '' : 'none'; }
        var st = document.getElementById('itprofStatus');
        if (!can && st) st.innerHTML = 'You can view this tab, but you do not have permission to run scans on this device.';
    };

    obj.onAccess = function (server, message) {
        var ph = pluginHandler.itprofile, prev = ph.access;
        if (message == null || message.allowed == null || typeof message.allowed != 'object') return;
        ph.access = { nodeid: message.nodeid, allowed: message.allowed };
        if (typeof currentNode == 'undefined' || currentNode == null || currentNode._id != message.nodeid) return;
        var same = prev != null && prev.nodeid == message.nodeid && JSON.stringify(prev.allowed) == JSON.stringify(message.allowed);
        if (same) return;                                     // unchanged: leave the tab alone
        // changed: drop the tab and any cached scan data, then bring the tab back only if the tab permission is granted
        ph._lastScan = null;
        ph.removeTab();
        ph.onDeviceRefreshEnd();
    };

    // ==========================================
    // Part 2: Server-side permissions (default: denied)
    // ==========================================

    obj.PERMISSIONS = {
        deviceTab: { title: 'IT Profile: View the IT Profile tab on a device', desc: 'Lets the user open the IT Profile tab for devices they can access.', default: 'denied' },
        runScan:   { title: 'IT Profile: Run an inventory scan', desc: 'Lets the user start a hardware/software inventory scan on the device and view or print the result. Also needs the tab permission.', default: 'denied' }
    };
    obj.REQUEST_TTL = 3 * 60 * 1000;               // a scan must answer within 3 minutes
    obj.MAX_RESULT_CHARS = 2 * 1024 * 1024;        // an agent result larger than this is discarded
    obj._pending = Object.create(null);            // reqid  -> { sid, uid, nodeid, t }   one entry per scan in flight
    obj._busy = Object.create(null);               // nodeid -> reqid                     one scan per device at a time
    obj._logged = Object.create(null);
    obj._loggedCount = 0;
    obj._permsRegistered = false;

    // Throttled, sanitised console logging: nothing a browser or agent sent reaches the console raw.
    obj.log = function (key, text) {
        try {
            var now = Date.now(), k = String(key).substring(0, 200);
            if (obj._logged[k] != null && (now - obj._logged[k]) < 60000) return;
            if (obj._loggedCount > 1000) { obj._logged = Object.create(null); obj._loggedCount = 0; }
            if (obj._logged[k] == null) obj._loggedCount++;
            obj._logged[k] = now;
            console.log('IT Profile: ' + String(text).replace(/[^\x20-\x7e]/g, '?').substring(0, 300));
        } catch (e) { }
    };

    obj.validNodeId = function (nodeid) {
        return (typeof nodeid == 'string' && /^node\/[\w.-]*\/[\w@$+-]{8,100}$/.test(nodeid));
    };

    obj.permissionHost = function () {
        var c = [obj.parent, obj.meshServer && obj.meshServer.pluginHandler];
        for (var i = 0; i < c.length; i++) {
            if (c[i] != null && typeof c[i].registerPermissions == 'function' && typeof c[i].getAccessPermissions == 'function') return c[i];
        }
        return null;
    };

    obj.registerPermissions = function () {
        var host = obj.permissionHost();
        if (host == null) return false;
        try { host.registerPermissions('itprofile', obj.PERMISSIONS); }
        catch (e) { obj.log('register', 'could not register plugin permissions: ' + ((e && e.message) || e)); return false; }
        // Without a registration MeshCentral's getAccessPermissions answers "nothing" for everybody, administrators
        // included. Check it is really there so that, if it is not, full administrators keep working (see canUse).
        if (host.pluginPermissions != null && host.pluginPermissions['itprofile'] == null) return false;
        return true;
    };

    // Resolves true / false. Fails closed: without a working permission system only full administrators pass.
    obj.canUse = function (user, key, ctx) {
        if (user == null) return Promise.resolve(false);
        var admin = ((user.siteadmin >>> 0) === 0xFFFFFFFF);
        var host = (obj._permsRegistered === true) ? obj.permissionHost() : null;
        if (host == null) {
            if (!admin) obj.log('noapi|' + user._id, 'refused "' + key + '" for ' + user._id + ': no working plugin permission API, only full administrators are allowed');
            return Promise.resolve(admin);
        }
        try {
            // ctx.meshid is always the mesh MeshCentral's database holds for the device (see authorize), never a browser value.
            return Promise.resolve(host.getAccessPermissions('itprofile', user, ctx)).then(function (has) {
                var ok = false;
                if (typeof has == 'function') ok = (has(key) === true);
                else if (Array.isArray(has)) ok = (has.indexOf(key) >= 0);
                else if (has != null && typeof has == 'object') ok = (has[key] === true);
                if (!ok) obj.log('deny|' + user._id + '|' + key + '|' + ctx.nodeid, 'refused "' + key + '" for ' + user._id + ' on ' + ctx.nodeid);
                return ok;
            }).catch(function (e) {
                obj.log('throw|' + key, 'permission check failed, access denied: ' + ((e && e.message) || e));
                return false;
            });
        } catch (e) {
            obj.log('throw|' + key, 'permission check failed, access denied: ' + ((e && e.message) || e));
            return Promise.resolve(false);
        }
    };

    // Resolves { allowed: { deviceTab, runScan } }. This is the single decision point for everything the plugin does.
    //  - the user is re-read from MeshCentral, so a deleted or changed account is seen at once
    //  - the device and its mesh come from MeshCentral's database (GetNodeWithRights), not from the browser
    //  - the user needs normal MeshCentral rights on the device AND the plugin permission
    //  - scanning also needs the tab permission: you manage what you are allowed to view
    obj.authorize = function (user, nodeid) {
        var none = { deviceTab: false, runScan: false };
        return new Promise(function (resolve) {
            try {
                var web = obj.meshServer.webserver, live = (user != null && web.users) ? web.users[user._id] : null;
                if (live == null || !obj.validNodeId(nodeid)) { resolve({ allowed: none }); return; }
                var domains = (obj.meshServer.config && obj.meshServer.config.domains) || {};
                var domain = domains[live.domain] || { id: live.domain };
                web.GetNodeWithRights(domain, live, nodeid, function (node, rights) {
                    try {
                        if (node == null || typeof node.meshid != 'string' || !rights) {
                            obj.log('rights|' + live._id + '|' + nodeid, 'refused ' + live._id + ' on ' + nodeid + ': no MeshCentral rights on the device');
                            resolve({ allowed: none }); return;
                        }
                        var ctx = { nodeid: nodeid, meshid: node.meshid }, keys = Object.keys(obj.PERMISSIONS);
                        Promise.all(keys.map(function (k) { return obj.canUse(live, k, ctx); })).then(function (r) {
                            var allowed = {};
                            keys.forEach(function (k, i) { allowed[k] = (r[i] === true); });
                            allowed.runScan = (allowed.runScan && allowed.deviceTab);
                            resolve({ allowed: allowed });
                        }, function () { resolve({ allowed: none }); });
                    } catch (e) { resolve({ allowed: none }); }
                });
            } catch (e) { resolve({ allowed: none }); }
        });
    };

    // ==========================================
    // Part 3: Server-side message routing. Everything a browser or an agent sends passes through serveraction().
    // ==========================================

    obj.sendAccess = function (ws, nodeid, allowed) {
        try { ws.send(JSON.stringify({ action: 'plugin', plugin: 'itprofile', method: 'onAccess', nodeid: nodeid, allowed: allowed })); } catch (e) { }
    };

    obj.sendError = function (ws, nodeid, text) {
        try { ws.send(JSON.stringify({ action: 'plugin', plugin: 'itprofile', method: 'loadInventoryError', message: text, nodeid: nodeid })); } catch (e) { }
    };

    obj.finish = function (reqid) {                 // closes a request: it can be answered once
        var e = obj._pending[reqid];
        delete obj._pending[reqid];
        if (e != null && obj._busy[e.nodeid] === reqid) delete obj._busy[e.nodeid];
        return e;
    };

    obj.prune = function () {
        var now = Date.now();
        Object.keys(obj._pending).forEach(function (k) { if ((now - obj._pending[k].t) > obj.REQUEST_TTL) obj.finish(k); });
    };

    obj.startScan = function (user, ws, nodeid) {
        return obj.authorize(user, nodeid).then(function (r) {
            if (r.allowed.runScan !== true) { obj.sendAccess(ws, nodeid, r.allowed); return; }   // refused: the tab learns it has no access
            var sid = ws.sessionId, agent = obj.meshServer.webserver.wsagents[nodeid];
            if (typeof sid != 'string' || agent == null || agent.dbNodeKey !== nodeid) { obj.sendError(ws, nodeid, 'Agent is offline or disconnected.'); return; }
            obj.prune();
            if (obj._busy[nodeid] != null) { obj.sendError(ws, nodeid, 'A scan is already running on this device. Wait for it to finish.'); return; }
            var reqid = crypto.randomBytes(16).toString('hex');
            obj._pending[reqid] = { sid: sid, uid: user._id, nodeid: nodeid, t: Date.now() };
            obj._busy[nodeid] = reqid;
            try {
                // The agent is told nothing about who asked: only the one-time id it must echo back.
                agent.send(JSON.stringify({ action: 'plugin', plugin: 'itprofile', pluginaction: 'getInventory', reqid: reqid }));
            } catch (e) {
                obj.finish(reqid);
                obj.sendError(ws, nodeid, 'Could not reach the agent.');
                return;
            }
            console.log('IT Profile: scan started by ' + String(user._id).replace(/[^\x20-\x7e]/g, '?') + ' on ' + nodeid);
        });
    };

    // Agent results are delivered only to the session that asked, only once, only from the device that was asked,
    // and only while that user still holds the permissions.
    obj.fromAgent = function (command, agent) {
        var kind = command.pluginaction;
        if (kind !== 'inventoryData' && kind !== 'inventoryError') return;      // an agent can only answer, never start anything
        if (typeof command.reqid != 'string' || !/^[0-9a-f]{32}$/.test(command.reqid)) return;
        var e = obj._pending[command.reqid];
        if (e == null) { obj.log('stray|' + agent.dbNodeKey, 'dropped an agent result with no matching request (device ' + agent.dbNodeKey + ')'); return; }
        if (e.nodeid !== agent.dbNodeKey) { obj.log('wrongnode|' + agent.dbNodeKey, 'dropped a result sent by device ' + agent.dbNodeKey + ' for a request made to ' + e.nodeid); return; }
        obj.finish(command.reqid);
        if ((Date.now() - e.t) > obj.REQUEST_TTL) return;

        var response = { action: 'plugin', plugin: 'itprofile', nodeid: e.nodeid };
        if (kind === 'inventoryData' && command.success === true && command.data != null && typeof command.data == 'object') {
            response.method = 'loadInventoryData'; response.data = command.data;
        } else {
            response.method = 'loadInventoryError';
            response.message = (typeof command.message == 'string') ? command.message.substring(0, 2000) : 'The agent did not return inventory data.';
        }
        var text = JSON.stringify(response);
        if (text.length > obj.MAX_RESULT_CHARS) {
            text = JSON.stringify({ action: 'plugin', plugin: 'itprofile', method: 'loadInventoryError', nodeid: e.nodeid, message: 'The agent result was too large and was discarded.' });
        }

        var web = obj.meshServer.webserver;
        obj.authorize(web.users ? web.users[e.uid] : null, e.nodeid).then(function (r) {
            var ws = web.wssessions2 ? web.wssessions2[e.sid] : null;
            if (ws == null || (ws.userid != null && ws.userid !== e.uid)) return;
            if (r.allowed.runScan === true) { try { ws.send(text); } catch (x) { } }
            else obj.sendAccess(ws, e.nodeid, r.allowed);                       // permission was revoked while the scan ran
        });
    };

    obj.fromBrowser = function (command, session) {
        var nodeid = command.nodeid, ws = session.ws, user = session.user;
        if (!obj.validNodeId(nodeid)) return;
        if (command.pluginaction === 'checkAccess') {
            var now = Date.now(), prev = ws._itprofileCheck;
            if (prev != null && prev.nodeid === nodeid && (now - prev.t) < 2000) return;   // throttle: same session, same device
            ws._itprofileCheck = { nodeid: nodeid, t: now };
            obj.authorize(user, nodeid).then(function (r) { obj.sendAccess(ws, nodeid, r.allowed); });
            return;
        }
        if (command.pluginaction === 'getInventory') { obj.startScan(user, ws, nodeid); return; }
        if (command.pluginaction === 'inventoryData' || command.pluginaction === 'inventoryError') {
            obj.log('spoof|' + user._id, 'ignored an agent-only message sent by a browser session of ' + user._id);
        }
        // every other action from a browser is ignored
    };

    obj.serveraction = function (command, myparent, grandparent) {
        try {
            if (command == null || command.plugin !== 'itprofile' || myparent == null) return;
            if (typeof myparent.dbNodeKey == 'string') { obj.fromAgent(command, myparent); return; }              // a connected agent
            if (myparent.user != null && myparent.ws != null) { obj.fromBrowser(command, myparent); return; }     // a logged-in browser session
        } catch (e) { obj.log('error', 'serveraction error: ' + ((e && e.message) || e)); }
    };

    return obj;
};
