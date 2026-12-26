"use strict";

var crypto = require('crypto');
var zlib = require('zlib');

module.exports.itprofile = function (parent) {
    var obj = {};
    obj.parent = parent;
    obj.meshServer = parent.parent;

    // Functions exposed to the frontend browser. MeshCentral serializes each one with toString(), so they must be
    // self-contained: no closure variables, only pluginHandler.itprofile.* and browser globals.
    obj.exports = ['onDeviceRefreshEnd', 'loadInventoryData', 'loadInventoryError', 'buildPrintable',
        'esc', 'forCurrentNode', 'elCan', 'requestAccess', 'removeTab', 'onAccess', 'applyPermissions',
        'fitResults', 'renderEditable', 'commitEdit', 'setScanning', 'onResultClick', 'onResultKey', 'bindRoot', 'reattach',
        'requestProfiles', 'onProfiles', 'onToolbarClick', 'onSavedChange', 'collectForm', 'applyForm', 'setSpecText', 'syncDb'];

    obj.server_startup = function () {
        obj._permsRegistered = obj.registerPermissions();
        obj.initStore();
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

        // Plugins that register their tab after this one make MeshCentral rebuild this page's HTML (see reattach). Once all of
        // them have run, put this page back as it was, with its handlers, models and typed values.
        setTimeout(function () { try { pluginHandler.itprofile.reattach(); } catch (e) { } }, 0);
        if (!document._itprofileEditHandler) {
            document._itprofileEditHandler = true;
            document.addEventListener('click', function (event) { try { pluginHandler.itprofile.onResultClick(event); } catch (e) { } }, false);
            document.addEventListener('keydown', function (event) { try { pluginHandler.itprofile.onResultKey(event); } catch (e) { } }, false);
            document.addEventListener('click', function (event) { try { pluginHandler.itprofile.onToolbarClick(event); } catch (e) { } }, false);
            document.addEventListener('change', function (event) { try { pluginHandler.itprofile.onSavedChange(event); } catch (e) { } }, false);
        }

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
            + '<div style="padding:6px 10px;" id="itprofRoot" data-nodeid="' + pluginHandler.itprofile.esc(currentNode._id) + '">'
            + '  <div style="display:flex; flex-wrap:wrap; align-items:center; gap:6px 10px; margin-bottom:6px;">'
            + '    <span style="font-size:15px; font-weight:bold;">IT Inventory Profile <span id="itprofVersion" title="Version of the plugin script this page is running" style="font-size:10px; font-weight:normal; opacity:0.5;">v1.4.1</span></span>'
            + '    <button id="itprofRefreshBtn" class="btn btn-primary" style="padding:2px 10px; font-size:12px;">Scan Device</button>'
            + '    <button id="itprofPrintBtn" type="button" class="btn btn-default" style="padding:2px 10px; font-size:12px;" disabled>Print / Export Form</button>'
            + '    <button id="itprofSaveBtn" type="button" class="btn btn-default" style="padding:2px 10px; font-size:12px; display:none;" disabled title="Save this profile (scan result, edits and record details) to the database">Save</button>'
            + '    <select id="itprofSavedSel" style="display:none; font-size:12px; max-width:230px; padding:1px 2px;" title="Open a saved profile of this device"></select>'
            + '    <button id="itprofDelBtn" type="button" class="btn btn-default" style="padding:2px 8px; font-size:12px; display:none;" title="Delete every saved profile of this device from the database">Delete saved</button>'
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

        // Sections the endpoint could not (fully) collect. The server hands over only the known section names and states.
        var scanState = (d.scanStatus && typeof d.scanStatus === 'object') ? d.scanStatus : {};
        var SECTION_LABELS = { system: 'System information', memory: 'Memory', storage: 'Storage', devices: 'Video, optical and audio devices', printers: 'Printers', monitors: 'Monitors', peripherals: 'Keyboard, mouse and webcam', network: 'Network', accounts: 'User accounts and USB policy', software: 'Installed software', restore: 'Restore points', productKey: 'Windows product key' };
        var STATE_TEXT = { partial: 'collected only in part', failed: 'could not be collected', timeout: 'timed out and was not collected' };
        var problems = [];
        for (var secKey in SECTION_LABELS) {
            if (Object.prototype.hasOwnProperty.call(SECTION_LABELS, secKey) && STATE_TEXT[scanState[secKey]]) problems.push(secKey);
        }
        var warnings = (Object.prototype.toString.call(d.scanWarnings) === '[object Array]') ? d.scanWarnings : [];

        // A value the endpoint could not read must not look like "nothing there": say it was not collected.
        function gap(section, normal) {
            var st = scanState[section];
            if (st === 'failed') return 'Not collected (failed)';
            if (st === 'timeout') return 'Not collected (timed out)';
            return normal;
        }

        var secs = (typeof d.scanDurationMs === 'number') ? Math.max(1, Math.round(d.scanDurationMs / 1000)) : 0;
        if (statusEl) {
            statusEl.style.color = problems.length ? '#c77700' : '';
            statusEl.textContent = 'Scan complete' + (secs ? (' in ' + secs + ' s') : '') + '.'
                + (problems.length ? ' Some items could not be fully collected: see Collection notes.' : '')
                + ' The result stays here until you scan again or refresh the page.';
        }

        // ---- Build Computer Hardware Information rows ----
        // Each detected physical device receives its own row.
        // This keeps its serial/property number, acquisition date and cost separate.

        var rows = [
            [d.builtType || 'System Unit', (d.manufacturer || '') + ' ' + (d.model || '') + (d.biosVersion ? (' | BIOS ' + d.biosVersion) : ''), d.serialNumber || '', false],
            ['Processor', (d.cpu && d.cpu.name) ? (d.cpu.name + ' (' + (d.cpu.cores || '?') + 'C/' + (d.cpu.logicalProcessors || '?') + 'T)') : gap('system', ''), '', false],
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
            rows.push(['Memory (RAM)', (scanState.memory === 'failed' || scanState.memory === 'timeout') ? gap('memory', '') : ((d.memoryTotalGB || '?') + 'GB Total'), '', false]);
        }

        // "Storage Serial Number | Adapter Serial Number". The two come from different properties on the endpoint and are
        // never swapped or copied into each other. With only one of them, only that one is shown; with neither, N/A.
        var STORAGE_SERIAL_HINT = 'Storage Serial Number | Adapter Serial Number';
        function storageSerial(device) {
            var parts = [];
            if (device.serialNumber) parts.push(device.serialNumber);
            if (device.adapterSerialNumber) parts.push(device.adapterSerialNumber);
            return parts.length ? parts.join(' | ') : 'N/A';
        }

        if (d.storage && d.storage.length) {
            for (var storageIdx = 0; storageIdx < d.storage.length; storageIdx++) {
                var storageDevice = d.storage[storageIdx];
                rows.push([
                    'Storage Device',
                    (storageDevice.model || 'Unknown') + ' ' + (storageDevice.sizeGB || '?') + 'GB (' + (storageDevice.mediaType || '?') + ', ' + (storageDevice.healthStatus || '?') + ')',
                    storageSerial(storageDevice),
                    false,
                    STORAGE_SERIAL_HINT
                ]);
            }
        } else {
            rows.push(['Storage Device', gap('storage', 'Not detected'), '', false]);
        }

        function addDetectedRows(component, devices, noDeviceText, specification, serialNumber, serialHint) {
            var deviceList, deviceIdx, device;
            if (!devices || devices.length === 0) {
                rows.push([component, noDeviceText, '', false]);
                return;
            }
            deviceList = Object.prototype.toString.call(devices) === '[object Array]' ? devices : [devices];
            for (deviceIdx = 0; deviceIdx < deviceList.length; deviceIdx++) {
                device = deviceList[deviceIdx];
                rows.push([component, specification(device), serialNumber ? serialNumber(device) : '', false, serialHint || '']);
            }
        }

        addDetectedRows('Video Card', d.video, gap('devices', 'Not detected'), function (video) {
            return (video.name || 'Unknown') + (video.vramGB ? (' (' + video.vramGB + 'GB)') : '');
        });
        addDetectedRows('CD / DVD-ROM', d.optical, gap('devices', 'Not detected'), function (opticalDrive) {
            return opticalDrive || 'Unknown';
        });
        addDetectedRows('Keyboard', d.keyboard, gap('peripherals', 'Not detected'), function (keyboard) {
            return keyboard || 'Unknown';
        });
        addDetectedRows('Mouse', d.pointingDevice, gap('peripherals', 'Not detected'), function (pointingDevice) {
            return pointingDevice || 'Unknown';
        });
        addDetectedRows('Monitor', d.monitors, gap('monitors', 'Not detected (needs active display/driver)'), function (monitor) {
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

        addDetectedRows('Printer/s', d.printers, gap('printers', 'None detected'), function (printer) {
            return printer || 'Unknown';
        });
        addDetectedRows('External / Flash Drive', d.externalDrives, gap('storage', scanState.storage === 'partial' ? 'None found (the storage scan was incomplete)' : 'None connected at scan time'), function (externalDrive) {
            return (externalDrive.model || 'Unknown') + ' ' + (externalDrive.sizeGB || '?') + 'GB';
        }, storageSerial, STORAGE_SERIAL_HINT);
        addDetectedRows('Webcam', d.webcam, gap('peripherals', 'Not detected'), function (webcam) {
            return webcam || 'Unknown';
        });
        addDetectedRows('Speaker / Headset', d.audioDevices, gap('devices', 'Not detected'), function (audioDevice) {
            return audioDevice || 'Unknown';
        });

        var hwRowsHtml = '';
        for (var r = 0; r < rows.length; r++) {
            var comp = rows[r][0], spec = rows[r][1], serial = rows[r][2], manualOnly = rows[r][3], serialHint = rows[r][4] || '';
            hwRowsHtml += '<tr>'
                + '<td style="padding:4px 6px; border:1px solid rgba(128,128,128,0.3);">' + esc(comp) + '</td>'
                + '<td style="padding:4px 6px; border:1px solid rgba(128,128,128,0.3);">' + (manualOnly ? '<input type="text" placeholder="Manual entry" style="width:100%;">' : '<span class="itprofEditableSpec" tabindex="0" data-orig="' + esc(spec) + '" title="Click to edit" style="display:block; min-height:16px; cursor:text;">' + esc(spec) + '</span>') + '</td>'
                + '<td style="padding:4px 6px; border:1px solid rgba(128,128,128,0.3);">' + (serialHint
                    // Storage serials can hold two values ("storage | adapter"): a wrapping box shows both without widening the table.
                    ? ('<textarea data-nl="0" rows="1" placeholder="Property No." title="' + esc(serialHint) + '" style="width:100%; box-sizing:border-box; resize:none; overflow:hidden; font:inherit; margin:0;">' + esc(serial) + '</textarea>')
                    : ('<input type="text" value="' + esc(serial) + '" placeholder="Property No." style="width:100%;">')) + '</td>'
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
            ['Built Category', str(d.builtCategory) || gap('system', '')],
            ['Processor Type', str(d.processorType) || gap('system', '')],
            ['Operative System', (str(d.operatingSystem) || str(d.osVersion)) ? (str(d.operatingSystem) + ' (' + str(d.osVersion) + ')') : gap('system', '')],
            ['Product Key', str(d.productKey) || gap('productKey', '')],
            ['Connection', str(d.connectionType) || gap('network', '')],
            ['System Type', str(d.systemType) || gap('system', '')],
            ['IPv4 Address', str(d.ipv4Address) || gap('network', '')],
            ['Computer Name', str(d.computerName) || gap('system', '')],
            ['Subnet Mask', str(d.subnetMask) || gap('network', '')],
            ['Login Name', str(d.loginName) || gap('system', '')],
            ['Default Gateway', str(d.defaultGateway) || gap('network', '')],
            ['User Accounts', str(localUsersStr) || gap('accounts', '')],
            ['Preferred DNS', str(d.preferredDNS) || gap('network', '')],
            ['Windows Image Date', str(d.windowsImageDate) || gap('system', '')],
            ['USB Storage', str(d.usbStorage) || gap('accounts', '')],
            ['Windows Restore Point Date', str(d.restorePointDate) || gap('restore', 'None found')]
        ];
        var sysModel = [];
        for (var sp = 0; sp < sysInfoPairs.length; sp++) {
            sysModel.push({ k: sysInfoPairs[sp][0], v: sysInfoPairs[sp][1], o: sysInfoPairs[sp][1] });
        }

        // ---- Software checklist ----
        var swModel = [];
        // The programs the form asks about. Kept in step with the list in tools/collect.ps1 (a test checks that).
        var CHECKLIST_NAMES = ['Visual Basic 6(Manual Check)', 'AnyDesk', 'Google Chrome', 'Foxit PDF Reader', 'HWiNFO', 'WPS', 'Zoom', '7-Zip', 'Hamachi', 'MySQL Connector', 'Google Drive', 'pCloud', 'MySQL Tools', 'MySQL Server', 'SmartPSS', 'Viber', 'WhatsApp', 'SIDConnect', 'FortiClient', 'Wazuh', 'MySQL Connector Net', 'Microsoft Access Database Engine', 'SAP Crystal Reports Runtime', 'DigitalPersona'];
        var checklistFromScan = !!(d.installedSoftwareChecklist && Object.keys(d.installedSoftwareChecklist).length > 0);
        var checklist = d.installedSoftwareChecklist;
        if (!checklistFromScan) {                              // software could not be read: list every program, none ticked, all editable
            checklist = {};
            for (var cn = 0; cn < CHECKLIST_NAMES.length; cn++) checklist[CHECKLIST_NAMES[cn]] = null;
        }
        if (checklist) {
            var keys = Object.keys(checklist);
            for (var ck = 0; ck < keys.length; ck++) {
                var found = checklist[keys[ck]];
                // null = not installed; "" = installed but the program records no version; otherwise the version
                var isOn = (found !== null && found !== undefined && found !== false);
                swModel.push({ name: keys[ck], on: isOn, v: found ? String(found) : '', oOn: isOn, oV: found ? String(found) : '' });
            }
        }

        var allSoftware = (Object.prototype.toString.call(d.installedSoftwareAll) === '[object Array]') ? d.installedSoftwareAll : [];
        var allSoftwareHtml = '<details class="itprofAllSoftware" style="margin-top:8px;"><summary style="cursor:pointer;">All detected installed programs (' + allSoftware.length + ')</summary>'
            + '<div class="itprofAllSoftwareList" style="max-height:180px; overflow-y:auto; font-size:12px; margin-top:6px;">';
        {
            for (var asIdx = 0; asIdx < allSoftware.length; asIdx++) {
                var sw = allSoftware[asIdx];
                if (!sw || typeof sw !== 'object') continue;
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

        // Collection notes: which parts of the inventory are missing or incomplete, and why. Printed with the form.
        var notesHtml = '';
        if (problems.length || warnings.length) {
            notesHtml = '<div class="itprofNotes" style="' + sectionStyle + ' border-color:#c77700;"><div style="' + titleStyle + '">Collection notes</div>'
                + '<div style="font-size:12px;">Some parts of this inventory could not be collected in full. A blank or "Not collected" value means unknown, not absent.</div><ul style="margin:4px 0 0 18px; padding:0; font-size:12px;">';
            for (var pn = 0; pn < problems.length; pn++) notesHtml += '<li><b>' + esc(SECTION_LABELS[problems[pn]]) + '</b>: ' + esc(STATE_TEXT[scanState[problems[pn]]]) + '</li>';
            for (var wn = 0; wn < warnings.length; wn++) notesHtml += '<li style="opacity:0.8;">' + esc(warnings[wn]) + '</li>';
            notesHtml += '</ul></div>';
        }
        // Per-section collection time on the endpoint: for finding out what makes a scan slow. Not printed.
        var timingHtml = '';
        if (d.scanTimings && typeof d.scanTimings === 'object') {
            var timingParts = [];
            for (var tk in SECTION_LABELS) {
                if (Object.prototype.hasOwnProperty.call(SECTION_LABELS, tk) && typeof d.scanTimings[tk] === 'number') timingParts.push(esc(SECTION_LABELS[tk]) + ': ' + (Math.round(d.scanTimings[tk] / 100) / 10) + ' s');
            }
            if (timingParts.length) timingHtml = '<details class="itprofTimings" style="margin-top:6px; font-size:12px; opacity:0.75;"><summary style="cursor:pointer;">Scan timing' + (secs ? (' (' + secs + ' s on the device)') : '') + '</summary><div>' + timingParts.join('<br>') + '</div></details>';
        }
        var swGapNote = (scanState.software === 'failed' || scanState.software === 'timeout' || !checklistFromScan)
            ? '<div style="font-size:12px; color:#c77700; margin-bottom:4px;">The installed-software list could not be collected, so nothing here is confirmed. Unticked does not mean not installed; tick the programs that are installed.</div>' : '';

        var summaryHtml = notesHtml
            + '<div style="' + sectionStyle + '"><div style="' + titleStyle + '">Computer Hardware Information</div>' + hwTableHtml + '</div>'
            + '<div style="' + sectionStyle + '">' + editableTitle('System Information', 'sys') + '<div data-body="sys"></div></div>'
            + '<div style="' + sectionStyle + '">' + editableTitle('Software Applications Installed', 'sw') + swGapNote + '<div data-body="sw"></div>' + allSoftwareHtml + '</div>'
            + '<div style="' + sectionStyle + '"><div style="' + titleStyle + '">Sign-off</div>' + signoffHtml + '</div>'
            + timingHtml
            + '<div style="margin-top:6px; opacity:0.6; font-size:12px; text-align:right;"><i>Scanned at: ' + esc(d.collectedAt) + '</i></div>';

        if (summaryEl) summaryEl.innerHTML = summaryHtml;

        // The data and the edits live on the tab's root element, which is kept across MeshCentral's tab-bar rebuilds.
        if (rootEl) {
            rootEl._itp = { d: d, sys: sysModel, sw: swModel, editing: { sys: false, sw: false }, baseId: (typeof msg.baseId === 'string' ? msg.baseId : null) };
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

        // A profile opened from the database: put its saved edits, record details and sign-offs back on the form.
        if (msg.form != null && typeof msg.form === 'object') ph.applyForm(rootEl, msg.form);
        if (msg.saved != null && typeof msg.saved === 'object' && statusEl) {
            statusEl.style.color = '';
            statusEl.textContent = 'Saved profile from ' + new Date(msg.saved.at).toLocaleString() + ' by ' + String(msg.saved.by || '?') + (msg.saved.kind === 'form' ? ' (with its edits).' : ' (scan only).') + ' Scan Device to collect fresh data.';
        }

        ph.syncDb();                                                   // Save can be pressed now that there is a result
        // Clicks and keys inside the result are handled by page-level listeners (onResultClick / onResultKey), not by handlers
        // attached to these elements: another plugin registering its tab makes MeshCentral rebuild this page's HTML.
        ph.reattach();
        if (ph.forCurrentNode(msg)) ph.fitResults();
    };


    // The element that holds the result can be replaced by a copy that has lost its handlers and models: MeshCentral's
    // registerPluginTab rebuilds the HTML of every tab page (innerHTML +=) whenever another plugin registers a tab after this one.
    // bindRoot gives such a copy its device id and model back (the model is kept per device); reattach puts the kept page back.
    obj.bindRoot = function (root) {
        var ph = pluginHandler.itprofile;
        if (!root) return;
        var id = root._nodeid || (root.getAttribute ? root.getAttribute('data-nodeid') : null) || ((typeof currentNode !== 'undefined' && currentNode != null) ? currentNode._id : null);
        if (id == null) return;
        root._nodeid = id;
        if (!root._itp && ph._profiles && ph._profiles[id]) root._itp = ph._profiles[id];
    };

    obj.reattach = function () {
        try {
            var ph = pluginHandler.itprofile;
            if (typeof currentNode === 'undefined' || currentNode == null || !ph._roots) return;
            var kept = ph._roots[currentNode._id], page = document.getElementById('pluginItProfile'), live = document.getElementById('itprofRoot');
            if (!kept || !page || live === kept) return;
            page.innerHTML = '';
            page.appendChild(kept);
            ph.applyPermissions(); ph.fitResults();
            var sm = kept.querySelector('#itprofSummary');
            if (sm && kept._scroll) sm.scrollTop = kept._scroll;
        } catch (e) { }
    };

    obj.onResultClick = function (event) {
        var target = event ? (event.target || event.srcElement) : null;
        if (!target || !target.closest || !target.closest('#itprofSummary')) return;
        var ph2 = pluginHandler.itprofile;

        // edit / save / cancel buttons in the section headers
        var editBtn = target.closest('button[data-act]');
        if (editBtn) {
            if (event.preventDefault) event.preventDefault();
            var holder = document.getElementById('itprofRoot');
            ph2.bindRoot(holder);
            var why = function (text) { var st = document.getElementById('itprofStatus'); if (st) { st.style.color = '#d9534f'; st.textContent = text; setTimeout(function () { if (st.textContent === text) { st.style.color = ''; st.textContent = ''; } }, 8000); } };
            if (!ph2.elCan('deviceTab') || !ph2.elCan('runScan')) { why('Editing is not available: the server has not confirmed your permission for this device yet. Wait a few seconds and try again.'); return; }
            if (!holder || !holder._itp) { why('Editing is not available: there is no scan result in this tab. Scan the device again.'); return; }
            var section = editBtn.getAttribute('data-sec'), act = editBtn.getAttribute('data-act');
            if (section !== 'sys' && section !== 'sw') return;
            if (act === 'edit') { holder._itp.editing[section] = true; ph2.renderEditable(holder, section, true); }
            else if (act === 'save' || act === 'cancel') { ph2.commitEdit(holder, section, act === 'save'); }
            return;
        }

        // a hardware specification: click it to edit it in place
        var specCell = target.closest('.itprofEditableSpec');
        if (!specCell) return;

        var oldValue = '';                                   // the cell's own text, without a "(modified)" mark
        for (var node = specCell.firstChild; node; node = node.nextSibling) { if (node.nodeType === 3) oldValue += node.nodeValue; }
        var orig = specCell.getAttribute('data-orig');       // what the scan reported
        var editor = document.createElement(oldValue.length > 80 ? 'textarea' : 'input');
        editor.type = 'text';
        editor.value = oldValue;
        editor.style.width = '100%';
        editor.style.boxSizing = 'border-box';
        if (editor.tagName.toLowerCase() === 'textarea') {
            editor.rows = 3;
        }

        var saved = false;                                   // replacing the editor makes it lose focus, which must not save a second time
        function saveSpecification() {
            if (saved || !editor.parentNode) return;
            saved = true;
            var replacement = document.createElement('span');
            replacement.className = 'itprofEditableSpec';
            replacement.tabIndex = 0;
            if (orig !== null) replacement.setAttribute('data-orig', orig);
            replacement.style.display = 'block';
            replacement.style.minHeight = '16px';
            replacement.style.cursor = 'text';
            ph2.setSpecText(replacement, editor.value);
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

        specCell.parentNode.replaceChild(editor, specCell);
        editor.focus();
        if (editor.select) editor.select();
    };

    // Enter saves and Escape cancels while a section header's editor is open; Enter never breaks a storage serial in two
    obj.onResultKey = function (event) {
        var t = event ? event.target : null, ph2 = pluginHandler.itprofile;
        if (!t || !t.closest || !t.closest('#itprofSummary')) return;
        if (t.tagName === 'TEXTAREA' && t.getAttribute && t.getAttribute('data-nl') === '0' && event.key === 'Enter') { if (event.preventDefault) event.preventDefault(); return; }
        if (!(event.key === 'Enter' || event.key === 'Escape')) return;
        var body = t.closest('[data-body]');
        var holder = document.getElementById('itprofRoot');
        ph2.bindRoot(holder);
        if (!body || !holder || !holder._itp || t.tagName !== 'INPUT' || t.type === 'checkbox') return;
        var section = body.getAttribute('data-body');
        if (!holder._itp.editing[section] || !ph2.elCan('runScan')) return;
        if (event.preventDefault) event.preventDefault();
        ph2.commitEdit(holder, section, event.key === 'Enter');
    };

    // Writes the text of a hardware specification cell and, when it differs from what the scan reported, the "(modified)" mark.
    obj.setSpecText = function (cell, value) {
        var orig = cell.getAttribute('data-orig'), changed = (orig !== null && value !== orig);
        while (cell.firstChild) cell.removeChild(cell.firstChild);
        cell.appendChild(document.createTextNode(value));
        cell.title = changed ? ('Edited. Scanned value: ' + (orig || 'none')) : 'Click to edit';
        if (changed) {
            var mark = document.createElement('span');
            mark.className = 'itprofMod';
            mark.style.cssText = 'font-size:11px; color:#c77700; white-space:nowrap; margin-left:4px;';
            mark.appendChild(document.createTextNode('(modified)'));
            cell.appendChild(mark);
        }
    };

    // ---- the database: what is sent when a profile is saved, and how a saved one is put back ----
    // The form is everything a technician adds to or changes in the scan: record details, edited specifications, changed system values and
    // software ticks, property numbers, dates, costs and sign-offs. The scan result itself is never sent: the server keeps its own copy.
    obj.collectForm = function (root) {
        var ph = pluginHandler.itprofile;
        ph.bindRoot(root);
        var m = root ? root._itp : null;
        if (!m) return null;
        ['sys', 'sw'].forEach(function (sec) { if (m.editing && m.editing[sec]) ph.commitEdit(root, sec, true); });   // an open editor counts
        function val(id) { var el = root.querySelector('#' + id); return el ? String(el.value) : ''; }
        function own(cell) { var t = ''; for (var n = cell.firstChild; n; n = n.nextSibling) { if (n.nodeType === 3) t += n.nodeValue; } return t; }
        var rows = [], trs = root.querySelectorAll('#itprofSummary table tbody tr');
        for (var i = 0; i < trs.length; i++) {
            var td = trs[i].children, spec = td[1] ? td[1].querySelector('.itprofEditableSpec') : null, specIn = (td[1] && !spec) ? td[1].querySelector('input') : null;
            var f2 = td[2] ? td[2].querySelector('input, textarea') : null, f3 = td[3] ? td[3].querySelector('input') : null, f4 = td[4] ? td[4].querySelector('input') : null;
            var specNow = spec ? own(spec) : null, specOrig = spec ? spec.getAttribute('data-orig') : null;
            rows.push({ c: td[0] ? td[0].textContent : '', s: spec ? ((specOrig !== null && specNow !== specOrig) ? specNow : null) : (specIn ? String(specIn.value) : null), n: f2 ? String(f2.value) : '', d: f3 ? String(f3.value) : '', k: f4 ? String(f4.value) : '' });
        }
        return {
            rec: { date: val('itprofDate'), controlNo: val('itprofControlNo'), user: val('itprofUserName'), dept: val('itprofDept') },
            rows: rows,
            // only what was changed by hand: a value left as scanned is null, so scan data (the product key among it) is not copied into the form
            sys: m.sys.map(function (r) { return (r.v !== r.o) ? String(r.v == null ? '' : r.v) : null; }),
            sw: m.sw.map(function (r) { return (r.on !== r.oOn || (r.on && r.v !== r.oV)) ? { on: !!r.on, v: String(r.v == null ? '' : r.v) } : null; }),
            so: [val('itprofSignProfiled'), val('itprofSignAccepted'), val('itprofSignEvaluated')]
        };
    };

    obj.applyForm = function (root, form) {
        var ph = pluginHandler.itprofile;
        ph.bindRoot(root);
        if (!root || form == null || typeof form !== 'object') return;
        function put(id, v) { var el = root.querySelector('#' + id); if (el && typeof v === 'string') el.value = v; }
        var rc = form.rec || {};
        if (typeof rc.date === 'string' && (rc.date === '' || /^\d{4}-\d{2}-\d{2}$/.test(rc.date))) put('itprofDate', rc.date);
        put('itprofControlNo', rc.controlNo); put('itprofUserName', rc.user); put('itprofDept', rc.dept);
        var so = Array.isArray(form.so) ? form.so : [];
        put('itprofSignProfiled', so[0]); put('itprofSignAccepted', so[1]); put('itprofSignEvaluated', so[2]);
        var trs = root.querySelectorAll('#itprofSummary table tbody tr'), rows = Array.isArray(form.rows) ? form.rows : [];
        for (var i = 0; i < trs.length && i < rows.length; i++) {
            var r = rows[i], td = trs[i].children;
            if (r == null || typeof r !== 'object' || (typeof r.c === 'string' && td[0] && td[0].textContent !== r.c)) continue;       // not the same row: leave it
            var spec = td[1] ? td[1].querySelector('.itprofEditableSpec') : null, specIn = (td[1] && !spec) ? td[1].querySelector('input') : null;
            if (spec && typeof r.s === 'string') ph.setSpecText(spec, r.s); else if (specIn && typeof r.s === 'string') specIn.value = r.s;
            var f2 = td[2] ? td[2].querySelector('input, textarea') : null, f3 = td[3] ? td[3].querySelector('input') : null, f4 = td[4] ? td[4].querySelector('input') : null;
            if (f2 && typeof r.n === 'string') f2.value = r.n;
            if (f3 && typeof r.d === 'string' && (r.d === '' || /^\d{4}-\d{2}-\d{2}$/.test(r.d))) f3.value = r.d;
            if (f4 && typeof r.k === 'string') f4.value = r.k;
        }
        var m = root._itp;
        if (m) {
            if (Array.isArray(form.sys)) for (var a = 0; a < m.sys.length && a < form.sys.length; a++) { if (typeof form.sys[a] === 'string') m.sys[a].v = form.sys[a]; }
            if (Array.isArray(form.sw)) for (var b = 0; b < m.sw.length && b < form.sw.length; b++) { var w = form.sw[b]; if (w && typeof w === 'object') { m.sw[b].on = (w.on === true); m.sw[b].v = (typeof w.v === 'string') ? w.v : ''; } }
            ph.renderEditable(root, 'sys', false);
            ph.renderEditable(root, 'sw', false);
        }
        ph.fitResults();
    };

    obj.requestProfiles = function (auto) {                  // ask which profiles of this device are saved
        var ph = pluginHandler.itprofile;
        if (typeof currentNode === 'undefined' || currentNode == null) return;
        ph._store = ph._store || {};
        var st = ph._store[currentNode._id] = ph._store[currentNode._id] || { enabled: false, items: [] };
        var now = Date.now();
        if (st.asked && (now - st.asked) < 2000) return;
        st.asked = now;
        meshserver.send({ action: 'plugin', plugin: 'itprofile', pluginaction: 'listProfiles', nodeid: currentNode._id, auto: auto === true });
    };

    obj.onProfiles = function (server, msg) {
        var ph = pluginHandler.itprofile;
        if (msg == null || typeof msg.nodeid !== 'string') return;
        ph._store = ph._store || {};
        var st = ph._store[msg.nodeid] = ph._store[msg.nodeid] || { enabled: false, items: [] };
        st.enabled = (msg.enabled === true);
        if (msg.ok === true && Array.isArray(msg.items)) st.items = msg.items.slice(0, 60);
        var here = (typeof currentNode !== 'undefined' && currentNode != null && currentNode._id === msg.nodeid);
        var statusEl = document.getElementById('itprofStatus'), root = ph._roots ? ph._roots[msg.nodeid] : null;
        if (here && statusEl && typeof msg.message === 'string' && msg.message.length) {
            statusEl.style.color = (msg.ok === false) ? '#d9534f' : '';
            statusEl.textContent = msg.message;
        }
        if (msg.ok === true && typeof msg.savedId === 'string' && root && root._itp) root._itp.baseId = msg.savedId;      // later saves build on this one
        if (here) ph.applyPermissions();
        // First look at a device in this page: show its newest saved form (or scan) when nothing is on screen yet.
        if (here && msg.auto === true && msg.ok === true && st.items.length > 0 && !(root && root._itp) && ph.elCan('saveRecord')) {
            var pick = st.items[0];
            for (var i = 0; i < st.items.length; i++) { if (st.items[i].kind === 'form') { pick = st.items[i]; break; } }
            meshserver.send({ action: 'plugin', plugin: 'itprofile', pluginaction: 'loadProfile', nodeid: msg.nodeid, id: pick.id });
        }
    };

    obj.onToolbarClick = function (event) {
        var t = event ? (event.target || event.srcElement) : null;
        if (!t || !t.closest) return;
        var btn = t.closest('#itprofSaveBtn, #itprofDelBtn');
        if (!btn) return;
        var ph = pluginHandler.itprofile, holder = document.getElementById('itprofRoot'), st = document.getElementById('itprofStatus');
        var say = function (text, bad) { if (st) { st.style.color = bad ? '#d9534f' : ''; st.textContent = text; } };
        ph.bindRoot(holder);
        if (!ph.elCan('saveRecord') || typeof currentNode === 'undefined' || currentNode == null) { say('Saving is not available: the server has not confirmed your permission yet.', true); return; }
        var nodeid = currentNode._id;
        if (btn.id === 'itprofSaveBtn') {
            if (!holder || !holder._itp) { say('Nothing to save yet: scan the device first.', true); return; }
            var form = ph.collectForm(holder);
            if (form == null) { say('Nothing to save yet: scan the device first.', true); return; }
            btn.disabled = true;
            setTimeout(function () { try { pluginHandler.itprofile.applyPermissions(); } catch (e) { } }, 1500);
            say('Saving...');
            meshserver.send({ action: 'plugin', plugin: 'itprofile', pluginaction: 'saveProfile', nodeid: nodeid, baseId: holder._itp.baseId || null, form: form });
        } else {                                                              // delete needs a second click within 5 seconds
            if (btn.getAttribute('data-confirm') === '1') {
                btn.removeAttribute('data-confirm'); btn.textContent = 'Delete saved';
                say('Deleting...');
                meshserver.send({ action: 'plugin', plugin: 'itprofile', pluginaction: 'deleteProfiles', nodeid: nodeid });
            } else {
                btn.setAttribute('data-confirm', '1'); btn.textContent = 'Click again to delete';
                setTimeout(function () { var b = document.getElementById('itprofDelBtn'); if (b && b.getAttribute('data-confirm') === '1') { b.removeAttribute('data-confirm'); b.textContent = 'Delete saved'; } }, 5000);
            }
        }
    };

    obj.onSavedChange = function (event) {
        var sel = event ? (event.target || event.srcElement) : null;
        if (!sel || sel.id !== 'itprofSavedSel') return;
        var ph = pluginHandler.itprofile, id = sel.value;
        sel.selectedIndex = 0;
        if (!id || !ph.elCan('saveRecord') || typeof currentNode === 'undefined' || currentNode == null) return;
        var st = document.getElementById('itprofStatus');
        if (st) { st.style.color = ''; st.textContent = 'Opening the saved profile...'; }
        meshserver.send({ action: 'plugin', plugin: 'itprofile', pluginaction: 'loadProfile', nodeid: currentNode._id, id: id });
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
        if ((!m || !m.d) && ph._profiles && root._nodeid) m = ph._profiles[root._nodeid];
        if (m && m.d) {
            if (root._itp !== m) root._itp = m;
            ph.commitEdit(root, 'sys', true);
            ph.commitEdit(root, 'sw', true);
        }

        function val(id) {
            var el = root.querySelector ? root.querySelector('#' + id) : document.getElementById(id);
            return el ? esc(el.value) : '';
        }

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
            if (field.parentNode) field.parentNode.replaceChild(replacement, field);
        }

        var buttons = printedSummary.querySelectorAll('[data-btns], button');
        for (i = buttons.length - 1; i >= 0; i--) {
            if (buttons[i].parentNode) buttons[i].parentNode.removeChild(buttons[i]);
        }
        var timing = printedSummary.querySelectorAll('.itprofTimings');
        for (i = timing.length - 1; i >= 0; i--) {
            if (timing[i].parentNode) timing[i].parentNode.removeChild(timing[i]);
        }
        var details = printedSummary.querySelectorAll('details');
        for (i = 0; i < details.length; i++) details[i].open = true;

        var titleName = (m && m.d && m.d.computerName) ? m.d.computerName : 'Device';
        var printHtml = '<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><title>IT Inventory Profile - ' + esc(titleName) + '</title>'
            + '<style>@page{margin:12mm;}body{font-family:Arial,sans-serif;font-size:12px;margin:0;}table{width:100%;border-collapse:collapse;margin-bottom:16px;}'
            + 'td,th{border:1px solid #333;padding:4px 6px;text-align:left;vertical-align:top;}h1{font-size:18px;}h2{font-size:14px;margin-top:20px;}'
            + 'details>div{display:block !important;max-height:none !important;overflow:visible !important;}</style></head><body>'
            + '<h1>IT Inventory Profile (SIDC-SS-F-ICT-013)</h1>'
            + '<table><tr><td><b>Date of Profiling:</b> ' + val('itprofDate') + '</td><td><b>Control No.:</b> ' + val('itprofControlNo') + '</td></tr>'
            + '<tr><td><b>Name of User:</b> ' + val('itprofUserName') + '</td><td><b>Dept./Branch:</b> ' + val('itprofDept') + '</td></tr></table>'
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
        var t;
        try { t = String(s); } catch (e) { return ''; }
        return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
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

    // The database controls: shown with the permission and the server's answer that the database is on; Save also needs a result on screen.
    obj.syncDb = function () {
        var ph = pluginHandler.itprofile;
        var here = document.getElementById('itprofRoot');
        ph.bindRoot(here);
        var can = ph.elCan('deviceTab') && ph.elCan('runScan');
        var nid = (typeof currentNode !== 'undefined' && currentNode != null) ? currentNode._id : null;
        var store = (nid != null && ph._store) ? ph._store[nid] : null;
        var dbOn = !!(can && ph.elCan('saveRecord') && store && store.enabled === true);
        var sv = document.getElementById('itprofSaveBtn'), sel = document.getElementById('itprofSavedSel'), dl = document.getElementById('itprofDelBtn');
        var items = (dbOn && store.items) ? store.items : [];
        if (sv) { sv.style.display = dbOn ? '' : 'none'; sv.disabled = !dbOn || !here || !here._itp; }
        if (dl) dl.style.display = (dbOn && items.length) ? '' : 'none';
        if (sel) {
            sel.style.display = (dbOn && items.length) ? '' : 'none';
            var sig = items.map(function (i) { return i.id; }).join(',');
            if (sel.getAttribute('data-sig') !== sig) {                // rebuild the list only when it changed
                sel.setAttribute('data-sig', sig);
                var h = '<option value="">Saved profiles (' + items.length + ')...</option>';
                for (var q = 0; q < items.length; q++) {
                    var it = items[q], when = new Date(it.at);
                    h += '<option value="' + ph.esc(it.id) + '">' + ph.esc(when.toLocaleString() + ' - ' + (it.by || '?') + ' - ' + (it.kind === 'form' ? 'saved form' : 'scan only')) + '</option>';
                }
                sel.innerHTML = h;
            }
        }
    };

    obj.applyPermissions = function () {                      // hide what this user may not use (tab already built)
        var ph = pluginHandler.itprofile, can = ph.elCan('runScan');
        var b = document.getElementById('itprofRefreshBtn'), p = document.getElementById('itprofPrintBtn'), here = document.getElementById('itprofRoot');
        if (b) { b.disabled = !can || !!(here && here._scanning); b.style.display = can ? '' : 'none'; }   // off while a scan runs
        if (p) { p.disabled = !can || !here || !here._itp; p.style.display = can ? '' : 'none'; }
        ph.syncDb();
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
        // storage serial boxes grow to show everything they hold (they cannot be measured while the tab is hidden: then skip)
        var boxes = el.querySelectorAll('textarea[data-nl]');
        for (var b = 0; b < boxes.length; b++) {
            boxes[b].style.height = 'auto';
            if (boxes[b].scrollHeight > 0) boxes[b].style.height = (boxes[b].scrollHeight + (boxes[b].offsetHeight - boxes[b].clientHeight)) + 'px';
        }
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

        // Marks a value somebody changed by hand. It is real text, so it is also printed with the form.
        var MOD = ' <span class="itprofMod" style="font-size:11px; color:#c77700; white-space:nowrap;">(modified)</span>';
        var h, i, r;
        if (sec === 'sys') {
            h = '<div style="display:grid; grid-template-columns: 1fr 1fr; gap:4px 16px;">';
            for (i = 0; i < m.sys.length; i++) {
                r = m.sys[i];
                h += '<div><b>' + esc(r.k) + ':</b> ' + (editing
                    ? '<input type="text" data-i="' + i + '" value="' + esc(r.v) + '" style="width:58%; font-size:12px; padding:1px 4px; box-sizing:border-box;">'
                    : (r.v ? ('<span' + (r.v !== r.o ? (' title="' + (r.o ? ('Edited. Scanned value: ' + esc(r.o)) : 'Edited. No value was scanned.') + '" style="border-bottom:1px dotted;"') : '') + '>' + esc(r.v) + '</span>')
                           : '<i style="opacity:0.6;">Not available</i>') + (r.v !== r.o ? MOD : '')) + '</div>';
            }
        } else {
            h = '<div style="display:grid; grid-template-columns: 1fr 1fr; gap:2px 12px;">';
            for (i = 0; i < m.sw.length; i++) {
                r = m.sw[i];
                h += '<div><input type="checkbox" data-i="' + i + '" ' + (r.on ? 'checked ' : '') + (editing ? '' : 'disabled ') + '> ' + esc(r.name)
                    + (editing ? (' <input type="text" data-v="' + i + '" value="' + esc(r.v) + '" placeholder="version / note" style="width:42%; font-size:12px; padding:1px 4px; box-sizing:border-box;">')
                               : (((r.on && r.v) ? (' <span style="opacity:0.6;">(' + esc(r.v) + ')</span>') : '') + ((r.on !== r.oOn || (r.on && r.v !== r.oV)) ? MOD : ''))) + '</div>';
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
            if (ph._roots) delete ph._roots[nodeid];
            if (ph._profiles) delete ph._profiles[nodeid];
        }

        if (typeof currentNode == 'undefined' || currentNode == null || currentNode._id != nodeid) return;
        if (allowed.saveRecord === true) {                                  // the database: list the saved profiles of this device once
            ph._storeAsked = ph._storeAsked || {};
            if (!ph._storeAsked[nodeid]) { ph._storeAsked[nodeid] = true; ph.requestProfiles(true); }
        } else {
            if (ph._store) delete ph._store[nodeid];
            if (ph._storeAsked) delete ph._storeAsked[nodeid];
        }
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
        saveRecord: { title: 'IT Profile: Save, open and delete saved profiles', desc: 'Lets the user save the IT profile of a device (scan result, edits and record details) to the plugin database, open saved profiles and delete them. Also needs the tab and scan permissions.', default: 'denied' },
        deviceTab: { title: 'IT Profile: View the IT Profile tab on a device', desc: 'Lets the user open the IT Profile tab for devices they can access.', default: 'denied' },
        runScan:   { title: 'IT Profile: Run an inventory scan', desc: 'Lets the user start a hardware/software inventory scan on the device and view or print the result. Also needs the tab permission.', default: 'denied' }
    };
    obj.REQUEST_TTL = 3 * 60 * 1000;               // a scan must answer within 3 minutes
    obj.MAX_RESULT_CHARS = 2 * 1024 * 1024;        // an agent result larger than this is discarded
    obj.MAX_ACTIVE_PER_USER = 10;                  // scans in flight at once for one user (across all devices)
    obj.MAX_FORM_CHARS = 200000;                   // a saved form larger than this is refused
    obj.MAX_WRITES_PER_HOUR = 120;                 // saves and deletions per user and hour
    obj._writes = Object.create(null);
    obj.MIN_SCAN_GAP = 2000;                       // ms between scan requests from one session for one device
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
        var none = { deviceTab: false, runScan: false, saveRecord: false };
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
                            allowed.saveRecord = (allowed.saveRecord && allowed.runScan);        // the database holds scan results: it needs the scan permission too
                            resolve({ allowed: allowed });
                        }, function () { resolve({ allowed: none }); });
                    } catch (e) { resolve({ allowed: none }); }
                });
            } catch (e) { resolve({ allowed: none }); }
        });
    };

    // ==========================================
    // Part 4: Database. A NeDB file that only this plugin uses, encrypted at rest.
    //  - every line of the file (documents, indexes, deletions) is encrypted and authenticated with AES-256-GCM, so the file
    //    reveals nothing without the key and a changed line is detected, not silently accepted
    //  - the key comes from the ITPROFILE_DB_KEY environment variable (64 hex characters) or from plugin-itprofile.key, a file
    //    created on first start that only its owner can read; losing the key means losing the data
    //  - a file that cannot be opened (wrong key, changed line) is left untouched and storage stays off
    //  - nothing is read or written for a browser without the saveRecord permission on that device (checked on every request)
    //  - the browser never supplies scan data: a saved form is stored with the scan result the server itself delivered
    // ==========================================
    obj.STORE_DEFAULTS = { database: true, autoSaveScans: true, keepScans: 3, keepForms: 10, storeProductKey: true };
    obj.store = { on: false, db: null, why: 'not started', opts: null, ready: Promise.resolve(false) };
    obj._recent = Object.create(null);              // last scan delivered per device (memory only), the base of a form saved without a stored scan

    obj.readStoreOptions = function () {            // plugin-itprofile.json next to the database; every value is optional
        var o = {}, d = obj.STORE_DEFAULTS;
        Object.keys(d).forEach(function (k) { o[k] = d[k]; });
        try {
            var fs = require('fs'), file = obj.meshServer.getConfigFilePath('plugin-itprofile.json');
            if (fs.existsSync(file)) {
                var c = JSON.parse(fs.readFileSync(file, 'utf8'));
                if (c != null && typeof c == 'object') {
                    ['database', 'autoSaveScans', 'storeProductKey'].forEach(function (k) { if (typeof c[k] == 'boolean') o[k] = c[k]; });
                    if (Number.isInteger(c.keepScans) && c.keepScans >= 0 && c.keepScans <= 20) o.keepScans = c.keepScans;
                    if (Number.isInteger(c.keepForms) && c.keepForms >= 1 && c.keepForms <= 100) o.keepForms = c.keepForms;
                }
            }
        } catch (e) { console.log('IT Profile: plugin-itprofile.json could not be read, using the defaults (' + ((e && e.message) || e) + ')'); }
        if (String(process.env.ITPROFILE_DB || '').toLowerCase() === 'off') o.database = false;
        return o;
    };

    obj.loadStoreKey = function (dbFile) {         // returns a 32-byte Buffer, or throws with the reason
        var fs = require('fs'), env = process.env.ITPROFILE_DB_KEY;
        if (typeof env == 'string' && env.length > 0) {
            if (!/^[0-9a-fA-F]{64}$/.test(env)) throw new Error('ITPROFILE_DB_KEY must be 64 hexadecimal characters (32 bytes)');
            return Buffer.from(env, 'hex');
        }
        var keyFile = obj.meshServer.getConfigFilePath('plugin-itprofile.key');
        if (fs.existsSync(keyFile)) {
            var text = fs.readFileSync(keyFile, 'utf8').trim();
            if (!/^[0-9a-fA-F]{64}$/.test(text)) throw new Error('plugin-itprofile.key does not hold 64 hexadecimal characters');
            return Buffer.from(text, 'hex');
        }
        if (fs.existsSync(dbFile) && fs.statSync(dbFile).size > 0) throw new Error('the database file exists but its key file plugin-itprofile.key is missing (a new key could not open it)');
        var key = crypto.randomBytes(32);
        fs.writeFileSync(keyFile, key.toString('hex') + '\n', { flag: 'wx', mode: 0o600 });       // never overwrites; readable by its owner only
        return key;
    };

    obj.initStore = function () {
        obj.store = { on: false, db: null, why: 'off', opts: null, ready: Promise.resolve(false) };
        try {
            var opts = obj.readStoreOptions();
            obj.store.opts = opts;
            if (!opts.database) { obj.store.why = 'switched off by configuration'; obj.store.pub = 'switched off by configuration'; obj.logStore(); return; }
            var dbFile = obj.meshServer.getConfigFilePath('plugin-itprofile.db');
            var key = obj.loadStoreKey(dbFile), AAD = Buffer.from('itprofile-db-v1');
            var Datastore = null;
            ['@seald-io/nedb', 'nedb'].forEach(function (name) {
                if (Datastore != null) return;
                try { Datastore = require(name); } catch (e) {          // not beside the plugin: look where MeshCentral itself runs from
                    var where = [process.cwd(), obj.meshServer.datapath, (require.main && require.main.filename) ? require('path').dirname(require.main.filename) : null].filter(function (x) { return typeof x == 'string'; });
                    try { Datastore = require(require.resolve(name, { paths: where })); } catch (e2) { }
                }
            });
            if (Datastore == null) throw new Error('the NeDB package (@seald-io/nedb) was not found');
            var db = new Datastore({
                filename: dbFile, autoload: false, corruptAlertThreshold: 0,       // one unreadable line makes the file refuse to open: nothing is ever silently dropped
                afterSerialization: function (plain) {
                    var iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
                    c.setAAD(AAD);
                    var ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
                    return Buffer.concat([Buffer.from([1]), iv, c.getAuthTag(), ct]).toString('base64');       // format 1 | iv | tag | ciphertext
                },
                beforeDeserialization: function (line) {
                    var b = Buffer.from(line, 'base64');
                    if (b.length < 29 || b[0] !== 1) throw new Error('not an IT Profile record');
                    var d = crypto.createDecipheriv('aes-256-gcm', key, b.slice(1, 13));
                    d.setAAD(AAD); d.setAuthTag(b.slice(13, 29));
                    return Buffer.concat([d.update(b.slice(29)), d.final()]).toString('utf8');
                }
            });
            if (typeof db.insertAsync != 'function' || typeof db.loadDatabaseAsync != 'function') throw new Error('this NeDB version is too old (it has no promise API)');
            obj.store.db = db;
            obj.store.ready = db.loadDatabaseAsync().then(function () {
                try { require('fs').chmodSync(dbFile, 0o600); } catch (e) { }
                db.ensureIndexAsync({ fieldName: 'nodeid' }).catch(function () { });
                try { db.setAutocompactionInterval(3600000); var timer = db._autocompactionIntervalId; if (timer && timer.unref) timer.unref(); } catch (e) { }   // the timer must not keep MeshCentral from stopping
                obj.store.on = true; obj.store.why = 'on';
                obj.logStore(); return true;
            }, function (err) {
                obj.store.on = false; obj.store.why = 'the database file could not be opened (wrong key, or a changed or damaged line); the file was not modified';
                console.log('IT Profile database: ' + obj.store.why + ' [' + String((err && err.message) || err).substring(0, 160) + ']'); return false;
            });
        } catch (e) {
            obj.store.on = false; obj.store.why = String((e && e.message) || e).substring(0, 200);
            obj.store.ready = Promise.resolve(false); obj.logStore();
        }
    };

    obj.logStore = function () { console.log('IT Profile database: ' + (obj.store.on ? 'on, encrypted (AES-256-GCM)' : ('OFF - ' + obj.store.why))); };
    obj.closeStore = function () { try { if (obj.store.db) obj.store.db.stopAutocompaction(); } catch (e) { } };

    obj.remember = function (nodeid, scan) {
        obj._recent[nodeid] = scan;
        var ids = Object.keys(obj._recent);
        if (ids.length > 40) delete obj._recent[ids[0]];
    };

    // Everything below resolves to null/false on failure and never rejects: a database problem must not break scanning.
    // NeDB keeps every document in memory. A scan is about 8 times smaller compressed, which is the difference between
    // about 3.5 GB and about 200 MB for 5000 devices. Documents written by 1.4.0 before this (plain "scan") are still read.
    obj.packScan = function (scan) { return zlib.gzipSync(Buffer.from(JSON.stringify(scan), 'utf8'), { level: 6 }).toString('base64'); };
    obj.docScan = function (doc) {
        try {
            if (doc == null) return null;
            if (typeof doc.scanZ == 'string') return JSON.parse(zlib.gunzipSync(Buffer.from(doc.scanZ, 'base64'), { maxOutputLength: 8 * 1024 * 1024 }).toString('utf8'));
            return (doc.scan != null && typeof doc.scan == 'object') ? doc.scan : null;
        } catch (e) { return null; }
    };
    obj.scrub = function (scan) {
        if (obj.store.opts && obj.store.opts.storeProductKey === false && scan != null) { var c = JSON.parse(JSON.stringify(scan)); c.productKey = null; return c; }
        return scan;
    };
    obj.pruneProfiles = function (db, nodeid, kind, keep) {
        return db.findAsync({ type: 'profile', nodeid: nodeid, kind: kind }).sort({ at: -1 }).skip(keep).then(function (old) {
            return Promise.all(old.map(function (d) { return db.removeAsync({ _id: d._id }, {}); }));
        });
    };
    obj.storeScan = function (nodeid, uid, scan) {
        return obj.store.ready.then(function (ok) {
            if (!ok || !obj.store.opts.autoSaveScans || obj.store.opts.keepScans < 1) return null;
            return obj.store.db.insertAsync({ type: 'profile', kind: 'scan', nodeid: nodeid, at: Date.now(), by: uid, scanZ: obj.packScan(obj.scrub(scan)) }).then(function (doc) {
                return obj.pruneProfiles(obj.store.db, nodeid, 'scan', obj.store.opts.keepScans).then(function () { return doc._id; });
            });
        }).catch(function (e) { obj.log('dbwrite|' + nodeid, 'could not store a scan result: ' + ((e && e.message) || e)); return null; });
    };

    // A saved form is the technician's edits and manual fields. Each value is a bounded string; positions are kept, because
    // they refer to the rows and fields of the scan the form belongs to.
    obj.cleanForm = function (f) {
        function isObj(v) { return v != null && typeof v == 'object' && !Array.isArray(v); }
        function str(v, max) {
            if (typeof v == 'number' && isFinite(v)) v = String(v);
            if (typeof v != 'string') return null;
            return v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u2028\u2029]/g, '').substring(0, max);
        }
        if (!isObj(f)) return null;
        var rc = isObj(f.rec) ? f.rec : {};
        var o = { rec: { date: str(rc.date, 32), controlNo: str(rc.controlNo, 64), user: str(rc.user, 128), dept: str(rc.dept, 128) }, rows: [], sys: [], sw: [], so: [] };
        (Array.isArray(f.rows) ? f.rows.slice(0, 300) : []).forEach(function (r) {
            r = isObj(r) ? r : {};
            o.rows.push({ c: str(r.c, 128), s: str(r.s, 512), n: str(r.n, 512), d: str(r.d, 32), k: str(r.k, 64) });
        });
        (Array.isArray(f.sys) ? f.sys.slice(0, 40) : []).forEach(function (v) { o.sys.push(str(v, 512)); });
        (Array.isArray(f.sw) ? f.sw.slice(0, 100) : []).forEach(function (r) { o.sw.push(isObj(r) ? { on: r.on === true, v: str(r.v, 128) } : null); });      // null = left as scanned
        (Array.isArray(f.so) ? f.so.slice(0, 3) : []).forEach(function (v) { o.so.push(str(v, 128)); });
        return o;
    };

    // A rejected promise that nobody handles can stop the whole MeshCentral process, and this plugin runs inside it.
    // Every top-level chain of this plugin ends here: the failure is logged once a minute and the request is dropped.
    obj.guard = function (promise, what) {
        return Promise.resolve(promise).catch(function (e) { try { obj.log('err|' + what, what + ' failed: ' + String((e && e.message) || e).substring(0, 200)); } catch (x) { } });
    };

    obj.shortName = function (uid) { return String(uid || '').split('/').pop().replace(/[\u0000-\u001f\u007f]/g, '').substring(0, 64); };
    obj.validDocId = function (id) { return typeof id == 'string' && /^[A-Za-z0-9]{1,40}$/.test(id); };

    obj.sendProfiles = function (ws, nodeid, extra) {
        var m = { action: 'plugin', plugin: 'itprofile', method: 'onProfiles', nodeid: nodeid, enabled: obj.store.on === true, items: [] };
        Object.keys(extra || {}).forEach(function (k) { m[k] = extra[k]; });
        try { ws.send(JSON.stringify(m)); } catch (e) { }
    };
    obj.listItems = function (nodeid) {
        return obj.store.db.findAsync({ type: 'profile', nodeid: nodeid }).sort({ at: -1 }).limit(60).then(function (docs) {
            return docs.map(function (d) { return { id: d._id, at: d.at, by: obj.shortName(d.by), kind: (d.kind === 'form' ? 'form' : 'scan') }; });
        });
    };

    // listProfiles / loadProfile / saveProfile / deleteProfiles: one decision point, then one database operation.
    obj.profileAction = function (user, ws, nodeid, command) {
        var act = command.pluginaction;
        obj.guard(obj.authorize(user, nodeid).then(function (r) {
            if (r.allowed.saveRecord !== true) { obj.log('prof|' + user._id + '|' + nodeid, 'refused ' + user._id + ' ' + act + ' on ' + nodeid + ': no saveRecord permission'); obj.sendAccess(ws, nodeid, r.allowed); return null; }
            return obj.store.ready.then(function (ok) {
                var fail = function (text) { obj.sendProfiles(ws, nodeid, { ok: false, message: text, items: [] }); };
                if (!ok) { fail('The database is not available: ' + (obj.store.pub || 'it could not be started; see the MeshCentral server console') + '.'); return; }
                var db = obj.store.db, when = Date.now();
                if (act === 'listProfiles') {
                    return obj.listItems(nodeid).then(function (items) { obj.sendProfiles(ws, nodeid, { ok: true, items: items, auto: command.auto === true }); });
                }
                if (act === 'loadProfile') {
                    if (!obj.validDocId(command.id)) { fail('That saved profile is not valid.'); return; }
                    return db.findOneAsync({ _id: command.id, type: 'profile', nodeid: nodeid }).then(function (doc) {          // bound to this device: an id from another device finds nothing
                        var scan = doc ? obj.cleanInventory(obj.docScan(doc)) : null;
                        if (doc == null || scan == null || scan.error != null) { fail('That saved profile was not found.'); return; }
                        var msg = { action: 'plugin', plugin: 'itprofile', method: 'loadInventoryData', nodeid: nodeid, data: scan, baseId: doc._id, saved: { id: doc._id, at: doc.at, by: obj.shortName(doc.by), kind: (doc.kind === 'form' ? 'form' : 'scan') }, form: (doc.kind === 'form' ? obj.cleanForm(doc.form) : null) };
                        var text = JSON.stringify(msg);
                        if (text.length > obj.MAX_RESULT_CHARS) { fail('That saved profile is too large to open.'); return; }
                        try { ws.send(text); } catch (e) { }
                    });
                }
                if (act === 'saveProfile' || act === 'deleteProfiles') {                   // writes per user and hour, whatever the number of sessions
                    var hour = obj._writes[user._id] = (obj._writes[user._id] || []).filter(function (t) { return (when - t) < 3600000; });
                    if (hour.length >= obj.MAX_WRITES_PER_HOUR) { fail('Too many saves in the last hour. Try again later.'); return; }
                    hour.push(when);
                    if (Object.keys(obj._writes).length > 500) { Object.keys(obj._writes).forEach(function (k) { if (obj._writes[k].length === 0) delete obj._writes[k]; }); }
                }
                if (act === 'deleteProfiles') {
                    var g = ws._itprofileDb; if (g != null && (when - g) < 1000) { fail('Wait a moment and try again.'); return; }
                    ws._itprofileDb = when;
                    return db.removeAsync({ type: 'profile', nodeid: nodeid }, { multi: true }).then(function (n) {
                        obj.log('del|' + user._id + '|' + nodeid, user._id + ' deleted the saved profiles of ' + nodeid + ' (' + n + ')');
                        obj.sendProfiles(ws, nodeid, { ok: true, items: [], message: 'Saved profiles deleted.' });
                    });
                }
                if (act === 'saveProfile') {
                    var g2 = ws._itprofileDb; if (g2 != null && (when - g2) < 1000) { fail('Wait a moment and try again.'); return; }
                    ws._itprofileDb = when;
                    var form = obj.cleanForm(command.form);
                    if (form == null || JSON.stringify(form).length > obj.MAX_FORM_CHARS) { fail('The form could not be saved: it is not valid or too large.'); return; }
                    var base = obj.validDocId(command.baseId) ? db.findOneAsync({ _id: command.baseId, type: 'profile', nodeid: nodeid }) : Promise.resolve(null);
                    return base.then(function (b) {
                        var scan = (b != null) ? obj.docScan(b) : null; if (scan == null) scan = obj._recent[nodeid] || null;
                        if (scan == null) { fail('The scan this form belongs to is no longer available. Scan the device again, then save.'); return; }
                        return db.insertAsync({ type: 'profile', kind: 'form', nodeid: nodeid, at: when, by: user._id, scanZ: obj.packScan(obj.scrub(scan)), form: form }).then(function (doc) {
                            return obj.pruneProfiles(db, nodeid, 'form', obj.store.opts.keepForms).then(function () { return obj.listItems(nodeid); }).then(function (items) {
                                obj.log('save|' + user._id + '|' + nodeid, user._id + ' saved a profile of ' + nodeid);
                                obj.sendProfiles(ws, nodeid, { ok: true, items: items, savedId: doc._id, savedAt: when, message: 'Saved to the database.' });
                            });
                        });
                    });
                }
            });
        }).catch(function (e) { obj.log('dberr|' + nodeid, act + ' failed: ' + ((e && e.message) || e)); obj.sendProfiles(ws, nodeid, { ok: false, message: 'The database request failed.', items: [] }); }), 'profile request');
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
        return obj.guard(obj.authorize(user, nodeid).then(function (r) {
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
            var mine = 0;
            Object.keys(obj._pending).forEach(function (k) { if (obj._pending[k].uid === user._id) mine++; });
            if (mine >= obj.MAX_ACTIVE_PER_USER) { obj.sendError(ws, nodeid, 'Too many scans are running for your account (' + obj.MAX_ACTIVE_PER_USER + '). Wait for one to finish.'); return; }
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
        }), 'scan start');
    };

    // Everything an agent sends is untrusted: a compromised endpoint can send anything. The browser only ever receives
    // the copy rebuilt here: known fields only, fixed types, bounded sizes, control characters removed. Unknown fields,
    // wrong types and oversized lists are dropped, so the tab never meets a value it did not expect.
    obj.cleanInventory = function (raw) {
        var SECTIONS = ['system', 'memory', 'storage', 'devices', 'printers', 'monitors', 'peripherals', 'network', 'accounts', 'software', 'restore', 'productKey'];
        var STATES = ['ok', 'partial', 'failed', 'timeout'];
        function isObj(v) { return v != null && typeof v == 'object' && !Array.isArray(v); }
        function str(v, max) {
            if (typeof v == 'number' && isFinite(v)) v = String(v);
            if (typeof v != 'string') return null;
            return v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u2028\u2029]/g, '').substring(0, max || 256);
        }
        function num(v) { return (typeof v == 'number' && isFinite(v)) ? v : null; }
        function s(max) { return function (v) { return str(v, max); }; }
        function arr(v, max, f) {
            if (v == null) return [];
            var a = Array.isArray(v) ? v : [v], out = [];
            for (var i = 0; i < a.length && out.length < max; i++) { var x = f(a[i]); if (x != null) out.push(x); }
            return out;
        }
        function rec(spec, required) {                        // an empty record (nothing usable in it) is not a record: drop it
            return function (v) {
                if (!isObj(v)) return null;
                var o = {}, any = false;
                Object.keys(spec).forEach(function (k) { o[k] = spec[k](v[k]); if (o[k] != null) any = true; });
                if (required) return (o[required] == null) ? null : o;     // software and accounts need a name to be worth listing
                return any ? o : null;                                      // a disk with no model but a serial is kept
            };
        }
        if (!isObj(raw)) return null;
        if (typeof raw.error == 'string') return { error: str(raw.error, 500) };
        var o = {
            builtType: str(raw.builtType, 64), manufacturer: str(raw.manufacturer, 128), model: str(raw.model, 128),
            serialNumber: str(raw.serialNumber, 128), biosVersion: str(raw.biosVersion, 128),
            motherboard: rec({ manufacturer: s(128), product: s(128), serialNumber: s(128) })(raw.motherboard),
            cpu: rec({ name: s(256), manufacturer: s(128), cores: num, logicalProcessors: num })(raw.cpu),
            memoryTotalGB: num(raw.memoryTotalGB),
            memoryModules: arr(raw.memoryModules, 64, rec({ capacityGB: num, speedMHz: num, manufacturer: s(128), partNumber: s(128), serialNumber: s(128), bankLabel: s(128), deviceLocator: s(128), tag: s(128), formFactor: s(16) })),
            storage: arr(raw.storage, 64, rec({ model: s(256), sizeGB: num, serialNumber: s(128), adapterSerialNumber: s(128), mediaType: s(64), busType: s(64), healthStatus: s(64) })),
            video: arr(raw.video, 16, rec({ name: s(256), vramGB: num })),
            optical: arr(raw.optical, 16, s(256)),
            keyboard: str(raw.keyboard, 512), pointingDevice: str(raw.pointingDevice, 512),
            monitors: arr(raw.monitors, 32, rec({ manufacturer: s(64), model: s(128), serialNumber: s(128) })),
            printers: arr(raw.printers, 100, s(256)),
            externalDrives: arr(raw.externalDrives, 64, rec({ model: s(256), sizeGB: num, serialNumber: s(128), adapterSerialNumber: s(128) })),
            webcam: arr(raw.webcam, 16, s(256)), audioDevices: arr(raw.audioDevices, 32, s(256)),
            builtCategory: str(raw.builtCategory, 32), processorType: str(raw.processorType, 32), operatingSystem: str(raw.operatingSystem, 256),
            osVersion: str(raw.osVersion, 64), productKey: str(raw.productKey, 128), systemType: str(raw.systemType, 64),
            ipv4Address: str(raw.ipv4Address, 64), subnetMask: str(raw.subnetMask, 64), defaultGateway: str(raw.defaultGateway, 64), preferredDNS: str(raw.preferredDNS, 256),
            connectionType: str(raw.connectionType, 64), computerName: str(raw.computerName, 128), loginName: str(raw.loginName, 256),
            localUsers: arr(raw.localUsers, 200, rec({ name: s(128), isAdmin: function (v) { return v === true; } }, 'name')),
            usbStorage: str(raw.usbStorage, 32), windowsImageDate: str(raw.windowsImageDate, 64), restorePointDate: str(raw.restorePointDate, 64),
            installedSoftwareChecklist: {},
            installedSoftwareAll: arr(raw.installedSoftwareAll, 3000, rec({ name: s(256), version: s(128) }, 'name')),
            collectedAt: str(raw.collectedAt, 64),
            scanStatus: {}, scanTimings: {}, scanDurationMs: num(raw.scanDurationMs),
            scanWarnings: arr(raw.scanWarnings, 50, s(300))
        };
        // The checklist keeps three states apart: not installed (null), installed without a version ("") and installed with one.
        if (isObj(raw.installedSoftwareChecklist)) {
            Object.keys(raw.installedSoftwareChecklist).slice(0, 100).forEach(function (k) {
                var name = str(k, 128);                                                  // sanitize first: removing control characters can create a forbidden name
                if (name == null || name === '__proto__' || name === 'constructor' || name === 'prototype' || k === '__proto__') return;
                var v = raw.installedSoftwareChecklist[k];
                o.installedSoftwareChecklist[name] = (v === null || v === undefined) ? null : str(v, 128);
            });
        }
        if (isObj(raw.scanStatus)) SECTIONS.forEach(function (k) { if (STATES.indexOf(raw.scanStatus[k]) >= 0) o.scanStatus[k] = raw.scanStatus[k]; });
        if (isObj(raw.scanTimings)) SECTIONS.forEach(function (k) { var t = num(raw.scanTimings[k]); if (t != null) o.scanTimings[k] = t; });
        if (Array.isArray(raw.installedSoftwareAll) && raw.installedSoftwareAll.length > 3000) o.scanWarnings.push('software: the list was cut to the first 3000 entries');
        return o;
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
        var clean = null;
        if (kind === 'inventoryData' && command.success === true && command.data != null && typeof command.data == 'object') clean = obj.cleanInventory(command.data);
        if (clean != null && clean.error == null) {
            response.method = 'loadInventoryData'; response.data = clean;
        } else {
            response.method = 'loadInventoryError';
            var said = (clean != null) ? clean.error : command.message;
            response.message = (typeof said == 'string' && said.length > 0) ? said.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').substring(0, 2000) : 'The agent did not return inventory data.';
        }
        if (JSON.stringify(response).length > obj.MAX_RESULT_CHARS) {
            response = { action: 'plugin', plugin: 'itprofile', method: 'loadInventoryError', nodeid: e.nodeid, message: 'The agent result was too large and was discarded.' };
        }

        var web = obj.meshServer.webserver;
        obj.guard(obj.authorize(web.users ? web.users[e.uid] : null, e.nodeid).then(function (r) {
            var ws = web.wssessions2 ? web.wssessions2[e.sid] : null;
            if (r.allowed.runScan !== true) {                                      // permission was revoked while the scan ran
                if (ws != null && (ws.userid == null || ws.userid === e.uid)) obj.sendAccess(ws, e.nodeid, r.allowed);
                return;
            }
            var deliver = function () {
                if (ws == null || (ws.userid != null && ws.userid !== e.uid)) return;
                var text = JSON.stringify(response);
                if (text.length > obj.MAX_RESULT_CHARS) text = JSON.stringify({ action: 'plugin', plugin: 'itprofile', method: 'loadInventoryError', nodeid: e.nodeid, message: 'The agent result was too large and was discarded.' });
                try { ws.send(text); } catch (x) { }
            };
            if (response.method === 'loadInventoryData') {
                obj.remember(e.nodeid, response.data);
                obj.guard(obj.storeScan(e.nodeid, e.uid, response.data).then(function (id) { if (id) response.baseId = id; deliver(); }), 'result delivery');
            } else deliver();
        }), 'result delivery');
    };

    obj.fromBrowser = function (command, session) {
        var nodeid = command.nodeid, ws = session.ws, user = session.user;
        if (!obj.validNodeId(nodeid)) return;
        // One session cannot make the server do unlimited permission look-ups, whichever devices it asks about.
        var t0 = Date.now(), win = ws._itprofileWindow;
        if (win == null || (t0 - win.t) > 10000) { win = ws._itprofileWindow = { t: t0, n: 0 }; }
        if (++win.n > 60) { obj.log('flood|' + user._id, 'a session of ' + user._id + ' is sending requests too fast; they are ignored for now'); return; }
        if (command.pluginaction === 'checkAccess') {
            var now = Date.now(), prev = ws._itprofileCheck;
            if (prev != null && prev.nodeid === nodeid && (now - prev.t) < 2000) return;   // throttle: same session, same device
            ws._itprofileCheck = { nodeid: nodeid, t: now };
            obj.guard(obj.authorize(user, nodeid).then(function (r) { obj.sendAccess(ws, nodeid, r.allowed); }), 'access check');
            return;
        }
        if (command.pluginaction === 'getInventory') {
            var last = ws._itprofileScan;
            if (last != null && last.nodeid === nodeid && (Date.now() - last.t) < obj.MIN_SCAN_GAP) { obj.sendError(ws, nodeid, 'Scan requests are coming too fast. Wait a moment and try again.'); return; }
            ws._itprofileScan = { nodeid: nodeid, t: Date.now() };
            obj.startScan(user, ws, nodeid);
            return;
        }
        if (command.pluginaction === 'listProfiles' || command.pluginaction === 'loadProfile' || command.pluginaction === 'saveProfile' || command.pluginaction === 'deleteProfiles') { obj.profileAction(user, ws, nodeid, command); return; }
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

