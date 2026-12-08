"use strict";

var crypto = require('crypto');

module.exports.itprofile = function (parent) {
    var obj = {};
    obj.parent = parent;
    obj.meshServer = parent.parent;

    // Functions exposed to the frontend browser. MeshCentral serializes each one with toString(), so they must be
    // self-contained: no closure variables, only pluginHandler.itprofile.* and browser globals.
    obj.exports = ['onDeviceRefreshEnd', 'loadInventoryData', 'loadInventoryError', 'buildPrintable',
        'esc', 'forCurrentNode', 'elCan', 'requestAccess', 'removeTab', 'onAccess', 'applyPermissions',
        'fitResults', 'renderEditable', 'commitEdit', 'setScanning'];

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
                var known = ph._acc ? ph._acc[currentNode._id] : null, denied = (known != null && known.allowed.deviceTab !== true);
                ph.fitResults();
                if (denied && ((ph._idle = (ph._idle || 0) + 1) % 3) !== 0) return;
                ph.requestAccess();
            } catch (e) { }
        }, 10000);
        if (!ph.elCan('deviceTab')) return;

        var fresh = !document.getElementById('pluginItProfile');
        pluginHandler.registerPluginTab({ tabTitle: 'IT Profile', tabId: 'pluginItProfile' });
        if (fresh) {
            // The answer usually arrives after MeshCentral built the tab bar, so show our tab the way MeshCentral would have.
            var span = document.getElementById('p19ph-pluginItProfile'), pg = document.getElementById('pluginItProfile');
            var last = (typeof getstore === 'function') ? getstore('_curPluginPage', null) : null;
            if (span && last === 'pluginItProfile') pluginHandler.callPluginPage('pluginItProfile', span);
            else if (span && pg && !span.classList.contains('on')) pg.style.display = 'none';
        }

        // MeshCentral clears and rebuilds the whole tab bar on every device refresh, which used to wipe the result.
        // The tab's page is therefore kept in memory per device (results, edits and typed fields included) and put
        // back here. It lasts until the browser page is refreshed, or until the permission is taken away.
        ph._roots = ph._roots || {};
        ph._profiles = ph._profiles || {};       // model backup, keyed by device; cleared with the root on permission loss
        var page = document.getElementById('pluginItProfile'), live = document.getElementById('itprofRoot'), kept = ph._roots[currentNode._id];
        if (!page) return;
        if (live && live === kept) { ph.applyPermissions(); ph.fitResults(); return; }     // still on screen
        page.innerHTML = '';
        if (kept) {
            page.appendChild(kept); ph.applyPermissions(); ph.fitResults();
            var sm = kept.querySelector('#itprofSummary');                 // an element taken out of the page forgets how far it was scrolled
            if (sm && kept._scroll) sm.scrollTop = kept._scroll;
            return;
        }

        var today = new Date().toISOString().slice(0, 10);
        var fieldStyle = 'font-size:12px; padding:1px 4px; box-sizing:border-box;';

        var html = ''
            + '<div style="padding:6px 10px;" id="itprofRoot">'
            + '  <div style="display:flex; flex-wrap:wrap; align-items:center; gap:6px 10px; margin-bottom:6px;">'
            + '    <span style="font-size:15px; font-weight:bold;">IT Inventory Profile <span id="itprofVersion" title="Version of the plugin script this page is running" style="font-size:10px; font-weight:normal; opacity:0.5;">v1.1.9</span></span>'
            + '    <span style="font-size:15px; font-weight:bold;">IT Inventory Profile <span id="itprofVersion" title="Version of the plugin script this page is running" style="font-size:10px; font-weight:normal; opacity:0.5;">v1.3.0</span></span>'
            + '    <button id="itprofRefreshBtn" class="btn btn-primary" style="padding:2px 10px; font-size:12px;">Scan Device</button>'
            + '    <button id="itprofPrintBtn" type="button" class="btn btn-default" style="padding:2px 10px; font-size:12px;" disabled>Print / Export Form</button>'
            + '    <span id="itprofStatus" style="flex:1; min-width:140px; font-size:12px; opacity:0.7;">Ready.</span>'
            + '  </div>'
            + '  <div style="display:flex; flex-wrap:wrap; align-items:center; gap:4px 14px; margin-bottom:6px; font-size:12px; background: rgba(128,128,128,0.1); padding:4px 8px; border-radius:4px; border:1px solid rgba(128,128,128,0.2);">'
            + '    <b>Record details (manual)</b>'
            + '    <label>Date of Profiling <input type="date" id="itprofDate" value="' + today + '" style="width:125px; ' + fieldStyle + '"></label>'
            + '    <label>Control No. <input type="text" id="itprofControlNo" style="width:100px; ' + fieldStyle + '"></label>'
            + '    <label>Name of User <input type="text" id="itprofUserName" style="width:150px; ' + fieldStyle + '"></label>'
            + '    <label>Dept./Branch <input type="text" id="itprofDept" style="width:130px; ' + fieldStyle + '"></label>'
            + '  </div>'
            + '  <div id="itprofSummary" style="font-size:13px; line-height:1.4; overflow-y:auto; overflow-x:hidden;"></div>'
            + '</div>';

        QA('pluginItProfile', html);
        var builtRoot = document.getElementById('itprofRoot');
        builtRoot._nodeid = currentNode._id;
        ph._roots[currentNode._id] = builtRoot;
        var ids = Object.keys(ph._roots);
        if (ids.length > 10) delete ph._roots[ids[0]];                                     // keep the ten most recent devices
        if (ids.length > 10) {
            var discarded = ids[0];
            delete ph._roots[discarded];
            delete ph._profiles[discarded];
        }                                                                                   // keep the ten most recent devices
        ph.applyPermissions();
        ph.fitResults();

        // One set of page-wide handlers (the tab itself is rebuilt by MeshCentral from time to time).
        if (!document._itprofileScanHandler) {
            document._itprofileScanHandler = true;
            document.addEventListener('click', function (event) {
                var btn = event ? event.target : null;
                // switching tabs shows our page: size the result area once it is visible
                if (btn && btn.closest && btn.closest('#p19headers')) setTimeout(function () { try { pluginHandler.itprofile.fitResults(); } catch (e) { } }, 50);
                while (btn && btn !== document && btn.id !== 'itprofRefreshBtn') btn = btn.parentNode;
                if (!btn || btn === document) return;
                event.preventDefault();

                var p = pluginHandler.itprofile;
                // A click that cannot start a scan says why in the status line; it never does nothing at all.
                var say = function (text) { var st = document.getElementById('itprofStatus'); if (st) { st.style.color = '#d9534f'; st.textContent = text; } };
                try {
                    if (typeof p.elCan != 'function' || typeof p.setScanning != 'function') { say('Scan not started: this browser page has an old copy of the plugin. Restart MeshCentral, then hard-refresh the page (Ctrl+F5).'); return; }
                    // The server checks again; this only avoids sending a request that is certain to be refused.
                    if (!p.elCan('deviceTab') || !p.elCan('runScan')) { say('Scan not started: the server has not confirmed your permission for this device yet. Wait a few seconds and try again.'); return; }
                    if (typeof currentNode === 'undefined' || currentNode == null || !currentNode._id) { p.loadInventoryError(null, { message: 'No device selected.' }); return; }

                    var root = document.getElementById('itprofRoot');
                    if (!root) { say('Scan not started: the IT Profile tab is not on screen. Open it again.'); return; }
                    if (root._scanning) return;                      // one scan at a time per tab, however often the page is refreshed meanwhile
                    // An earlier result, with everything typed into it, stays on screen until the new result replaces it.
                    if (!root._itp) QH('itprofSummary', '');
                    p.setScanning(root, true);                       // Scan button off, status line counts the seconds, gives up after 190 s
                    meshserver.send({ action: 'plugin', plugin: 'itprofile', pluginaction: 'getInventory', nodeid: currentNode._id });
                } catch (err) {
                    try { if (typeof p.setScanning == 'function') p.setScanning(document.getElementById('itprofRoot'), false); } catch (e2) { }
                    say('Scan not started: ' + (err && err.message ? err.message : String(err)));
                    try { p.applyPermissions(); } catch (e3) { }
                }
            }, false);
            window.addEventListener('resize', function () { try { pluginHandler.itprofile.fitResults(); } catch (e) { } }, false);
            // remember how far the result is scrolled (scroll events do not bubble, so listen while they travel down)
            document.addEventListener('scroll', function (event) {
                var t = event ? event.target : null;
                if (t && t.id === 'itprofSummary' && t.parentNode) t.parentNode._scroll = t.scrollTop;
            }, true);
            // coming back to the browser tab: ask at once, so a revoke is noticed without waiting for the next poll
            document.addEventListener('visibilitychange', function () {
                try { if (!document.hidden) { pluginHandler.itprofile._accessAsked = null; pluginHandler.itprofile.requestAccess(); } } catch (e) { }
            }, false);
        }

        // MeshCentral can replace or restore this tab's DOM. Delegate printing from document so the
        // Print / Export control always works for both freshly drawn and persisted scan results.
        if (!document._itprofilePrintHandler) {
            document._itprofilePrintHandler = true;
            document.addEventListener('click', function (event) {
                var btn = event ? (event.target || event.srcElement) : null;
                while (btn && btn !== document && btn.id !== 'itprofPrintBtn') btn = btn.parentNode;
                if (!btn || btn === document) return;
                if (event.preventDefault) event.preventDefault();
                if (btn.disabled) return;

                var root = btn;
                while (root && root !== document && root.id !== 'itprofRoot') root = root.parentNode;
                if (!root || root === document) return;

                try {
                    pluginHandler.itprofile.buildPrintable(root);
                } catch (err) {
                    var st = root.querySelector ? root.querySelector('#itprofStatus') : document.getElementById('itprofStatus');
                    if (st) st.style.color = '#d9534f';
                    if (st) st.textContent = 'Cannot print: ' + ((err && err.message) ? err.message : String(err));
                }
            }, false);
        }
    };

    obj.loadInventoryData = function (serverObj, msg) {
        var ph = pluginHandler.itprofile, esc = ph.esc;
        // The answer is drawn into the tab that belongs to the device it is about, whether that tab is on screen at
        // this moment or not (MeshCentral may just have rebuilt the tab bar, or another device may be open). That tab
        // is dropped as soon as a permission is lost (see onAccess); the server also sends the answer only while the
        // user still holds both permissions. No tab for that device, or no permission on it: show nothing.
        var rootEl = (msg != null && typeof msg.nodeid == 'string' && ph._roots) ? ph._roots[msg.nodeid] : null;
        if (!rootEl || !ph.elCan('deviceTab', msg.nodeid) || !ph.elCan('runScan', msg.nodeid)) return;

        // Empty answer or an error report from the agent: handled like any other failed scan.
        if (!msg.data) { ph.loadInventoryError(null, { nodeid: msg.nodeid, message: 'No data returned from Agent.' }); return; }
        var d = msg.data;
        if (d.error) { ph.loadInventoryError(null, { nodeid: msg.nodeid, message: 'Agent reported an error: ' + String(d.error) }); return; }

        ph.setScanning(rootEl, false);                        // the scan is over
        if (ph.forCurrentNode(msg)) ph.applyPermissions();    // re-enable the button (done on return for another device's tab)

        var statusEl = rootEl.querySelector('#itprofStatus');
        var summaryEl = rootEl.querySelector('#itprofSummary');

        if (statusEl) { statusEl.style.color = ''; statusEl.textContent = 'Scan complete. The result stays here until you scan again or refresh the page.'; }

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
        function str(x) { return (x == null) ? '' : String(x); }
        var localUsersStr = '';
        if (d.localUsers) {
            var uParts = [];
            for (var uIdx = 0; uIdx < d.localUsers.length; uIdx++) {
                uParts.push(d.localUsers[uIdx].name + (d.localUsers[uIdx].isAdmin ? ' (Admin)' : ''));
            }
            localUsersStr = uParts.join(', ');
        }

        // Plain (unescaped) values: they are escaped where they are drawn, and the edit buttons work on these.
        var sysInfoPairs = [
            ['Built Category', str(d.builtCategory)],
            ['Processor Type', str(d.processorType)],
            ['Operative System', str(d.operatingSystem) + ' (' + str(d.osVersion) + ')'],
            ['Product Key', str(d.productKey)],
            ['Connection', str(d.connectionType)],
            ['System Type', str(d.systemType)],
            ['IPv4 Address', str(d.ipv4Address)],
            ['Computer Name', str(d.computerName)],
            ['Subnet Mask', str(d.subnetMask)],
            ['Login Name', str(d.loginName)],
            ['Default Gateway', str(d.defaultGateway)],
            ['User Accounts', str(localUsersStr)],
            ['Preferred DNS', str(d.preferredDNS)],
            ['Windows Image Date', str(d.windowsImageDate)],
            ['USB Storage', str(d.usbStorage)],
            ['Windows Restore Point Date', str(d.restorePointDate) || 'None found']
        ];
        var sysModel = [];
        for (var sp = 0; sp < sysInfoPairs.length; sp++) {
            sysModel.push({ k: sysInfoPairs[sp][0], v: sysInfoPairs[sp][1], o: sysInfoPairs[sp][1] });
        }

        // ---- Software checklist ----
        var swModel = [];
        if (d.installedSoftwareChecklist) {
            var keys = Object.keys(d.installedSoftwareChecklist);
            for (var ck = 0; ck < keys.length; ck++) {
                var found = d.installedSoftwareChecklist[keys[ck]];
                swModel.push({ name: keys[ck], on: !!found, v: found ? String(found) : '', oOn: !!found, oV: found ? String(found) : '' });
            }
        }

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
        var soStyle = 'width:100%; font-size:12px; padding:1px 4px; box-sizing:border-box;';
        var signoffHtml = '<div style="display:grid; grid-template-columns: 1fr 1fr 1fr; gap:8px;">'
            + '<div>Profiled by: <input type="text" id="itprofSignProfiled" style="' + soStyle + '" placeholder="Technician in-charge"></div>'
            + '<div>Accepted by: <input type="text" id="itprofSignAccepted" style="' + soStyle + '" placeholder="User / Accountable Person"></div>'
            + '<div>Evaluated by: <input type="text" id="itprofSignEvaluated" style="' + soStyle + '" placeholder="InfoSec Team"></div>'
            + '</div>';

        var sectionStyle = 'margin-bottom:8px; background: rgba(128,128,128,0.1); padding:8px 10px; border-radius:5px; border:1px solid rgba(128,128,128,0.2);';
        var titleStyle = 'display:flex; align-items:center; gap:4px; font-weight:bold; margin-bottom:6px;';
        // header with room for the edit buttons (drawn by renderEditable)
        function editableTitle(title, sec) {
            return '<div style="' + titleStyle + '"><span>' + title + '</span><span data-btns="' + sec + '" style="display:inline-flex; gap:2px;"></span></div>';
        }

        var summaryHtml = ''
            + '<div style="' + sectionStyle + '"><div style="' + titleStyle + '">Computer Hardware Information</div>' + hwTableHtml + '</div>'
            + '<div style="' + sectionStyle + '">' + editableTitle('System Information', 'sys') + '<div data-body="sys"></div></div>'
            + '<div style="' + sectionStyle + '">' + editableTitle('Software Applications Installed', 'sw') + '<div data-body="sw"></div>' + allSoftwareHtml + '</div>'
            + '<div style="' + sectionStyle + '"><div style="' + titleStyle + '">Sign-off</div>' + signoffHtml + '</div>'
            + '<div style="margin-top:6px; opacity:0.6; font-size:12px; text-align:right;"><i>Scanned at: ' + esc(d.collectedAt) + '</i></div>';

        if (summaryEl) summaryEl.innerHTML = summaryHtml;

        // The data and the edits live on the tab's root element, which is kept across MeshCentral's tab-bar rebuilds.
        if (rootEl) {
            rootEl._itp = { d: d, sys: sysModel, sw: swModel, editing: { sys: false, sw: false } };
            // MeshCentral may reattach a tab root between the scan response and a later button click.
            // Keep the same model per device as a fallback; it is removed whenever scan permission is removed.
            ph._profiles = ph._profiles || {};
            ph._profiles[rootEl._nodeid] = rootEl._itp;
            ph.renderEditable(rootEl, 'sys', false);
            ph.renderEditable(rootEl, 'sw', false);
        }

        // The document-level handler is used rather than an element onclick assignment: MeshCentral can
        // replace or restore the tab DOM after a device refresh. Keep the permission gate on the button too.
        var pBtn = rootEl.querySelector('#itprofPrintBtn');
        if (pBtn) pBtn.disabled = !ph.elCan('deviceTab', rootEl._nodeid) || !ph.elCan('runScan', rootEl._nodeid);

        if (summaryEl) {
            summaryEl.onclick = function (event) {
                var target = event ? (event.target || event.srcElement) : null;
                var ph2 = pluginHandler.itprofile;

                // edit / save / cancel buttons in the section headers
                var editBtn = (target && target.closest) ? target.closest('button[data-act]') : null;
                if (editBtn) {
                    if (event.preventDefault) event.preventDefault();
                    var holder = document.getElementById('itprofRoot');
                    if (!ph2.elCan('deviceTab') || !ph2.elCan('runScan') || !holder || !holder._itp) return;
                    var section = editBtn.getAttribute('data-sec'), act = editBtn.getAttribute('data-act');
                    if (section !== 'sys' && section !== 'sw') return;
                    if (act === 'edit') { holder._itp.editing[section] = true; ph2.renderEditable(holder, section, true); }
                    else if (act === 'save' || act === 'cancel') { ph2.commitEdit(holder, section, act === 'save'); }
                    return;
                }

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

            // Enter saves and Escape cancels while a section header's editor is open
            summaryEl.onkeydown = function (event) {
                var t = event ? event.target : null, ph2 = pluginHandler.itprofile;
                if (!t || !t.closest || !(event.key === 'Enter' || event.key === 'Escape')) return;
                var body = t.closest('[data-body]');
                var holder = document.getElementById('itprofRoot');
                if (!body || !holder || !holder._itp || t.tagName !== 'INPUT' || t.type === 'checkbox') return;
                var section = body.getAttribute('data-body');
                if (!holder._itp.editing[section] || !ph2.elCan('runScan')) return;
                if (event.preventDefault) event.preventDefault();
                ph2.commitEdit(holder, section, event.key === 'Enter');
            };
        }

        if (ph.forCurrentNode(msg)) ph.fitResults();
    };


    obj.buildPrintable = function (root) {
        var ph = pluginHandler.itprofile, esc = ph.esc;
        if (!root || root.id !== 'itprofRoot') root = document.getElementById('itprofRoot');

        var stEl = root && root.querySelector ? root.querySelector('#itprofStatus') : document.getElementById('itprofStatus');
        var origText = stEl ? stEl.textContent : '', origColor = stEl ? stEl.style.color : '';
        function say(text, red, ms) {
            if (!stEl) return;
            stEl.style.color = red ? '#d9534f' : '';
            stEl.textContent = text;
            setTimeout(function () {
                if (stEl.textContent === text) {
                    stEl.textContent = origText;
                    stEl.style.color = origColor;
                }
            }, ms);
        }
        function note(text) { say(text, true, 10000); }

        if (!root) { note('Cannot print: the IT Profile tab is not available. Open it again and retry.'); return; }
        if (!ph.elCan('deviceTab', root._nodeid) || !ph.elCan('runScan', root._nodeid)) {
            note('Cannot print: the server has not confirmed your permission for this device yet. Wait a few seconds and try again.');
            return;
        }

        // The visible result is authoritative for printing. MeshCentral can rebuild a tab element after a
        // scan, so never make exporting depend on a private property remaining on that particular element.
        var summary = root.querySelector ? root.querySelector('#itprofSummary') : document.getElementById('itprofSummary');
        if (!summary || !summary.querySelector || !summary.querySelector('table')) {
            note('Nothing to print yet. Run a scan first.');
            return;
        }

        // Commit model-backed edits when the model is available. If it is not, the cloned form values below
        // still preserve exactly what the user can see and has typed.
        var m = root._itp;
        if (!m || !m.d) { note('Nothing to print yet. Run a scan first.'); return; }
        if ((!m || !m.d) && ph._profiles && root._nodeid) m = ph._profiles[root._nodeid];
        if (m && m.d) {
            if (root._itp !== m) root._itp = m;
            ph.commitEdit(root, 'sys', true);
            ph.commitEdit(root, 'sw', true);
        }

        // Preserve pending edits in the same in-memory result that survives MeshCentral tab rebuilds.
        ph.commitEdit(root, 'sys', true);
        ph.commitEdit(root, 'sw', true);

        var d = m.d, installed = Array.isArray(d.installedSoftwareAll) ? d.installedSoftwareAll : [];
        function val(id) {
            var el = root.querySelector ? root.querySelector('#' + id) : document.getElementById(id);
            return el ? esc(el.value) : '';
        }

        var rowsForPrint = root.querySelectorAll('#itprofSummary table tbody tr');
        var hwRowsPrintHtml = '';
        for (var i = 0; i < rowsForPrint.length; i++) {
            var cells = rowsForPrint[i].querySelectorAll('td'), cellVals = [];
            for (var c = 0; c < cells.length; c++) {
                var inp = cells[c].querySelector('input, textarea');
                cellVals.push(esc(inp ? inp.value : (cells[c].textContent || cells[c].innerText || '')));
        // Make a print-only snapshot of the visible result. DOM properties hold live form values, while
        // innerHTML alone would otherwise retain stale/default values for inputs and textareas.
        var printedSummary = summary.cloneNode(true), fields = printedSummary.querySelectorAll('input, textarea, select'), i;
        for (i = 0; i < fields.length; i++) {
            var field = fields[i], replacement = document.createElement('span'), value;
            if (field.type === 'checkbox') value = field.checked ? '☑' : '☐';
            else value = (field.value == null) ? '' : String(field.value);
            replacement.appendChild(document.createTextNode(value));
            if (field.type === 'checkbox') replacement.style.marginRight = '4px';
            else {
                replacement.style.whiteSpace = 'pre-wrap';
                replacement.style.minHeight = '1em';
            }
            hwRowsPrintHtml += '<tr><td>' + cellVals.join('</td><td>') + '</td></tr>';
            if (field.parentNode) field.parentNode.replaceChild(replacement, field);
        }

        var sysPrintHtml = '<div style="display:grid; grid-template-columns:1fr 1fr; gap:4px 16px;">';
        for (var sIdx = 0; sIdx < m.sys.length; sIdx++) {
            sysPrintHtml += '<div><b>' + esc(m.sys[sIdx].k) + ':</b> ' + (m.sys[sIdx].v ? esc(m.sys[sIdx].v) : '<i>Not available</i>') + '</div>';
        var buttons = printedSummary.querySelectorAll('[data-btns], button');
        for (i = buttons.length - 1; i >= 0; i--) {
            if (buttons[i].parentNode) buttons[i].parentNode.removeChild(buttons[i]);
        }
        sysPrintHtml += '</div>';
        var details = printedSummary.querySelectorAll('details');
        for (i = 0; i < details.length; i++) details[i].open = true;

        var softwareChecklistHtml = '<div style="display:grid; grid-template-columns:1fr 1fr; gap:2px 12px;">';
        for (var wIdx = 0; wIdx < m.sw.length; wIdx++) {
            var item = m.sw[wIdx];
            softwareChecklistHtml += '<div>' + (item.on ? '&#9745;' : '&#9744;') + ' ' + esc(item.name)
                + (item.on && item.v ? (' <span style="opacity:0.6;">(' + esc(item.v) + ')</span>') : '') + '</div>';
        }
        softwareChecklistHtml += '</div>';

        var allSoftwarePrintHtml = '<div style="font-size:12px; margin-top:6px;"><b>All detected installed programs (' + installed.length + ')</b>';
        for (var asPrintIdx = 0; asPrintIdx < installed.length; asPrintIdx++) {
            var printSw = installed[asPrintIdx] || {};
            allSoftwarePrintHtml += '<div>' + esc(printSw.name)
                + (printSw.version ? (' <span style="opacity:0.6;">v' + esc(printSw.version) + '</span>') : '') + '</div>';
        }
        allSoftwarePrintHtml += '</div>';

        var signoffPrintHtml = '<table><tr><td><b>Profiled by:</b> ' + val('itprofSignProfiled')
            + '</td><td><b>Accepted by:</b> ' + val('itprofSignAccepted')
            + '</td><td><b>Evaluated by:</b> ' + val('itprofSignEvaluated') + '</td></tr></table>';

        var printHtml = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>IT Inventory Profile - ' + esc(d.computerName) + '</title>'
        var titleName = (m && m.d && m.d.computerName) ? m.d.computerName : 'Device';
        var printHtml = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>IT Inventory Profile - ' + esc(titleName) + '</title>'
            + '<style>@page{margin:12mm;}body{font-family:Arial,sans-serif;font-size:12px;margin:0;}table{width:100%;border-collapse:collapse;margin-bottom:16px;}'
            + 'td,th{border:1px solid #333;padding:4px 6px;text-align:left;vertical-align:top;}h1{font-size:18px;}h2{font-size:14px;margin-top:20px;}</style></head><body>'
            + 'td,th{border:1px solid #333;padding:4px 6px;text-align:left;vertical-align:top;}h1{font-size:18px;}h2{font-size:14px;margin-top:20px;}'
            + 'details>div{display:block !important;max-height:none !important;overflow:visible !important;}</style></head><body>'
            + '<h1>IT Inventory Profile (SIDC-SS-F-ICT-013)</h1>'
            + '<table><tr><td><b>Date of Profiling:</b> ' + val('itprofDate') + '</td><td><b>Control No.:</b> ' + val('itprofControlNo') + '</td></tr>'
            + '<tr><td><b>Name of User:</b> ' + val('itprofUserName') + '</td><td><b>Dept./Branch:</b> ' + val('itprofDept') + '</td></tr></table>'
            + '<h2>Computer Hardware Information</h2>'
            + '<table><thead><tr><th>Component</th><th>Specifications</th><th>Property No./Serial</th><th>Acquisition Date</th><th>Acquisition Cost</th></tr></thead>'
            + '<tbody>' + hwRowsPrintHtml + '</tbody></table>'
            + '<h2>System Information</h2>' + sysPrintHtml
            + '<h2>Software Applications Installed</h2>' + softwareChecklistHtml + allSoftwarePrintHtml
            + '<h2>Sign-off</h2>' + signoffPrintHtml
            + printedSummary.innerHTML
            + '</body></html>';

        // window.open() and print() remain in this click call stack. That is important because popup blockers
        // and browser user-activation rules commonly reject deferred print calls.
        var popup = null;
        try { popup = window.open('', '_blank'); } catch (openErr) { popup = null; }
        if (popup && popup.document) {
            try {
                popup.document.open();
                popup.document.write(printHtml);
                popup.document.close();
                popup.focus();
                popup.print();
                say('Print dialog opened. Choose "Save as PDF" to export the form.', false, 6000);
                return;
            } catch (popupErr) {
                try { popup.close(); } catch (closeErr) { }
            }
        }

        // When a separate window is blocked, use an off-screen (not display:none/visibility:hidden) frame.
        // The previous hidden frame plus delayed print often lost user activation and silently did nothing.
        try {
            var fr = document.createElement('iframe');
            fr.setAttribute('title', 'IT Profile print form');
            fr.style.cssText = 'position:fixed; left:-10000px; top:-10000px; width:1px; height:1px; border:0;';
            document.body.appendChild(fr);
            var frameWindow = fr.contentWindow, frameDocument = frameWindow ? frameWindow.document : null;
            if (!frameDocument) throw new Error('The browser did not create a print frame.');
            frameDocument.open();
            frameDocument.write(printHtml);
            frameDocument.close();
            frameWindow.focus();
            frameWindow.print();
            say('Print dialog opened. Choose "Save as PDF" to export the form.', false, 6000);
            setTimeout(function () { try { if (fr.parentNode) fr.parentNode.removeChild(fr); } catch (removeErr) { } }, 60000);
        } catch (frameErr) {
            note('Cannot print: the browser blocked the print window or dialog. Allow pop-ups for this site and try again.');
        }
    };

    obj.loadInventoryError = function (serverObj, msg) {
        var ph = pluginHandler.itprofile;
        // the tab of the device the message is about, on screen or not (a message with no device is a browser-side error)
        var root = (msg != null && typeof msg.nodeid == 'string' && ph._roots) ? ph._roots[msg.nodeid] : null;
        if (msg != null && msg.nodeid != null && !root) return;                      // no tab for that device: nothing to show it in
        if (root == null) root = document.getElementById('itprofRoot');              // browser-side error: the tab on screen

        var statusEl = root ? root.querySelector('#itprofStatus') : document.getElementById('itprofStatus');
        var summaryEl = root ? root.querySelector('#itprofSummary') : document.getElementById('itprofSummary');
        var errorText = (msg && msg.message) ? String(msg.message) : 'Unknown error occurred.';

        // The scan is over (or was never running here). A result that is on screen, with its edits, is left alone:
        // the message goes in the status line. Without a result the message is shown in the result area as before.
        // "busy" means another scan on this device is already in progress (started by someone else); nothing failed.
        ph.setScanning(root, false);
        if (statusEl) {
            statusEl.style.color = (msg && msg.busy) ? '' : '#d9534f';
            statusEl.textContent = (msg && msg.busy) ? errorText : ((root && root._itp) ? ('Scan failed: ' + errorText + ' The earlier result is still shown.') : 'Failed to load inventory data.');
        }
        if (summaryEl && !(root && root._itp) && !(msg && msg.busy)) {
            summaryEl.innerHTML = '<span style="color:#d9534f;"><b>Error:</b> ' + ph.esc(errorText) + '</span>';
        }
        if (root == null || ph.forCurrentNode(msg) || (msg != null && msg.nodeid == null)) ph.applyPermissions();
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

    // True when the server's latest answer for the device (default: the one on screen) said yes. The answer stands until
    // the next one replaces it: it does not run out on its own, because answers stop coming while the browser tab is in the
    // background, and a tab that quietly lost its permission state used to be dropped, result and all, at the next refresh.
    obj.elCan = function (key, nodeid) {
        var ph = pluginHandler.itprofile;
        var id = (nodeid != null) ? nodeid : ((typeof currentNode != 'undefined' && currentNode != null) ? currentNode._id : null);
        if (id == null || ph._acc == null) return false;
        var a = ph._acc[id];
        return (a != null && a.allowed[key] === true);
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
        var b = document.getElementById('itprofRefreshBtn'), p = document.getElementById('itprofPrintBtn'), here = document.getElementById('itprofRoot');
        if (b) { b.disabled = !can || !!(here && here._scanning); b.style.display = can ? '' : 'none'; }   // off while a scan runs
        if (p) { p.disabled = !can || !here || !here._itp; p.style.display = can ? '' : 'none'; }
        var st = document.getElementById('itprofStatus');
        if (st) {
            if (!can) { st.innerHTML = 'You can view this tab, but you do not have permission to run scans on this device.'; st.setAttribute('data-perm', '1'); }
            else if (st.getAttribute('data-perm')) { st.innerHTML = 'Ready.'; st.removeAttribute('data-perm'); }
        }
    };

    // Marks a device's tab as scanning (on) or not. While a scan runs the Scan button stays off, however often MeshCentral
    // refreshes the page, and the status line counts the seconds. The server gives up on a silent device after 180 s and
    // says so; if no message arrives the tab lets go by itself after 190 s so that it never stays stuck.
    obj.setScanning = function (root, on) {
        var ph = pluginHandler.itprofile;
        if (!root) return;
        if (root._tick) { clearInterval(root._tick); root._tick = null; }
        root._scanning = on ? Date.now() : 0;
        if (!on) return;
        var b = root.querySelector('#itprofRefreshBtn'), st0 = root.querySelector('#itprofStatus');
        if (b) b.disabled = true;
        if (st0) { st0.style.color = ''; st0.removeAttribute('data-perm'); st0.textContent = 'Scanning endpoint for inventory data... 0 s (the first run can take a minute while WMI/CIM queries complete.)'; }
        root._tick = setInterval(function () {
            var secs = Math.round((Date.now() - root._scanning) / 1000), st = root.querySelector('#itprofStatus');
            if (!root._scanning || !ph._roots || ph._roots[root._nodeid] !== root) { clearInterval(root._tick); root._tick = null; root._scanning = 0; return; }   // finished, or the tab was dropped
            if (secs > 190) {
                ph.setScanning(root, false);
                if (st) { st.style.color = '#d9534f'; st.textContent = 'No answer from the device within 3 minutes. Check that it is online, then scan again.'; }
                if (typeof currentNode != 'undefined' && currentNode != null && currentNode._id === root._nodeid) ph.applyPermissions();
                return;
            }
            if (st) st.textContent = 'Scanning endpoint for inventory data... ' + secs + ' s (the first run can take a minute while WMI/CIM queries complete.)';
        }, 1000);
    };

    obj.fitResults = function () {                            // let the result area use the room that is left in the window
        var el = document.getElementById('itprofSummary');
        if (!el || typeof window == 'undefined') return;
        var top = el.getBoundingClientRect().top, room = Math.floor(window.innerHeight - top - 12);
        el.style.maxHeight = Math.max(room, 240) + 'px';
    };

    // Draws a section's header buttons and body. Sections: 'sys' (System Information), 'sw' (Software checklist).
    // editing = false: values as text; true: inputs, with save and cancel buttons.
    obj.renderEditable = function (root, sec, editing) {
        var ph = pluginHandler.itprofile, esc = ph.esc, m = root ? root._itp : null;
        if (!m || (sec !== 'sys' && sec !== 'sw')) return;
        var body = root.querySelector('[data-body="' + sec + '"]'), btns = root.querySelector('[data-btns="' + sec + '"]');
        if (!body || !btns) return;
        var svg = function (inner) { return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + inner + '</svg>'; };
        var icon = {
            edit: svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>'),
            save: svg('<polyline points="20 6 9 17 4 12"/>'),
            cancel: svg('<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>')
        };
        var label = (sec === 'sys') ? 'System Information' : 'Software Applications Installed';
        var button = function (act, title) {
            return '<button type="button" data-act="' + act + '" data-sec="' + sec + '" title="' + title + '" aria-label="' + title + ' - ' + label + '" '
                + 'style="background:none; border:1px solid transparent; border-radius:3px; color:inherit; cursor:pointer; padding:2px 4px; line-height:0; opacity:0.75;">' + icon[act] + '</button>';
        };
        btns.innerHTML = editing ? (button('save', 'Save changes') + button('cancel', 'Cancel')) : button('edit', 'Edit');

        var h, i, r;
        if (sec === 'sys') {
            h = '<div style="display:grid; grid-template-columns: 1fr 1fr; gap:4px 16px;">';
            for (i = 0; i < m.sys.length; i++) {
                r = m.sys[i];
                h += '<div><b>' + esc(r.k) + ':</b> ' + (editing
                    ? '<input type="text" data-i="' + i + '" value="' + esc(r.v) + '" style="width:58%; font-size:12px; padding:1px 4px; box-sizing:border-box;">'
                    : (r.v ? ('<span' + (r.v !== r.o ? (' title="' + (r.o ? ('Edited. Scanned value: ' + esc(r.o)) : 'Edited. No value was scanned.') + '" style="border-bottom:1px dotted;"') : '') + '>' + esc(r.v) + '</span>')
                           : '<i style="opacity:0.6;">Not available</i>')) + '</div>';
            }
        } else {
            h = '<div style="display:grid; grid-template-columns: 1fr 1fr; gap:2px 12px;">';
            for (i = 0; i < m.sw.length; i++) {
                r = m.sw[i];
                h += '<div><input type="checkbox" data-i="' + i + '" ' + (r.on ? 'checked ' : '') + (editing ? '' : 'disabled ') + '> ' + esc(r.name)
                    + (editing ? (' <input type="text" data-v="' + i + '" value="' + esc(r.v) + '" placeholder="version / note" style="width:42%; font-size:12px; padding:1px 4px; box-sizing:border-box;">')
                               : ((r.on && r.v) ? (' <span style="opacity:0.6;">(' + esc(r.v) + ')</span>') : '')) + '</div>';
            }
        }
        body.innerHTML = h + '</div>';
    };

    // Ends editing of a section: save = keep what was typed, otherwise throw it away.
    obj.commitEdit = function (root, sec, save) {
        var ph = pluginHandler.itprofile, m = root ? root._itp : null;
        if (!m || !m.editing || m.editing[sec] !== true) return;
        if (save) {
            var inputs = root.querySelectorAll('[data-body="' + sec + '"] input'), i, idx;
            for (i = 0; i < inputs.length; i++) {
                if (sec === 'sys') {
                    idx = parseInt(inputs[i].getAttribute('data-i'), 10);
                    if (m.sys[idx]) m.sys[idx].v = inputs[i].value;
                } else if (inputs[i].type === 'checkbox') {
                    idx = parseInt(inputs[i].getAttribute('data-i'), 10);
                    if (m.sw[idx]) m.sw[idx].on = inputs[i].checked;
                } else {
                    idx = parseInt(inputs[i].getAttribute('data-v'), 10);
                    if (m.sw[idx]) m.sw[idx].v = inputs[i].value.replace(/^\s+|\s+$/g, '');
                }
            }
        }
        m.editing[sec] = false;
        ph.renderEditable(root, sec, false);
    };

    obj.onAccess = function (server, message) {
        var ph = pluginHandler.itprofile;
        if (message == null || typeof message.nodeid != 'string' || message.allowed == null || typeof message.allowed != 'object') return;
        var nodeid = message.nodeid, allowed = message.allowed, key = JSON.stringify(allowed);
        var tabOk = (allowed.deviceTab === true), scanOk = (tabOk && allowed.runScan === true);
        ph._acc = ph._acc || {};
        ph._refused = ph._refused || {};
        var before = ph._acc[nodeid];

        // One "no" is not enough to take away a tab or a scan result that is on screen: the server answers "no" on purpose
        // whenever a permission lookup fails, and such a failure can be momentary. The earlier answer stays in force, the
        // server is asked again in 3 seconds, and only a second "no" in a row is acted on.
        var losing = (before != null && ((before.allowed.deviceTab === true && !tabOk) || (before.allowed.runScan === true && !scanOk)));
        if (losing && !ph._refused[nodeid]) {
            ph._refused[nodeid] = true;
            setTimeout(function () { try { ph._accessAsked = null; ph.requestAccess(); } catch (e) { } }, 3000);
            return;
        }
        delete ph._refused[nodeid];

        ph._acc[nodeid] = { allowed: allowed, key: key, t: Date.now() };   // answers are kept per device until the next one
        var known = Object.keys(ph._acc);
        if (known.length > 50) delete ph._acc[known[0]];

        // A scan result is never kept without the permission to scan.
        if (!scanOk) {
        if (ph._roots && !scanOk) delete ph._roots[nodeid];
            if (ph._roots) delete ph._roots[nodeid];
            if (ph._profiles) delete ph._profiles[nodeid];
        }

        if (typeof currentNode == 'undefined' || currentNode == null || currentNode._id != nodeid) return;
        var shown = !!document.getElementById('p19ph-pluginItProfile');
        if (!tabOk) { if (shown) ph.removeTab(); return; }                 // the tab permission is gone (twice in a row): take the tab out
        if (shown && before != null && before.key === key) return;         // nothing changed
        // Allowed. Put the tab back if it is missing (MeshCentral may just have rebuilt the tab bar) or apply the changed
        // permission to it. A tab that is allowed is never torn down and rebuilt here, so nothing on it is lost and the
        // page does not jump to another tab.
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

    obj.sendError = function (ws, nodeid, text, busy) {
        try { ws.send(JSON.stringify({ action: 'plugin', plugin: 'itprofile', method: 'loadInventoryError', message: text, nodeid: nodeid, busy: (busy === true) })); } catch (e) { }
    };

    obj.finish = function (reqid) {                 // closes a request: it can be answered once
        var e = obj._pending[reqid];
        delete obj._pending[reqid];
        if (e != null && e.timer != null) { try { clearTimeout(e.timer); } catch (x) { } }
        if (e != null && obj._busy[e.nodeid] === reqid) delete obj._busy[e.nodeid];
        return e;
    };

    // A scan that nobody answered within the time limit: free the device and tell the user who asked, instead of
    // leaving the tab waiting and the device locked with no word.
    obj.expire = function (reqid) {
        var e = obj.finish(reqid);
        if (e == null) return;                                   // it was answered in time
        obj.log('expire|' + e.nodeid, 'scan on ' + e.nodeid + ' got no answer within ' + Math.round(obj.REQUEST_TTL / 1000) + ' s and was released');
        var web = obj.meshServer.webserver, ws = web.wssessions2 ? web.wssessions2[e.sid] : null;
        if (ws == null || (ws.userid != null && ws.userid !== e.uid)) return;
        obj.sendError(ws, e.nodeid, 'The device did not answer within ' + Math.round(obj.REQUEST_TTL / 60000) + ' minutes, so the scan was cancelled. Check that it is online, then scan again.');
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
            // A request that was sent to an agent connection that has since gone (the device reconnected) will never be
            // answered: release it now instead of making everybody wait out the time limit.
            var held = obj._busy[nodeid], heldEntry = (held != null) ? obj._pending[held] : null;
            if (heldEntry != null && heldEntry.agent !== agent) { obj.log('lost|' + nodeid, 'released a scan on ' + nodeid + ': the device reconnected'); obj.finish(held); }
            if (obj._busy[nodeid] != null) {
                var since = Math.max(0, Math.round((Date.now() - obj._pending[obj._busy[nodeid]].t) / 1000));
                obj.sendError(ws, nodeid, 'A scan is already running on this device (started ' + since + ' s ago). Wait for it to finish; if the device does not answer it is released after ' + Math.round(obj.REQUEST_TTL / 60000) + ' minutes.', true);
                return;
            }
            var reqid = crypto.randomBytes(16).toString('hex');
            obj._pending[reqid] = { sid: sid, uid: user._id, nodeid: nodeid, t: Date.now(), agent: agent, timer: null };
            obj._busy[nodeid] = reqid;
            try { obj._pending[reqid].timer = setTimeout(function () { obj.expire(reqid); }, obj.REQUEST_TTL); if (obj._pending[reqid].timer && obj._pending[reqid].timer.unref) obj._pending[reqid].timer.unref(); } catch (x) { }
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
