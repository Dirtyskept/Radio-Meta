define([], function () {
    'use strict';

    window.__radioMetaDashboardControllerInfo_v1368 = {
        version: '1.3.168',
        initialized: true,
        sourceMode: 'bundled-source-sections',
        sections: [
            'amd-shell',
            'controller-entry-and-common-helpers',
            'station-folder-panel',
            'play-history-panel',
            'station-mode-settings-panel',
            'ignore-phrases-panel',
            'saved-title-fixes-panel',
            'history-actions-and-path-settings',
            'view-lifecycle-and-station-creation',
            'diagnostic-probes-and-helpers',
            'diagnostic-renderer',
            'diagnostic-runner',
            'diagnostic-copy-and-fallback',
            'current-playback-and-stream-test-helpers',
            'current-station-form-and-controller-wiring'
        ]
    };

    return function (view) {
        var refreshTimer = null;
        var requestInProgress = false;
        var historyReloadPending = false;
        var historyActionInProgress = false;
        var hasLoadedOnce = false;
        var historyPanelVisible = false;
        var historyItems = [];
        var activeHistoryEditId = '';
        var ignoreRules = [];
        var ignoreRequestInProgress = false;
        var ignoreSaveInProgress = false;
        var stationModeRules = [];
        var stationModeRequestInProgress = false;
        var stationModeSaveInProgress = false;
        var pathSettingsRequestInProgress = false;
        var pathSettingsSaveInProgress = false;
        var titleCleanupRules = [];
        var titleCleanupRequestInProgress = false;
        var titleCleanupSaveInProgress = false;
        var titleCorrections = [];
        var titleCorrectionsRequestInProgress = false;
        var titleCorrectionsSaveInProgress = false;
        var titleCorrectionsLoaded = false;
        var titleCleanupRulesLoaded = false;

        // ---------------------------------------------------------------
        // Native Emby look (1.3.153). Element lookup, dialogs, confirm and
        // alert messages, fields and icons all use Emby's own modules when
        // they are available, and fall back to plain browser equivalents.
        // ---------------------------------------------------------------
        var radioMetaEmby = {};
        var radioMetaOpenDialogs = [];
        var radioMetaModulesReady = (function () {
            if (!window.Emby || typeof window.Emby.importModule !== 'function') return Promise.resolve();
            function load(key, path) {
                return window.Emby.importModule(path).then(function (module) {
                    radioMetaEmby[key] = module && module.default ? module.default : module;
                }).catch(function () { radioMetaEmby[key] = null; });
            }
            return Promise.all([
                load('dialogHelper', './modules/dialoghelper/dialoghelper.js'),
                load('confirm', './modules/common/dialogs/confirm.js'),
                load('alert', './modules/common/dialogs/alert.js'),
                load('mainTabsManager', './modules/maintabsmanager.js'),
                load('embyInput', './modules/emby-elements/emby-input/emby-input.js'),
                load('embySelect', './modules/emby-elements/emby-select/emby-select.js'),
                load('embyToggle', './modules/emby-elements/emby-toggle/emby-toggle.js'),
                load('embyButton', './modules/emby-elements/emby-button/emby-button.js'),
                load('iconButton', './modules/emby-elements/emby-button/paper-icon-button-light.js'),
                load('dialogCloseButton', './modules/emby-elements/emby-dialogclosebutton/emby-dialogclosebutton.js')
            ]);
        })();

        // Elements are found in the page and in any open Radio Meta dialog
        // (Emby places dialogs outside the page).
        function radioMetaById(id) {
            var element = view.querySelector('#' + id);
            if (element) return element;
            for (var i = 0; i < radioMetaOpenDialogs.length; i++) {
                element = radioMetaOpenDialogs[i].element.querySelector('#' + id);
                if (element) return element;
            }
            return null;
        }

        function radioMetaQueryAll(selector) {
            var found = Array.prototype.slice.call(view.querySelectorAll(selector));
            radioMetaOpenDialogs.forEach(function (entry) {
                found = found.concat(Array.prototype.slice.call(entry.element.querySelectorAll(selector)));
            });
            return found;
        }

        // Opens content in an Emby dialog. options: title, content (element),
        // key (to close it later), returnTo (element to put content back in),
        // onClose. Returns { element, close }.
        function openRadioMetaDialog(options) {
            var helper = radioMetaEmby.dialogHelper;
            var useEmby = !!(helper && typeof helper.createDialog === 'function' && typeof helper.open === 'function');
            var dlg = useEmby
                ? helper.createDialog({ removeOnClose: true, scrollY: false, size: 'small' })
                : document.createElement('div');
            var box = dlg;
            if (!useEmby) {
                dlg.className = 'radioMetaFallbackDialog';
                box = document.createElement('div');
                dlg.appendChild(box);
            }
            box.classList.add('formDialog');
            var header = document.createElement('div');
            header.className = 'formDialogHeader';
            var closeButton = document.createElement('button', useEmby ? { is: 'emby-dialogclosebutton' } : undefined);
            closeButton.type = 'button';
            if (useEmby) closeButton.setAttribute('is', 'emby-dialogclosebutton');
            else {
                closeButton.className = 'paper-icon-button-light';
                closeButton.innerHTML = '<i class="md-icon">close</i>';
                closeButton.title = 'Close';
            }
            var title = document.createElement('h3');
            title.className = 'formDialogHeaderTitle';
            title.textContent = options.title || '';
            header.appendChild(closeButton);
            header.appendChild(title);
            var content = document.createElement('div');
            content.className = 'formDialogContent';
            content.style.overflowY = 'auto';
            var inner = document.createElement('div');
            inner.className = 'dialogContentInner dialog-content-centered padded-left padded-right';
            content.appendChild(inner);
            if (options.content) inner.appendChild(options.content);
            box.appendChild(header);
            box.appendChild(content);

            var entry = { element: dlg, key: options.key || '', closed: false, observers: [] };
            // Status lines in the page are mirrored into the dialog while it is open.
            Array.prototype.slice.call(inner.querySelectorAll('[data-mirror]')).forEach(function (target) {
                var source = view.querySelector('#' + target.getAttribute('data-mirror'));
                if (!source || typeof MutationObserver !== 'function') return;
                target.textContent = '';
                var observer = new MutationObserver(function () { target.textContent = source.textContent; });
                observer.observe(source, { childList: true, characterData: true, subtree: true });
                entry.observers.push(observer);
            });
            dlg.addEventListener('click', onViewClick);

            function cleanUp() {
                if (entry.closed) return;
                entry.closed = true;
                entry.observers.forEach(function (observer) { observer.disconnect(); });
                radioMetaOpenDialogs = radioMetaOpenDialogs.filter(function (open) { return open !== entry; });
                if (options.content && options.returnTo) options.returnTo.appendChild(options.content);
                if (!useEmby && dlg.parentNode) dlg.parentNode.removeChild(dlg);
                if (typeof options.onClose === 'function') options.onClose();
            }
            entry.close = function () {
                if (entry.closed) return;
                if (useEmby) { try { helper.close(dlg); } catch (ignore) { cleanUp(); } }
                else cleanUp();
            };
            if (useEmby) dlg.addEventListener('close', cleanUp);
            else closeButton.addEventListener('click', entry.close);
            radioMetaOpenDialogs.push(entry);
            if (useEmby) helper.open(dlg);
            else document.body.appendChild(dlg);
            return entry;
        }

        function closeRadioMetaDialogs(key) {
            radioMetaOpenDialogs.slice().forEach(function (entry) {
                if (!key || entry.key === key) entry.close();
            });
        }

        // Opens one of the page's own forms (kept in .radioMetaDialogForms) in a dialog.
        function openRadioMetaFormDialog(formId, title) {
            var form = view.querySelector('#' + formId) || radioMetaById(formId);
            if (!form) return null;
            closeRadioMetaDialogs(formId);
            var home = view.querySelector('.radioMetaDialogForms');
            return openRadioMetaDialog({
                key: formId,
                title: title || form.getAttribute('data-dialog-title') || '',
                content: form,
                returnTo: home
            });
        }

        // Emby's confirm dialog; resolves true for OK, false for Cancel.
        function radioMetaConfirm(text, title) {
            var confirm = radioMetaEmby.confirm;
            if (typeof confirm === 'function') {
                return confirm({ text: text, title: title || 'Radio Meta', confirmText: 'OK' })
                    .then(function () { return true; }, function () { return false; });
            }
            return Promise.resolve(window.confirm(text));
        }

        function radioMetaAlert(text) {
            var alert = radioMetaEmby.alert;
            if (typeof alert === 'function') {
                alert({ text: String(text || ''), title: 'Radio Meta' }).catch(function () { });
                return;
            }
            window.alert(text);
        }

        // Emby's ApiClient.ajax decodes the reply only with dataType: 'json';
        // otherwise it can hand back the raw fetch Response. Decode either way,
        // so a save never mistakes an undecoded reply for empty data.
        function radioMetaReadJson(data) {
            if (data && typeof data.json === 'function') return data.json();
            if (typeof data === 'string') {
                try { return JSON.parse(data); } catch (ignore) { return data; }
            }
            if (data && typeof data === 'object') {
                if (data.responseJSON !== undefined) return data.responseJSON;
                if (typeof data.responseText === 'string') {
                    try { return JSON.parse(data.responseText); } catch (ignore) { }
                }
            }
            return data;
        }

        // An Emby text field with a floating label, as on Emby's own pages.
        function makeRadioMetaField(labelText, type, maxLength, value) {
            var container = document.createElement('div');
            container.className = 'inputContainer';
            var input;
            try { input = document.createElement('input', { is: 'emby-input' }); }
            catch (ignore) { input = document.createElement('input'); }
            input.setAttribute('is', 'emby-input');
            input.type = type || 'text';
            if (maxLength) input.maxLength = maxLength;
            input.setAttribute('label', labelText);
            input.value = value || '';
            if (!window.customElements || !window.customElements.get || !window.customElements.get('emby-input')) {
                var label = document.createElement('label');
                label.className = 'inputLabel';
                label.textContent = labelText;
                container.appendChild(label);
                input.className = 'emby-input';
            }
            container.appendChild(input);
            return { container: container, input: input };
        }

        function getValue(object, pascalName, camelName) {
            if (!object) {
                return '';
            }

            return object[pascalName] !== undefined
                ? object[pascalName]
                : (object[camelName] !== undefined
                    ? object[camelName]
                    : '');
        }

        function addText(parent, className, value, tagName) {
            var element = document.createElement(tagName || 'div');
            element.className = className;
            element.textContent = value || '';
            parent.appendChild(element);
            return element;
        }

        // Preserve the user's position when inline editors or station lists are
        // updated. Emby may scroll the page window or an internal page container,
        // so capture both instead of assuming window.scrollY is the only scroller.
        function captureRadioMetaScrollPosition() {
            var snapshot = {
                windowX: window.pageXOffset || 0,
                windowY: window.pageYOffset || 0,
                elements: []
            };
            var element = view;
            while (element && element.nodeType === 1) {
                var style = null;
                try { style = window.getComputedStyle ? window.getComputedStyle(element) : null; } catch (ignore) { }
                var overflow = style ? String(style.overflow || '') + ' ' + String(style.overflowY || '') + ' ' + String(style.overflowX || '') : '';
                if (element.scrollHeight > element.clientHeight + 1 ||
                    element.scrollWidth > element.clientWidth + 1 || /auto|scroll/i.test(overflow)) {
                    snapshot.elements.push({ element: element, top: element.scrollTop || 0, left: element.scrollLeft || 0 });
                }
                element = element.parentElement;
            }
            var scrollingElement = document.scrollingElement;
            if (scrollingElement && !snapshot.elements.some(function (entry) { return entry.element === scrollingElement; })) {
                snapshot.elements.push({ element: scrollingElement, top: scrollingElement.scrollTop || 0, left: scrollingElement.scrollLeft || 0 });
            }
            return snapshot;
        }

        function restoreRadioMetaScrollPosition(snapshot) {
            if (!snapshot) return;
            function applyPosition() {
                (snapshot.elements || []).forEach(function (entry) {
                    if (entry.element && (entry.element.isConnected !== false)) {
                        entry.element.scrollTop = entry.top;
                        entry.element.scrollLeft = entry.left;
                    }
                });
                try { window.scrollTo(snapshot.windowX || 0, snapshot.windowY || 0); } catch (ignore) { }
            }
            if (typeof window.requestAnimationFrame === 'function') {
                window.requestAnimationFrame(function () {
                    window.requestAnimationFrame(applyPosition);
                });
            } else {
                applyPosition();
            }
        }

        function focusRadioMetaWithoutScrolling(element, selectText) {
            if (!element || typeof element.focus !== 'function') return;
            try { element.focus({ preventScroll: true }); }
            catch (ignore) { element.focus(); }
            if (selectText && typeof element.select === 'function') element.select();
        }

        function formatPlayedAt(value) {
            if (!value) {
                return '';
            }

            var date = new Date(value);
            if (isNaN(date.getTime())) {
                return String(value);
            }

            return date.toLocaleString();
        }

        function showError(status, error) {
            var message = error && error.message
                ? error.message
                : String(error || 'Unknown error');

            status.textContent = 'Unable to load play history: ' + message;
            console.error('Radio Meta history:', error);
        }

        // Emby's icon buttons (Material icon font), as in Emby's own lists.
        function makeRadioMetaIconButton(button, iconName) {
            button.className = String(button.className || '')
                .replace(/\bemby-button\b|\braised\b|\bbutton-delete\b|\bbutton-submit\b/g, ' ')
                .replace(/\s+/g, ' ').trim() + ' paper-icon-button-light listItemButton';
            button.textContent = '';
            var icon = document.createElement('i');
            icon.className = 'md-icon';
            icon.setAttribute('aria-hidden', 'true');
            icon.textContent = iconName;
            button.appendChild(icon);
        }

        function makeTrashIcon(button) { makeRadioMetaIconButton(button, 'delete'); }

        function makePencilIcon(button) { makeRadioMetaIconButton(button, 'edit'); }


        var stationScanInProgress = false;
        var stationFolderPanelVisible = false;

        // Report bounded outcomes for station-file actions to the server-side diagnostic
        // history. These calls deliberately omit paths, stream URLs, library item IDs,
        // proxy tokens and raw error text. Diagnostics are best-effort and never block
        // the station operation or playback.
        function reportStationOperationResult(operationData, results) {
            var operationId = String(getValue(operationData, 'DiagnosticOperationId', 'diagnosticOperationId') || '').trim();
            if (!operationId) return Promise.resolve(null);
            var payload = { OperationId: operationId };
            if (results && results.libraryRefreshStatus) payload.LibraryRefreshStatus = results.libraryRefreshStatus;
            if (results && results.stationListRefreshStatus) payload.StationListRefreshStatus = results.stationListRefreshStatus;
            if (!payload.LibraryRefreshStatus && !payload.StationListRefreshStatus) return Promise.resolve(null);
            return ApiClient.ajax({
                type: 'POST',
                url: ApiClient.getUrl('RadioMeta/Diagnostics/StationOperationResult'),
                data: JSON.stringify(payload),
                contentType: 'application/json',
                dataType: 'json'
            }).catch(function () { return null; });
        }

        function recordStationOperationFailure(operation, stationName, failureCode) {
            var safeOperation = String(operation || '').trim();
            if (!safeOperation) return Promise.resolve(null);
            return ApiClient.ajax({
                type: 'POST',
                url: ApiClient.getUrl('RadioMeta/Diagnostics/StationOperationResult'),
                data: JSON.stringify({
                    Operation: safeOperation,
                    StationName: String(stationName || '').slice(0, 100),
                    FailureCode: failureCode === 'server-rejected' || failureCode === 'response-unexpected'
                        ? failureCode : 'request-failed'
                }),
                contentType: 'application/json',
                dataType: 'json'
            }).catch(function () { return null; });
        }

        // Uses the same native Emby operation as Dashboard > Scan library files
        // for one library root, with Recursive=true. The server resolves the
        // appropriate library ID from the configured Station Folder; no IDs or
        // credentials are hard-coded here. Report only whether Emby accepted the
        // request; the actual library scan continues in Emby's background.
        function requestTargetedLibraryRefresh(operationData) {
            var targetFound = getValue(operationData, 'LibraryScanTargetFound', 'libraryScanTargetFound') === true;
            var itemId = String(getValue(operationData, 'LibraryScanItemId', 'libraryScanItemId') || '').trim();
            var libraryName = String(getValue(operationData, 'LibraryScanLibraryName', 'libraryScanLibraryName') || '').trim();
            var libraryLocation = String(getValue(operationData, 'LibraryScanLocation', 'libraryScanLocation') || '').trim();
            var resolutionMessage = String(getValue(operationData, 'LibraryScanMessage', 'libraryScanMessage') || '').trim();

            if (!targetFound || !itemId) {
                return reportStationOperationResult(operationData, { libraryRefreshStatus: 'no-target' }).then(function () {
                    return {
                        queued: false,
                        message: (resolutionMessage ? resolutionMessage + ' ' : '') +
                            'Emby did not receive a library scan request. Use the Emby Scan library files command after confirming the Station Folder belongs to a library.'
                    };
                });
            }

            var url = ApiClient.getUrl('Items/' + encodeURIComponent(itemId) + '/Refresh');
            var refreshOptions = 'Recursive=true&ImageRefreshMode=Default&MetadataRefreshMode=Default&ReplaceAllImages=false&ReplaceAllMetadata=false';
            url += (url.indexOf('?') >= 0 ? '&' : '?') + refreshOptions;

            return ApiClient.ajax({ type: 'POST', url: url }).then(function () {
                return reportStationOperationResult(operationData, { libraryRefreshStatus: 'accepted' }).then(function () {
                    return {
                        queued: true,
                        message: 'Emby accepted a recursive library refresh for "' + (libraryName || 'the matching library') + '"' +
                            (libraryLocation ? ' (' + libraryLocation + ')' : '') + '. The scan runs in the background.'
                    };
                });
            }).catch(function (error) {
                // Do not store/display the URL or arbitrary error text: Emby clients
                // may include authentication query parameters in URLs.
                var detail = error && (error.statusText || error.status)
                    ? String(error.statusText || error.status)
                    : 'the request failed';
                return reportStationOperationResult(operationData, { libraryRefreshStatus: 'failed' }).then(function () {
                    return {
                        queued: false,
                        message: 'The station file operation succeeded, but Emby did not accept the targeted library refresh (' + detail + '). Use the Emby Scan library files command if the change does not appear.'
                    };
                });
            });
        }

        function scanStationFolder(completionNote, stationOperationData) {
            function withCompletionNote(message) {
                return completionNote ? message + ' ' + completionNote : message;
            }
            var button = radioMetaById('radioStationScanButton');
            var status = radioMetaById('radioStationScanStatus');
            var container = radioMetaById('radioStationScanResults');
            if (stationScanInProgress || !button || !status || !container) {
                reportStationOperationResult(stationOperationData, {
                    stationListRefreshStatus: stationScanInProgress ? 'not-run-busy' : 'not-started'
                });
                return;
            }

            var scrollSnapshot = captureRadioMetaScrollPosition();
            stationScanInProgress = true;
            // A rescan follows every station change; close its edit dialog.
            closeRadioMetaDialogs('station-edit');
            status.textContent = withCompletionNote('Scanning configured Station Folder...');
            container.replaceChildren();

            ApiClient.ajax({
                type: 'POST',
                url: ApiClient.getUrl('RadioMeta/Stations/Scan'),
                data: JSON.stringify({ IncludeSubfolders: false }),
                contentType: 'application/json',
                dataType: 'json'
            }).then(function (data) {
                // Some fetch-backed clients resolve to a Fetch Response rather
                // than the decoded body. Read that body before inspecting fields.
                if (data && typeof data.json === 'function') {
                    return data.json();
                }
                return data;
            }).then(function (data) {
                // Emby's fetch helper can expose JSON as a DTO, a JSON string,
                // or an XHR-like object. Normalize those forms before reading
                // the scan response, then walk known envelopes (not just one
                // level) until the actual scan DTO is found.
                function parseJson(value) {
                    if (typeof value !== 'string') return value;
                    try { return JSON.parse(value); } catch (ignore) { return value; }
                }
                var payload = parseJson(data);
                if (payload && typeof payload === 'object') {
                    if (payload.responseJSON !== undefined) payload = parseJson(payload.responseJSON);
                    else if (payload.responseText !== undefined) payload = parseJson(payload.responseText);
                    else if (payload.body !== undefined && typeof payload.body === 'string') payload = parseJson(payload.body);
                }
                var envelopeNames = ['Response', 'response', 'Result', 'result', 'd', 'Data', 'data', 'Body', 'body'];
                function isScanDto(value) {
                    return !!value && typeof value === 'object' &&
                        (value.Stations !== undefined || value.stations !== undefined ||
                         value.ScannedFiles !== undefined || value.scannedFiles !== undefined ||
                         value.ConfiguredFolder !== undefined || value.configuredFolder !== undefined ||
                         value.Folder !== undefined || value.folder !== undefined ||
                         value.Error !== undefined || value.error !== undefined);
                }
                // Do not stop at the first object-valued envelope: some Emby
                // client wrappers expose an empty `data` object alongside the
                // actual DTO under `Response`/`responseJSON`. Prefer a candidate
                // that is itself the scan DTO; otherwise continue only through
                // a wrapper that contains another recognized envelope.
                for (var depth = 0; depth < 6 && !isScanDto(payload); depth++) {
                    var next = null;
                    for (var i = 0; payload && typeof payload === 'object' && i < envelopeNames.length; i++) {
                        var candidate = parseJson(payload[envelopeNames[i]]);
                        if (!candidate || typeof candidate !== 'object') continue;
                        if (isScanDto(candidate)) {
                            next = candidate;
                            break;
                        }
                        var hasNestedEnvelope = envelopeNames.some(function (name) {
                            var nested = candidate[name];
                            return nested !== undefined && nested !== null &&
                                (typeof nested === 'object' || typeof nested === 'string');
                        });
                        if (!next && hasNestedEnvelope) next = candidate;
                    }
                    if (!next) break;
                    payload = next;
                }
                if (!isScanDto(payload)) {
                    var shape = payload && typeof payload === 'object' ? Object.keys(payload).join(', ') : typeof payload;
                    var detail = payload && typeof payload === 'object' && payload.constructor ? payload.constructor.name : typeof payload;
                    status.textContent = withCompletionNote('Station scan returned an unexpected response format (' + shape + '; ' + detail + '). The server scan itself may have succeeded; no station files were changed.');
                    console.error('Radio Meta station scan response format:', { original: data, normalized: payload });
                    reportStationOperationResult(stationOperationData, { stationListRefreshStatus: 'unexpected-response' });
                    return;
                }
                var error = getValue(payload, 'Error', 'error');
                if (error) {
                    var configuredErrorPath = getValue(payload, 'ConfiguredFolder', 'configuredFolder');
                    var resolvedErrorPath = getValue(payload, 'Folder', 'folder');
                    status.textContent = withCompletionNote(error +
                        (configuredErrorPath ? ' Configured path: ' + configuredErrorPath + '.' : '') +
                        (resolvedErrorPath ? ' Resolved path: ' + resolvedErrorPath + '.' : ''));
                    reportStationOperationResult(stationOperationData, { stationListRefreshStatus: 'failed' });
                    return;
                }
                var stations = getValue(payload, 'Stations', 'stations') || [];
                var scannedFiles = Number(getValue(payload, 'ScannedFiles', 'scannedFiles')) || 0;
                var folder = getValue(payload, 'Folder', 'folder') || '(server returned no resolved folder)';
                var configuredFolder = getValue(payload, 'ConfiguredFolder', 'configuredFolder') || '';
                var directoriesExamined = Number(getValue(payload, 'DirectoriesExamined', 'directoriesExamined')) || 0;
                var directoryErrors = Number(getValue(payload, 'DirectoryErrors', 'directoryErrors')) || 0;
                if (!stations.length) {
                    status.textContent = withCompletionNote('Scan returned zero stations. Configured path: ' + (configuredFolder || '(not returned)') + '; resolved path: ' + folder + '; directories examined: ' + directoriesExamined + '; .strm files found: ' + scannedFiles + '; directory errors: ' + directoryErrors + '. If the paths are missing, refresh the plugin page and verify the installed DLL and embedded resources match.');
                    reportStationOperationResult(stationOperationData, { stationListRefreshStatus: 'completed-zero-stations' });
                    return;
                }

                stations.forEach(function (station) {
                    var row = document.createElement('div');
                    row.className = 'listItem listItem-border radio-station-scan-row';
                    var stationDisplayName = String(getValue(station, 'Name', 'name') || '(unnamed station)');
                    var embyItemId = String(getValue(station, 'EmbyItemId', 'embyItemId') || '').trim();
                    var artworkDataUri = getValue(station, 'ArtworkDataUri', 'artworkDataUri') || '';
                    if (artworkDataUri) {
                        var logo = document.createElement('img');
                        logo.className = 'radio-station-scan-logo radioMetaStationLogo';
                        logo.alt = '';
                        logo.loading = 'lazy';
                        logo.src = artworkDataUri;
                        if (embyItemId) {
                            var stationLink = document.createElement('a');
                            stationLink.className = 'radio-station-artwork-link';
                            var serverId = ApiClient && typeof ApiClient.serverId === 'function' ? String(ApiClient.serverId() || '') : '';
                            stationLink.href = window.location.href.split('#')[0] + '#!/item?id=' + encodeURIComponent(embyItemId) +
                                (serverId ? '&serverId=' + encodeURIComponent(serverId) : '');
                            stationLink.title = 'Open ' + stationDisplayName + ' in Emby';
                            stationLink.setAttribute('aria-label', 'Open ' + stationDisplayName + ' in Emby');
                            stationLink.appendChild(logo);
                            row.appendChild(stationLink);
                        } else {
                            logo.title = 'This station is not currently indexed as an Emby library item.';
                            row.appendChild(logo);
                        }
                    } else {
                        var placeholder = document.createElement('div');
                        placeholder.className = 'radio-station-scan-logo-placeholder radioMetaStationLogoPlaceholder';
                        placeholder.setAttribute('aria-hidden', 'true');
                        placeholder.textContent = '♫';
                        row.appendChild(placeholder);
                    }
                    var content = document.createElement('div');
                    content.className = 'listItemBody three-line radio-station-scan-content';
                    var name = document.createElement('div');
                    name.className = 'listItemBodyText radio-station-scan-name';
                    name.textContent = stationDisplayName;
                    content.appendChild(name);

                    var streamStatus = getValue(station, 'StreamStatus', 'streamStatus') || 'Unknown';
                    var artworkStatus = getValue(station, 'ArtworkStatus', 'artworkStatus') || 'Unknown';
                    var meta = document.createElement('div');
                    meta.className = 'listItemBodyText listItemBodyText-secondary secondaryText radio-station-scan-meta';
                    meta.textContent = 'Stream: ' + streamStatus + ' · Artwork: ' + artworkStatus;
                    // Auto level radio (1.3.163): learned loudness, or still measuring.
                    if (getValue(station, 'AutoLevelReady', 'autoLevelReady')) {
                        var autoLevelGain = getValue(station, 'AutoLevelGainDb', 'autoLevelGainDb');
                        meta.textContent += ' · Auto level ' + (autoLevelGain == null ? 'set' : formatSignedDb(autoLevelGain));
                    } else if (getValue(station, 'AutoLevelMeasuring', 'autoLevelMeasuring')) {
                        meta.textContent += ' · Auto level: measuring…';
                    }
                    content.appendChild(meta);

                    var streamUrl = getValue(station, 'StreamUrl', 'streamUrl') || '';
                    var url = document.createElement('div');
                    url.className = 'listItemBodyText listItemBodyText-secondary secondaryText radio-station-scan-url';
                    url.textContent = streamUrl || '(no stream URL could be read)';
                    content.appendChild(url);

                    row.appendChild(content);
                    var editButton = document.createElement('button');
                    editButton.type = 'button';
                    editButton.className = 'emby-button raised radio-station-edit';
                    editButton.style.marginLeft = 'auto';
                    editButton.setAttribute('aria-label', 'Edit ' + (getValue(station, 'Name', 'name') || 'station'));
                    editButton.setAttribute('title', 'Edit station');
                    makePencilIcon(editButton);
                    editButton.addEventListener('click', function () {
                        if (row.querySelector('.radio-station-edit-form')) return;
                        var editScrollSnapshot = captureRadioMetaScrollPosition();
                        var currentName = String(getValue(station, 'Name', 'name') || '');
                        var currentUrl = String(getValue(station, 'StreamUrl', 'streamUrl') || '');
                        var currentArtworkPath = String(getValue(station, 'ArtworkPath', 'artworkPath') || '');
                        var filePath = String(getValue(station, 'FilePath', 'filePath') || getValue(station, 'Id', 'id') || '');
                        var editForm = document.createElement('div');
                        editForm.className = 'radioMetaDialogForm radio-station-edit-form';
                        var nameField = makeRadioMetaField('Station name', 'text', 160, currentName);
                        var nameLabel = nameField.container;
                        var nameInput = nameField.input;
                        var urlField = makeRadioMetaField('Stream address', 'url', 2048, currentUrl);
                        var urlLabel = urlField.container;
                        var urlInput = urlField.input;
                        var artworkField = makeRadioMetaField('New logo address (optional; blank keeps the current logo)', 'url', 2048, '');
                        var artworkLabel = artworkField.container;
                        var artworkInput = artworkField.input;
                        var help = document.createElement('div');
                        help.className = 'fieldDescription';
                        help.textContent = 'Saving updates the .strm file. A supplied JPG/PNG logo URL downloads a replacement; leaving it blank keeps the current logo and renames it with the station if needed.';
                        var actions = document.createElement('div');
                        actions.className = 'radioMetaDialogButtons';
                        actions.style.cssText = 'display:flex;gap:.5em;flex-wrap:wrap;';
                        var saveButton = document.createElement('button');
                        saveButton.type = 'button'; saveButton.className = 'emby-button raised button-submit'; saveButton.textContent = 'Save changes';
                        var cancelButton = document.createElement('button');
                        cancelButton.type = 'button'; cancelButton.className = 'emby-button raised'; cancelButton.textContent = 'Cancel';
                        var deleteButton = document.createElement('button');
                        deleteButton.type = 'button'; deleteButton.className = 'emby-button raised button-delete'; deleteButton.textContent = 'Delete station';
                        deleteButton.title = 'Remove this station from the Radio Folder while keeping its saved metadata rules and corrections.';
                        actions.appendChild(saveButton); actions.appendChild(cancelButton); actions.appendChild(deleteButton);
                        var proxyContainer = document.createElement('div');
                        proxyContainer.className = 'toggleContainer';
                        var proxyLabel = document.createElement('label');
                        var proxyCheckbox;
                        try { proxyCheckbox = document.createElement('input', { is: 'emby-toggle' }); }
                        catch (ignore) { proxyCheckbox = document.createElement('input'); }
                        proxyCheckbox.setAttribute('is', 'emby-toggle');
                        proxyCheckbox.type = 'checkbox';
                        proxyCheckbox.checked = !!getValue(station, 'UseProxy', 'useProxy');
                        proxyCheckbox.setAttribute('aria-label', 'Use proxy for ' + (currentName || 'station'));
                        var proxyText = document.createElement('span');
                        proxyText.textContent = 'Play through the Radio Meta proxy';
                        proxyLabel.appendChild(proxyCheckbox); proxyLabel.appendChild(proxyText);
                        proxyContainer.appendChild(proxyLabel);

                        // Proxy-enabled stations must be explicitly unproxied before editing.
                        // Keep this lock in the source section so it survives dashboard bundle rebuilds.
                        var normalEditHelp = 'Saving updates the .strm file. A supplied JPG/PNG logo URL downloads a replacement; leaving it blank keeps the current logo and renames it with the station if needed.';
                        function updateProxyEditLock(isProxyEnabled) {
                            [nameInput, urlInput, artworkInput, saveButton].forEach(function (control) {
                                control.disabled = !!isProxyEnabled;
                                control.style.opacity = isProxyEnabled ? '0.52' : '';
                                control.style.cursor = isProxyEnabled ? 'not-allowed' : '';
                            });
                            [nameLabel, urlLabel, artworkLabel].forEach(function (label) {
                                label.style.opacity = isProxyEnabled ? '0.55' : '';
                                label.style.cursor = isProxyEnabled ? 'not-allowed' : '';
                            });
                            if (isProxyEnabled) {
                                help.textContent = 'Editing is disabled while proxy is enabled. Turn off “Play through the Radio Meta proxy” to disable it. The station list will refresh; reopen Edit to change the station name, stream URL, or logo.';
                                help.style.cssText = 'padding:8px;border-left:3px solid var(--theme-primary-color, #888);background:var(--cardBackgroundColor, rgba(128,128,128,0.08));';
                                proxyLabel.title = 'Proxy is enabled. Uncheck to restore direct playback and then reopen Edit to change station details.';
                            } else {
                                help.textContent = normalEditHelp;
                                help.style.cssText = '';
                                proxyLabel.title = 'Enable or disable proxy playback for this station.';
                            }
                        }
                        updateProxyEditLock(proxyCheckbox.checked);

                        proxyCheckbox.addEventListener('change', function () {
                            var actionScrollSnapshot = captureRadioMetaScrollPosition();
                            var desired = proxyCheckbox.checked;
                            // Keep fields locked while the request is in flight. On success the
                            // station list is rescanned; on failure restore the prior lock state.
                            updateProxyEditLock(true);
                            proxyCheckbox.disabled = true;
                            status.textContent = (desired ? 'Enabling proxy for ' : 'Disabling proxy for ') + currentName + '...';
                            ApiClient.ajax({
                                type: 'POST',
                                url: ApiClient.getUrl('RadioMeta/Stations/Proxy'),
                                data: JSON.stringify({ FilePath: filePath, UseProxy: desired }),
                                contentType: 'application/json',
                                dataType: 'json'
                            }).then(function (data) { if (data && typeof data.json === 'function') return data.json(); return data; })
                              .then(function (data) {
                                  if (typeof data === 'string') { try { data = JSON.parse(data); } catch (ignore) {} }
                                  if (data && (data.Success === true || data.success === true)) {
                                      status.textContent = 'Proxy ' + (desired ? 'enabled' : 'disabled') + ' for ' + currentName + '. Refreshing Emby library...';
                                      requestTargetedLibraryRefresh(data).then(function (scanResult) {
                                          status.textContent = 'Proxy ' + (desired ? 'enabled' : 'disabled') + ' for ' + currentName + '. ' + scanResult.message + ' Refreshing station list...';
                                          scanStationFolder(scanResult.message, data);
                                          restoreRadioMetaScrollPosition(actionScrollSnapshot);
                                      });
                                  } else {
                                      recordStationOperationFailure(desired ? 'Enable proxy' : 'Disable proxy', currentName, 'server-rejected');
                                      proxyCheckbox.checked = !desired;
                                      proxyCheckbox.disabled = false;
                                      updateProxyEditLock(proxyCheckbox.checked);
                                      radioMetaAlert((data && (data.Error || data.error)) || 'The server did not confirm the proxy change.');
                                  restoreRadioMetaScrollPosition(actionScrollSnapshot);
                                  }
                              }).catch(function (error) {
                                  recordStationOperationFailure(desired ? 'Enable proxy' : 'Disable proxy', currentName, 'request-failed');
                                  proxyCheckbox.checked = !desired;
                                  proxyCheckbox.disabled = false;
                                  updateProxyEditLock(proxyCheckbox.checked);
                                  radioMetaAlert('Could not change proxy setting: ' + (error && error.message ? error.message : String(error)));
                                  restoreRadioMetaScrollPosition(actionScrollSnapshot);
                              });
                        });
                        editForm.appendChild(nameLabel); editForm.appendChild(urlLabel); editForm.appendChild(artworkLabel); editForm.appendChild(help); editForm.appendChild(proxyContainer); editForm.appendChild(actions);
                        var editDialog = openRadioMetaDialog({
                            key: 'station-edit',
                            title: 'Edit station',
                            content: editForm,
                            onClose: function () { editButton.disabled = false; }
                        });
                        editButton.disabled = true;
                        if (proxyCheckbox.checked) focusRadioMetaWithoutScrolling(proxyCheckbox, false);
                        else focusRadioMetaWithoutScrolling(nameInput, false);
                        restoreRadioMetaScrollPosition(editScrollSnapshot);
                        cancelButton.addEventListener('click', function () {
                            var cancelScrollSnapshot = captureRadioMetaScrollPosition();
                            editDialog.close();
                            restoreRadioMetaScrollPosition(cancelScrollSnapshot);
                        });
                        deleteButton.addEventListener('click', function () {
                            var actionScrollSnapshot = captureRadioMetaScrollPosition();
                            var stationName = currentName || 'this station';
                            radioMetaConfirm('Disable ' + stationName + '? This removes its .strm file, matching station artwork, and proxy sidecar from the Radio Folder. Its saved station metadata rules and title corrections will be kept.').then(function (confirmed) {
                            if (!confirmed) return;
                            deleteButton.disabled = true; saveButton.disabled = true; cancelButton.disabled = true;
                            status.textContent = 'Disabling ' + stationName + '...';
                            ApiClient.ajax({ type: 'POST', url: ApiClient.getUrl('RadioMeta/Stations/Delete'), data: JSON.stringify({ FilePath: filePath }), contentType: 'application/json', dataType: 'json' })
                                .then(function (data) { if (data && typeof data.json === 'function') return data.json(); return data; })
                                .then(function (data) {
                                    if (typeof data === 'string') { try { data = JSON.parse(data); } catch (ignore) {} }
                                    if (data && (data.Success === true || data.success === true)) {
                                        var deleteWarning = String(getValue(data, 'Warning', 'warning') || '');
                                        requestTargetedLibraryRefresh(data).then(function (scanResult) {
                                            var notes = [deleteWarning, scanResult.message].filter(Boolean).join(' ');
                                            status.textContent = 'Disabled ' + stationName + '. Removed its .strm file and matching station files; saved station configuration was kept. ' + notes + ' Refreshing station list...';
                                            scanStationFolder(notes, data);
                                            restoreRadioMetaScrollPosition(actionScrollSnapshot);
                                        });
                                    } else {
                                        recordStationOperationFailure('Delete station', stationName, 'server-rejected');
                                        radioMetaAlert((data && (data.Error || data.error)) || 'The server did not confirm that the station was disabled.');
                                        deleteButton.disabled = false; updateProxyEditLock(proxyCheckbox.checked); cancelButton.disabled = false;
                                        restoreRadioMetaScrollPosition(actionScrollSnapshot);
                                    }
                                })
                                .catch(function (error) { recordStationOperationFailure('Delete station', stationName, 'request-failed'); radioMetaAlert('Station delete failed: ' + (error && error.message ? error.message : String(error))); deleteButton.disabled = false; updateProxyEditLock(proxyCheckbox.checked); cancelButton.disabled = false; restoreRadioMetaScrollPosition(actionScrollSnapshot); });
                        });
                        });
                        saveButton.addEventListener('click', function () {
                            var actionScrollSnapshot = captureRadioMetaScrollPosition();
                            if (proxyCheckbox.checked) {
                                radioMetaAlert('Disable proxy for this station first. The station list will refresh; reopen Edit to make changes.');
                                return;
                            }
                            var editedName = nameInput.value.trim();
                            var editedUrl = urlInput.value.trim();
                            if (!editedName) { nameInput.focus(); radioMetaAlert('Station name cannot be blank.'); return; }
                            if (!editedUrl) { urlInput.focus(); radioMetaAlert('Stream URL cannot be blank.'); return; }
                            saveButton.disabled = true; cancelButton.disabled = true;
                            status.textContent = 'Saving changes to ' + currentName + '...';
                            ApiClient.ajax({
                                type: 'POST',
                                url: ApiClient.getUrl('RadioMeta/Stations/Edit'),
                                data: JSON.stringify({ FilePath: filePath, Name: editedName, StreamUrl: editedUrl, ArtworkUrl: artworkInput.value.trim() }),
                                contentType: 'application/json',
                                dataType: 'json'
                            }).then(function (data) {
                                if (data && typeof data.json === 'function') return data.json();
                                return data;
                            }).then(function (data) {
                                if (typeof data === 'string') { try { data = JSON.parse(data); } catch (ignore) {} }
                                if (data && (data.Success === true || data.success === true)) {
                                    var updatedStationName = data.Name || data.name || editedName;
                                    status.textContent = 'Updated station "' + updatedStationName + '". Refreshing Emby library...';
                                    requestTargetedLibraryRefresh(data).then(function (scanResult) {
                                        status.textContent = 'Updated station "' + updatedStationName + '". ' + scanResult.message + ' Refreshing station list...';
                                        scanStationFolder(scanResult.message, data);
                                        restoreRadioMetaScrollPosition(actionScrollSnapshot);
                                    });
                                } else {
                                    recordStationOperationFailure('Edit/rename station', editedName || currentName, 'server-rejected');
                                    radioMetaAlert((data && (data.Error || data.error)) || 'The server did not confirm the station update.');
                                    updateProxyEditLock(proxyCheckbox.checked); cancelButton.disabled = false;
                                    restoreRadioMetaScrollPosition(actionScrollSnapshot);
                                }
                            }).catch(function (error) {
                                recordStationOperationFailure('Edit/rename station', editedName || currentName, 'request-failed');
                                radioMetaAlert('Station edit failed: ' + (error && error.message ? error.message : String(error)));
                                updateProxyEditLock(proxyCheckbox.checked); cancelButton.disabled = false;
                                restoreRadioMetaScrollPosition(actionScrollSnapshot);
                            });
                        });
                    });
                    row.appendChild(editButton);
                    container.appendChild(row);
                });
                status.textContent = withCompletionNote('Scan complete: ' + stations.length + ' unique .strm file(s) listed; ' +
                    scannedFiles + ' station file(s) examined in ' + folder +
                    '. Configured path: ' + (configuredFolder || '(not returned)') + '; directories examined: ' + directoriesExamined + '; directory errors: ' + directoryErrors + '. Existing files were not modified.');
                reportStationOperationResult(stationOperationData, { stationListRefreshStatus: 'completed' });
            }).catch(function (error) {
                status.textContent = withCompletionNote('Station scan failed: ' +
                    (error && error.message ? error.message : String(error))); 
                console.error('Radio Meta station scan:', error);
                reportStationOperationResult(stationOperationData, { stationListRefreshStatus: 'failed' });
            }).finally(function () {
                stationScanInProgress = false;
                restoreRadioMetaScrollPosition(scrollSnapshot);
            });
        }

        function updateStationFolderVisibilityButton() {
            var button = radioMetaById('radioStationScanButton');
            if (!button) return;
            var label = button.querySelector('span');
            if (label) label.textContent = stationFolderPanelVisible ? 'Hide Folder' : 'Show Folder';
            button.setAttribute('aria-expanded', stationFolderPanelVisible ? 'true' : 'false');
        }

        function toggleStationFolderVisibility() {
            var panel = radioMetaById('radioStationFolderPanel');
            if (!panel) return;

            if (stationFolderPanelVisible) {
                stationFolderPanelVisible = false;
                panel.style.display = 'none';
                updateStationFolderVisibilityButton();
                return;
            }

            stationFolderPanelVisible = true;
            panel.style.display = '';
            updateStationFolderVisibilityButton();
            // Opening the folder view refreshes the list; hiding it only
            // collapses the panel and never changes or deletes station files.
            scanStationFolder();
        }

        function updateHistoryVisibilityButton() {
            // The left-hand history button is the single show/hide control.
            var button = radioMetaById('radioHistoryScan');
            if (!button) return;
            var label = button.querySelector('span');
            if (label) label.textContent = historyPanelVisible ? 'Hide History' : 'Show History';
            button.setAttribute('aria-expanded', historyPanelVisible ? 'true' : 'false');
        }

        function toggleHistoryVisibility() {
            var panel = radioMetaById('radioHistoryPanel');
            if (!panel) return;

            if (historyPanelVisible) {
                historyPanelVisible = false;
                panel.style.display = 'none';
                updateHistoryVisibilityButton();
                return;
            }

            historyPanelVisible = true;
            panel.style.display = '';
            updateHistoryVisibilityButton();
            // Showing history requests the saved entries; there is no separate
            // Refresh button. Hiding the panel never deletes or alters entries.
            loadHistory();
        }

        function loadHistory() {
            if (!historyPanelVisible) return;
            var status = radioMetaById('radioStatus');
            var container = radioMetaById('radioHistory');

            if (!status || !container) {
                return;
            }
            // Keep the row editor and its draft stable while the user is editing.
            if (activeHistoryEditId) {
                return;
            }
            if (requestInProgress) {
                historyReloadPending = true;
                return;
            }

            requestInProgress = true;
            if (!hasLoadedOnce) {
                status.textContent = 'Loading played-item history...';
            }

            ApiClient.getJSON(ApiClient.getUrl('RadioMeta/History'))
                .then(function (data) {
                    var error = getValue(data, 'Error', 'error');
                    if (error) {
                        status.textContent = error;
                        return;
                    }

                    var items = getValue(data, 'Items', 'items') || [];
                    historyItems = items;
                    var configuredLimit = Number(getValue(data, 'Limit', 'limit')) || 200;
                    container.replaceChildren();
                    var clearButton = radioMetaById('radioHistoryClear');
                    if (clearButton) {
                        clearButton.disabled = !items.length || historyActionInProgress;
                    }

                    if (!items.length) {
                        status.textContent = 'No songs have been recorded yet. Play a radio station; newly detected songs will appear here.';
                        hasLoadedOnce = true;
                        return;
                    }

                    items.forEach(function (item) {
                        var row = document.createElement('div');
                        row.className = 'listItem listItem-border radio-history-row';

                        var artist = getValue(item, 'Artist', 'artist');
                        var songTitle = getValue(item, 'SongTitle', 'songTitle');
                        var stationName = getValue(item, 'StationName', 'stationName');
                        var playedAt = getValue(item, 'PlayedAt', 'playedAt');
                        var id = String(getValue(item, 'Id', 'id') || '');
                        row.setAttribute('data-history-row-id', id);
                        row.setAttribute('data-current-title', songTitle || '');

                        // Song and artist on the first line; station and time on the
                        // second. The station's current Emby library name is shown;
                        // StationName (the .strm file name) is shown on hover when it differs.
                        var body = document.createElement('div');
                        body.className = 'listItemBody two-line';
                        var firstLine = document.createElement('div');
                        firstLine.className = 'listItemBodyText';
                        addText(firstLine, 'radio-history-song', songTitle || (artist ? 'Unknown title' : 'Unknown track'), 'span');
                        firstLine.appendChild(document.createTextNode(' — '));
                        addText(firstLine, 'radio-history-artist', artist || '—', 'span');
                        body.appendChild(firstLine);
                        var secondLine = document.createElement('div');
                        secondLine.className = 'listItemBodyText listItemBodyText-secondary secondaryText';
                        var displayStationName = getValue(item, 'DisplayStationName', 'displayStationName') || stationName;
                        var stationCell = addText(secondLine, 'radio-history-station', displayStationName || '—', 'span');
                        if (stationName && displayStationName && String(displayStationName) !== String(stationName)) {
                            stationCell.setAttribute('title', 'File name: ' + stationName);
                        }
                        secondLine.appendChild(document.createTextNode(' · '));
                        addText(secondLine, 'radio-history-played-at', formatPlayedAt(playedAt) || '—', 'span');
                        body.appendChild(secondLine);
                        row.appendChild(body);

                        if (id) {
                            var editButton = document.createElement('button');
                            editButton.type = 'button';
                            editButton.className = 'radio-history-edit';
                            editButton.setAttribute('data-history-edit-id', id);
                            editButton.setAttribute('aria-label', 'Edit title for ' + (songTitle || 'Unknown track'));
                            editButton.setAttribute('title', 'Edit title');
                            editButton.disabled = historyActionInProgress;
                            makePencilIcon(editButton);
                            row.appendChild(editButton);

                            var deleteButton = document.createElement('button');
                            deleteButton.type = 'button';
                            deleteButton.className = 'radio-history-delete';
                            deleteButton.setAttribute('data-history-delete-id', id);
                            deleteButton.setAttribute('aria-label', 'Delete history entry ' + (songTitle || 'Unknown track'));
                            deleteButton.setAttribute('title', 'Delete entry');
                            deleteButton.disabled = historyActionInProgress;
                            makeTrashIcon(deleteButton);
                            row.appendChild(deleteButton);
                        }
                        container.appendChild(row);
                    });

                    status.textContent = items.length >= configuredLimit
                        ? 'Showing the ' + configuredLimit + ' most recent played items, newest first.'
                        : items.length + (items.length === 1
                            ? ' played item recorded, newest first.'
                            : ' played items recorded, newest first.');
                    hasLoadedOnce = true;
                }).catch(function (error) {
                    showError(status, error);
                }).finally(function () {
                    requestInProgress = false;
                    if (historyReloadPending) {
                        historyReloadPending = false;
                        loadHistory();
                    }
                });
        }

        function findHistoryItem(id) {
            return historyItems.find(function (item) {
                return String(getValue(item, 'Id', 'id') || '') === String(id || '');
            }) || null;
        }

        function findHistoryEditorRow(id) {
            return radioMetaQueryAll('[data-history-editor-for]').find(function (row) {
                return row.getAttribute('data-history-editor-for') === String(id || '');
            }) || null;
        }

        function getPreserveLabelsForStation(stationName) {
            var station = String(stationName || '').trim();
            if (!station) return '';
            var labels = [];
            titleCleanupRules.forEach(function (rule) {
                var ruleStation = getCleanupStation(rule);
                var kind = getCleanupType(rule);
                if (ruleStation.toLowerCase() === station.toLowerCase() &&
                    ['TrailingBracketCode4', 'TrailingSquareBracketAny', 'TrailingParenthesisAny'].indexOf(kind) >= 0) {
                    getCleanupPreserveLabels(rule).split(/[,;\r\n]+/).forEach(function (label) {
                        var trimmed = label.trim();
                        if (trimmed && !labels.some(function (existing) { return existing.toLowerCase() === trimmed.toLowerCase(); })) {
                            labels.push(trimmed);
                        }
                    });
                }
            });
            return labels.join(', ');
        }

        function inferStationCleanup(originalTitle, correctedTitle, preserveLabels) {
            var original = String(originalTitle || '').trim();
            var corrected = String(correctedTitle || '').trim();
            var customPreserved = String(preserveLabels || '').split(/[,;\r\n]+/).map(function (label) {
                return label.trim().replace(/^[\[\(]+|[\]\)]+$/g, '').toLowerCase();
            }).filter(Boolean);
            if (!original || !corrected || corrected.length >= original.length ||
                original.toLowerCase().indexOf(corrected.toLowerCase()) !== 0) {
                return { ok: false, message: 'A station-wide rule can only be inferred when the correction removes a trailing suffix.' };
            }

            var rawSuffix = original.substring(corrected.length);
            var suffix = rawSuffix.trim();
            if (!suffix || !(/^\s/.test(rawSuffix) || /^[\[(\-_|/]/.test(rawSuffix))) {
                return { ok: false, message: 'The difference does not look like a separate trailing suffix. Choose This song only or edit a trailing suffix.' };
            }

            var inner;
            if (/^\[[^\[\]]+\]$/.test(suffix)) {
                inner = suffix.substring(1, suffix.length - 1).trim().toLowerCase();
                if (['live', 'edit', 'demo', 'mono', 'full', 'remastered', 'radio edit', 'acoustic', 'explicit', 'instrumental', 'studio'].indexOf(inner) >= 0) {
                    return { ok: false, message: 'This is a common meaningful label and is preserved by default. Choose This song only if you intentionally want to remove it.' };
                }
                if (customPreserved.indexOf(inner) >= 0) {
                    return { ok: false, message: 'This suffix is in your labels-to-preserve list. Remove it from that list if you intend to clean it.' };
                }
                return { ok: true, ruleType: 'TrailingSquareBracketAny', description: 'Remove trailing [bracketed] suffixes on this station; built-in and custom labels are preserved.' };
            }
            if (/^\([^()]+\)$/.test(suffix)) {
                inner = suffix.substring(1, suffix.length - 1).trim().toLowerCase();
                if (['live', 'edit', 'demo', 'mono', 'full', 'remastered', 'radio edit', 'acoustic', 'explicit', 'instrumental', 'studio'].indexOf(inner) >= 0) {
                    return { ok: false, message: 'This is a common meaningful label and is preserved by default. Choose This song only if you intentionally want to remove it.' };
                }
                if (customPreserved.indexOf(inner) >= 0) {
                    return { ok: false, message: 'This suffix is in your labels-to-preserve list. Remove it from that list if you intend to clean it.' };
                }
                return { ok: true, ruleType: 'TrailingParenthesisAny', description: 'Remove trailing (parenthetical) suffixes on this station; built-in and custom labels are preserved.' };
            }
            return { ok: true, ruleType: 'ExactSuffix', suffix: suffix, description: 'Remove the exact suffix "' + suffix + '" from future titles on this station.' };
        }

        function updateHistoryEditPreview(editorRow) {
            if (!editorRow) return;
            var artistInput = editorRow.querySelector('[data-history-edit-artist]');
            var correctedInput = editorRow.querySelector('[data-history-edit-corrected]');
            var scopeInput = editorRow.querySelector('input[name="radioHistoryEditScope"]:checked');
            var preserveInput = editorRow.querySelector('[data-history-edit-preserve]');
            var preview = editorRow.querySelector('.radio-history-edit-preview');
            var saveButton = editorRow.querySelector('.radio-history-edit-save');
            if (!correctedInput || !scopeInput || !preview || !saveButton) return;

            var original = editorRow.getAttribute('data-original-title') || '';
            var current = editorRow.getAttribute('data-current-title') || original;
            var currentArtist = editorRow.getAttribute('data-current-artist') || '';
            var correctedArtist = artistInput ? artistInput.value.trim() : currentArtist;
            var corrected = correctedInput.value.trim();
            var preserveLabels = preserveInput ? preserveInput.value.trim() : '';
            if (preserveInput) {
                preserveInput.disabled = scopeInput.value !== 'Station';
            }
            if (!corrected) {
                preview.textContent = 'Enter the corrected song title.';
                saveButton.disabled = true;
                return;
            }
            if (scopeInput.value === 'Station') {
                if (correctedArtist !== currentArtist) {
                    preview.textContent = 'Artist changes apply to This song only. Switch the correction scope to This song only to save an artist correction.';
                    saveButton.disabled = true;
                    return;
                }
                var inferred = inferStationCleanup(original, corrected, preserveLabels);
                preview.textContent = inferred.ok
                    ? 'Station rule preview: ' + inferred.description + (preserveLabels ? ' Labels to preserve: ' + preserveLabels + '.' : '')
                    : inferred.message;
                saveButton.disabled = historyActionInProgress || !inferred.ok;
            } else {
                var artistChanged = correctedArtist !== currentArtist;
                var titleChanged = corrected !== current;
                preview.textContent = !artistChanged && !titleChanged
                    ? 'No artist or title change has been made yet.'
                    : 'Save this exact artist/title correction for this station and incoming title; future exact matches will use it.';
                saveButton.disabled = historyActionInProgress || (!artistChanged && !titleChanged);
            }
        }

        function closeHistoryEditor(id) {
            var scrollSnapshot = captureRadioMetaScrollPosition();
            var targetId = id || activeHistoryEditId;
            var editorRow = findHistoryEditorRow(targetId);
            if (editorRow) closeRadioMetaDialogs('history-edit');
            if (!id || activeHistoryEditId === id) activeHistoryEditId = '';
            restoreRadioMetaScrollPosition(scrollSnapshot);
        }

        function openHistoryEditor(id) {
            if (historyActionInProgress || !id) return;
            var scrollSnapshot = captureRadioMetaScrollPosition();
            if (activeHistoryEditId === id) {
                closeHistoryEditor(id);
                return;
            }
            if (activeHistoryEditId) closeHistoryEditor(activeHistoryEditId);

            var item = findHistoryItem(id);
            var row = Array.from(view.querySelectorAll('[data-history-row-id]')).find(function (candidate) {
                return candidate.getAttribute('data-history-row-id') === String(id);
            });
            if (!item || !row || !row.parentNode) return;

            var currentTitle = String(getValue(item, 'SongTitle', 'songTitle') || '');
            var currentArtist = String(getValue(item, 'Artist', 'artist') || '');
            var originalTitle = String(getValue(item, 'OriginalSongTitle', 'originalSongTitle') || currentTitle);
            if (!originalTitle) originalTitle = currentTitle;
            var editorRow = document.createElement('div');
            editorRow.className = 'radioMetaDialogForm radio-history-edit-row';
            editorRow.setAttribute('data-history-editor-for', id);
            editorRow.setAttribute('data-original-title', originalTitle);
            editorRow.setAttribute('data-current-title', currentTitle);
            editorRow.setAttribute('data-current-artist', currentArtist);
            var editor = document.createElement('div');
            editor.className = 'radio-history-inline-editor';

            var fields = document.createElement('div');
            fields.className = 'radio-history-edit-fields';
            var artistField = document.createElement('div');
            artistField.className = 'radio-history-edit-field';
            var artistFound = addText(artistField, 'radio-history-edit-found-value', 'Artist found: ' + (currentArtist || '(empty)'), 'div');
            artistFound.style.cssText = 'font-size:0.85em;opacity:0.75;overflow-wrap:anywhere;margin-bottom:2px;';
            var artistFieldParts = makeRadioMetaField('Corrected artist', 'text', 300, currentArtist);
            var artistLabel = artistFieldParts.container;
            var artistInput = artistFieldParts.input;
            artistInput.setAttribute('data-history-edit-artist', 'true');
            artistField.appendChild(artistLabel);
            fields.appendChild(artistField);

            var correctedField = document.createElement('div');
            correctedField.className = 'radio-history-edit-field';
            var titleFound = addText(correctedField, 'radio-history-edit-found-value', 'Title found: ' + originalTitle, 'div');
            titleFound.style.cssText = 'font-size:0.85em;opacity:0.75;overflow-wrap:anywhere;margin-bottom:2px;';
            var correctedFieldParts = makeRadioMetaField('Corrected song title', 'text', 300, currentTitle);
            var correctedLabel = correctedFieldParts.container;
            var correctedInput = correctedFieldParts.input;
            correctedInput.setAttribute('data-history-edit-corrected', 'true');
            correctedField.appendChild(correctedLabel);
            fields.appendChild(correctedField);
            editor.appendChild(fields);

            addText(editor, '', 'Apply correction to:', 'strong');
            var scope = document.createElement('div');
            scope.className = 'radio-history-edit-scope radioMetaEditScope';
            [
                { value: 'SongOnly', label: 'This song only', checked: true },
                { value: 'Station', label: 'Entire station', checked: false }
            ].forEach(function (option) {
                var label = document.createElement('label');
                var radio = document.createElement('input');
                radio.type = 'radio';
                radio.name = 'radioHistoryEditScope';
                radio.value = option.value;
                radio.checked = option.checked;
                radio.addEventListener('change', function () { updateHistoryEditPreview(editorRow); });
                label.appendChild(radio);
                label.appendChild(document.createTextNode(option.label));
                scope.appendChild(label);
            });
            editor.appendChild(scope);

            var preserveField = document.createElement('div');
            preserveField.className = 'radio-history-edit-preserve';
            var preserveFieldParts = makeRadioMetaField('Extra labels to keep (Entire station only)', 'text', 500, getPreserveLabelsForStation(String(getValue(item, 'StationName', 'stationName') || '')));
            var preserveLabel = preserveFieldParts.container;
            var preserveInput = preserveFieldParts.input;
            preserveInput.setAttribute('data-history-edit-preserve', 'true');
            preserveField.appendChild(preserveLabel);
            addText(preserveField, 'fieldDescription radio-history-edit-preserve-help', 'Common labels are already preserved. Add extra labels separated by commas or semicolons. Used only for Entire station.', 'div');
            editor.appendChild(preserveField);

            var preview = document.createElement('div');
            preview.className = 'radio-history-edit-preview';
            preview.setAttribute('role', 'status');
            preview.setAttribute('aria-live', 'polite');
            editor.appendChild(preview);

            var buttons = document.createElement('div');
            buttons.className = 'radio-history-edit-actions radioMetaDialogButtons';
            buttons.style.cssText = 'display:flex;gap:.5em;flex-wrap:wrap;';
            var cancel = document.createElement('button');
            cancel.type = 'button';
            cancel.className = 'emby-button raised radio-history-edit-cancel';
            cancel.setAttribute('data-history-edit-cancel-id', id);
            cancel.textContent = 'Cancel';
            var save = document.createElement('button');
            save.type = 'button';
            save.className = 'emby-button raised button-submit radio-history-edit-save';
            save.setAttribute('data-history-edit-save-id', id);
            save.textContent = 'Save correction';
            buttons.appendChild(cancel);
            buttons.appendChild(save);
            editor.appendChild(buttons);
            editorRow.appendChild(editor);
            activeHistoryEditId = String(id);
            openRadioMetaDialog({
                key: 'history-edit',
                title: 'Edit title',
                content: editorRow,
                onClose: function () { if (activeHistoryEditId === String(id)) activeHistoryEditId = ''; }
            });
            artistInput.addEventListener('input', function () { updateHistoryEditPreview(editorRow); });
            correctedInput.addEventListener('input', function () { updateHistoryEditPreview(editorRow); });
            preserveInput.addEventListener('input', function () { updateHistoryEditPreview(editorRow); });
            updateHistoryEditPreview(editorRow);
            focusRadioMetaWithoutScrolling(correctedInput, true);
            restoreRadioMetaScrollPosition(scrollSnapshot);
        }

        function saveHistoryTitleCorrection(id) {
            if (historyActionInProgress || !id) return;
            var scrollSnapshot = captureRadioMetaScrollPosition();
            var editorRow = findHistoryEditorRow(id);
            if (!editorRow) return;
            var artistInput = editorRow.querySelector('[data-history-edit-artist]');
            var correctedInput = editorRow.querySelector('[data-history-edit-corrected]');
            var scopeInput = editorRow.querySelector('input[name="radioHistoryEditScope"]:checked');
            var preserveInput = editorRow.querySelector('[data-history-edit-preserve]');
            var status = radioMetaById('radioStatus');
            var correctedArtist = artistInput ? artistInput.value.trim() : '';
            var correctedTitle = correctedInput ? correctedInput.value.trim() : '';
            var preserveLabels = preserveInput ? preserveInput.value.trim() : '';
            var scope = scopeInput ? scopeInput.value : 'SongOnly';
            var item = findHistoryItem(id);
            if (!item) {
                if (status) status.textContent = 'History entry not found. Refresh the history and try again.';
                return;
            }
            var currentArtist = String(getValue(item, 'Artist', 'artist') || '');
            if (!correctedArtist && currentArtist && scope !== 'Station') {
                if (status) status.textContent = 'Enter the corrected artist (or restore the existing artist).';
                if (artistInput) artistInput.focus();
                return;
            }
            if (scope === 'Station' && correctedArtist !== currentArtist) {
                if (status) status.textContent = 'Artist corrections apply to This song only. Switch the correction scope to This song only.';
                if (artistInput) artistInput.focus();
                return;
            }
            if (!correctedTitle) {
                if (status) status.textContent = 'Enter a corrected title before saving.';
                if (correctedInput) correctedInput.focus();
                return;
            }
            if (scope === 'Station') {
                var inferred = inferStationCleanup(
                    String(getValue(item, 'OriginalSongTitle', 'originalSongTitle') || getValue(item, 'SongTitle', 'songTitle') || ''),
                    correctedTitle,
                    preserveLabels);
                if (!inferred.ok) {
                    updateHistoryEditPreview(editorRow);
                    return;
                }
            }

            historyActionInProgress = true;
            setHistoryButtonsDisabled(true);
            var saveButton = editorRow.querySelector('.radio-history-edit-save');
            var cancelButton = editorRow.querySelector('.radio-history-edit-cancel');
            if (saveButton) saveButton.disabled = true;
            if (cancelButton) cancelButton.disabled = true;
            if (status) status.textContent = 'Saving corrected artist and title...';

            ApiClient.ajax({
                type: 'POST',
                url: ApiClient.getUrl('RadioMeta/History/Edit'),
                data: JSON.stringify({ Id: id, CorrectedArtist: scope === 'Station' ? '' : correctedArtist, CorrectedTitle: correctedTitle, Scope: scope, PreserveLabels: preserveLabels }),
                contentType: 'application/json',
                dataType: 'json'
            }).then(radioMetaReadJson).then(function (data) {
                var error = getValue(data, 'Error', 'error');
                if (error) throw new Error(error);

                item.SongTitle = correctedTitle;
                if (scope !== 'Station' && correctedArtist) item.Artist = correctedArtist;
                var historyRow = Array.from(view.querySelectorAll('[data-history-row-id]')).find(function (row) {
                    return row.getAttribute('data-history-row-id') === String(id);
                });
                var songCell = historyRow && historyRow.querySelector('.radio-history-song');
                var artistCell = historyRow && historyRow.querySelector('.radio-history-artist');
                if (songCell) songCell.textContent = correctedTitle;
                if (artistCell) artistCell.textContent = item.Artist || '—';
                closeHistoryEditor(String(id));
                if (status) status.textContent = getValue(data, 'Message', 'message') || 'Artist/title correction saved.';
                if (scope === 'Station') {
                    loadTitleCleanupRules();
                } else {
                    loadTitleCorrections();
                }
            }).catch(function (error) {
                var message = error && error.message ? error.message : String(error);
                if (status) status.textContent = 'Unable to save artist/title correction: ' + message;
                console.error('Radio Meta history artist/title correction:', error);
            }).finally(function () {
                historyActionInProgress = false;
                setHistoryButtonsDisabled(false);
                if (activeHistoryEditId) {
                    var activeEditor = findHistoryEditorRow(activeHistoryEditId);
                    if (activeEditor) updateHistoryEditPreview(activeEditor);
                }
                restoreRadioMetaScrollPosition(scrollSnapshot);
            });
        }

        function getModeStation(rule) {
            return String(getValue(rule, 'StationName', 'stationName') || '').trim();
        }

        function getStationMode(rule) {
            var mode = String(getValue(rule, 'Mode', 'mode') || 'Automatic').trim().toLowerCase();
            if (mode === 'stationonly') return 'StationOnly';
            if (mode === 'stationdelay') return 'StationDelay';
            if (mode === 'carplay') return 'Carplay';
            return 'Automatic';
        }

        function getStationModeDelaySeconds(rule) {
            var value = Number(getValue(rule, 'MetadataDelaySeconds', 'metadataDelaySeconds'));
            return Number.isFinite(value) ? Math.max(0, Math.min(60, Math.floor(value))) : 0;
        }

        function getStationModeTargetDevice(rule) {
            return String(getValue(rule, 'MetadataDelayDeviceName', 'metadataDelayDeviceName') || '').trim();
        }

        function renderStationModeRules() {
            var container = radioMetaById('radioStationModeRules');
            if (!container) {
                return;
            }

            container.replaceChildren();
            var rules = stationModeRules.slice().sort(function (a, b) {
                return getModeStation(a).localeCompare(getModeStation(b));
            });

            if (!rules.length) {
                addText(container, 'fieldDescription radio-ignore-empty',
                    'No station/device rules saved. Unmatched playback uses Automatic mode with no metadata delay.');
                return;
            }

            rules.forEach(function (rule) {
                var station = getModeStation(rule);
                var mode = getStationMode(rule);
                var delaySeconds = getStationModeDelaySeconds(rule);
                var targetDevice = getStationModeTargetDevice(rule);
                var row = document.createElement('div');
                row.className = 'listItem listItem-border radio-station-mode-row';

                var details = document.createElement('div');
                details.className = 'listItemBody two-line radio-station-mode-details';
                addText(details, 'listItemBodyText radio-station-mode-name', station);
                var modeDescription = mode === 'StationOnly'
                    ? 'Disable metadata — no track metadata lookups are performed.'
                    : mode === 'StationDelay'
                        ? 'Station delay — shows the first valid current song immediately on entry, then delays later song/artist changes.'
                        : mode === 'Carplay'
                            ? 'Carplay — existing device behavior; clears old song metadata on station changes.'
                            : 'Automatic — uses normal track metadata lookups.';
                var delayDescription = mode === 'StationOnly'
                    ? (delaySeconds > 0
                        ? 'Configured delay is ignored because metadata lookups are disabled.'
                        : 'Metadata lookups and delay are disabled.')
                    : delaySeconds === 0
                        ? 'Metadata delay: off.'
                        : 'Metadata delay: ' + delaySeconds + ' second(s). A changed candidate restarts the timer.';
                var legacyTargetDescription = targetDevice
                    ? ' Existing station rule is limited to ' + targetDevice + '.'
                    : '';
                addText(details, 'listItemBodyText listItemBodyText-secondary secondaryText radio-station-mode-description', modeDescription + ' ' + delayDescription + legacyTargetDescription);
                row.appendChild(details);

                var edit = document.createElement('button');
                edit.type = 'button';
                edit.className = 'radio-station-mode-edit';
                edit.setAttribute('data-station-mode-edit', station);
                edit.setAttribute('aria-label', 'Edit setting for ' + station);
                edit.title = 'Edit';
                edit.disabled = stationModeSaveInProgress;
                makePencilIcon(edit);
                row.appendChild(edit);

                var remove = document.createElement('button');
                remove.type = 'button';
                remove.className = 'radio-station-mode-remove';
                makeTrashIcon(remove);
                remove.title = 'Remove';
                remove.setAttribute('data-station-mode-remove', station);
                remove.setAttribute('aria-label', 'Remove metadata mode rule for ' + station);
                remove.disabled = stationModeSaveInProgress;
                row.appendChild(remove);
                container.appendChild(row);
            });
        }

        function loadStationModes() {
            var status = radioMetaById('radioStationModeStatus');
            if (!status || stationModeRequestInProgress) {
                return;
            }

            stationModeRequestInProgress = true;
            status.textContent = 'Loading station/device metadata settings...';

            ApiClient.getJSON(ApiClient.getUrl('RadioMeta/StationModes'))
                .then(function (data) {
                    var error = getValue(data, 'Error', 'error');
                    if (error) {
                        status.textContent = error;
                        return;
                    }

                    stationModeRules = getValue(data, 'Rules', 'rules') || [];
                    renderStationModeRules();
                    status.textContent = stationModeRules.length
                        ? stationModeRules.length + ' saved station/device rule(s). Unmatched playback uses Automatic mode with no metadata delay.'
                        : 'No saved station/device rules. Unmatched playback uses Automatic mode with no metadata delay by default.';
                })
                .catch(function (error) {
                    status.textContent = 'Unable to load station/device metadata settings: ' +
                        (error && error.message ? error.message : String(error));
                    console.error('Radio Meta station metadata settings:', error);
                })
                .finally(function () {
                    stationModeRequestInProgress = false;
                });
        }

        // Opens the station/device setting dialog, filled in for an existing
        // setting when a name is given.
        function openStationModeDialog(stationName) {
            var input = radioMetaById('radioStationModeName');
            var modeSelect = radioMetaById('radioStationModeValue');
            var delaySelect = radioMetaById('radioStationModeDelay');
            var name = String(stationName || '');
            var existing = name ? stationModeRules.find(function (rule) {
                return getModeStation(rule).toLowerCase() === name.toLowerCase();
            }) : null;
            if (input) input.value = existing ? getModeStation(existing) : '';
            if (modeSelect) modeSelect.value = existing ? getStationMode(existing) : 'Automatic';
            if (delaySelect) delaySelect.value = existing ? String(getStationModeDelaySeconds(existing)) : '0';
            openRadioMetaFormDialog('radioStationModeForm', existing ? 'Edit setting' : 'Station or device setting');
            if (input) focusRadioMetaWithoutScrolling(input, false);
        }

        function saveStationModeRules(nextRules, station, mode, delaySeconds, targetDevice, successMessage, clearStationInput) {
            var status = radioMetaById('radioStationModeStatus');
            var addButton = radioMetaById('radioStationModeAdd');
            if (!status || stationModeSaveInProgress) {
                return;
            }

            var previousRules = stationModeRules;
            stationModeRules = nextRules;
            stationModeSaveInProgress = true;
            if (addButton) {
                addButton.disabled = true;
            }
            renderStationModeRules();
            status.textContent = 'Saving metadata rule for ' + station + '...';

            ApiClient.ajax({
                type: 'POST',
                url: ApiClient.getUrl('RadioMeta/StationModes'),
                data: JSON.stringify({ Rules: nextRules }),
                contentType: 'application/json',
                dataType: 'json'
            }).then(radioMetaReadJson).then(function (data) {
                var error = getValue(data, 'Error', 'error');
                if (error) {
                    stationModeRules = previousRules;
                    status.textContent = error;
                    return;
                }

                stationModeRules = getValue(data, 'Rules', 'rules') || nextRules;
                renderStationModeRules();
                closeRadioMetaDialogs('radioStationModeForm');
                var savedMessage = successMessage || (mode === 'StationOnly'
                    ? 'Metadata disabled for ' + station + '. Track metadata lookups are skipped.'
                    : mode === 'StationDelay'
                        ? 'Station delay saved for ' + station + '. The first valid current song is immediate; later changes use the configured delay.'
                        : mode === 'Carplay'
                            ? 'Carplay saved for ' + station + '. Existing Carplay transition behavior is unchanged; the selected delay controls updated song metadata.'
                            : 'Automatic saved for ' + station + '. Normal metadata lookup is enabled.');
                status.textContent = savedMessage +
                    (mode === 'StationOnly'
                        ? ' The delay value is ignored while metadata lookup is disabled.'
                        : delaySeconds > 0
                            ? ' Metadata delay: ' + delaySeconds + ' second(s). The identifier is matched against station titles and Emby device names.'
                            : ' Metadata delay is off.');
                if (clearStationInput) {
                    var input = radioMetaById('radioStationModeName');
                    var modeSelect = radioMetaById('radioStationModeValue');
                    var delaySelect = radioMetaById('radioStationModeDelay');
                    if (input) {
                        input.value = '';
                    }
                    if (modeSelect) modeSelect.value = 'Automatic';
                    if (delaySelect) delaySelect.value = '0';
                }
            }).catch(function (error) {
                stationModeRules = previousRules;
                renderStationModeRules();
                status.textContent = 'Unable to save station metadata settings: ' +
                    (error && error.message ? error.message : String(error));
                console.error('Radio Meta station metadata save:', error);
            }).finally(function () {
                stationModeSaveInProgress = false;
                if (addButton) {
                    addButton.disabled = false;
                }
                renderStationModeRules();
            });
        }

        function addStationModeRule() {
            var input = radioMetaById('radioStationModeName');
            var modeSelect = radioMetaById('radioStationModeValue');
            var delaySelect = radioMetaById('radioStationModeDelay');
            var status = radioMetaById('radioStationModeStatus');
            if (!input || !modeSelect || !delaySelect || !status) {
                return;
            }

            var station = input.value.trim();
            var mode = modeSelect.value === 'StationOnly' ? 'StationOnly' : (modeSelect.value === 'StationDelay' ? 'StationDelay' : (modeSelect.value === 'Carplay' ? 'Carplay' : 'Automatic'));
            // Number field (1.3.165): whole seconds 0-60; blank counts as off.
            // A number field reads as empty when the browser can't parse what was
            // typed ("5s", "-"), so that is refused too instead of saved as off.
            var delayText = String(delaySelect.value || '').trim();
            var delayUnreadable = !!(delaySelect.validity && delaySelect.validity.badInput);
            var delaySeconds = delayText.length ? Number(delayText) : 0;
            if (delayUnreadable || (delayText.length && !/^\d+$/.test(delayText)) ||
                !Number.isFinite(delaySeconds) || delaySeconds < 0 || delaySeconds > 60) {
                status.textContent = 'Delay for song changes must be a whole number of seconds from 0 to 60.';
                delaySelect.focus();
                return;
            }
            var existingTargetDevice = stationModeRules.find(function (rule) {
                return getModeStation(rule).toLowerCase() === station.toLowerCase();
            });
            // Preserve the optional target device from older saved rules until that rule is removed.
            var targetDevice = existingTargetDevice ? getStationModeTargetDevice(existingTargetDevice) : '';
            if (!station) {
                status.textContent = 'Enter a .strm station title or an exact Emby device name.';
                input.focus();
                return;
            }

            var existing = stationModeRules.find(function (rule) {
                return getModeStation(rule).toLowerCase() === station.toLowerCase();
            });
            if (existing && getStationMode(existing) === mode &&
                getStationModeDelaySeconds(existing) === delaySeconds &&
                getStationModeTargetDevice(existing).toLowerCase() === targetDevice.toLowerCase()) {
                status.textContent = 'That station/device rule already has these settings saved.';
                return;
            }
            if (!existing && stationModeRules.length >= 100) {
                status.textContent = 'You have reached the limit of 100 station/device rules.';
                return;
            }

            var nextRules = stationModeRules.filter(function (rule) {
                return getModeStation(rule).toLowerCase() !== station.toLowerCase();
            });
            nextRules.push({
                StationName: station,
                Mode: mode,
                MetadataDelaySeconds: delaySeconds,
                MetadataDelayDeviceName: targetDevice
            });
            saveStationModeRules(nextRules, station, mode, delaySeconds, targetDevice,
                'Station/device rule saved to the plugin XML.', true);
        }

        function removeStationModeRule(station) {
            if (stationModeSaveInProgress) {
                return;
            }
            var normalizedStation = String(station || '').trim();
            var nextRules = stationModeRules.filter(function (rule) {
                return getModeStation(rule).toLowerCase() !== normalizedStation.toLowerCase();
            });
            if (nextRules.length === stationModeRules.length) {
                return;
            }
            var removed = stationModeRules.find(function (rule) {
                return getModeStation(rule).toLowerCase() === normalizedStation.toLowerCase();
            });
            var modeLabels = { Automatic: 'Automatic', StationDelay: 'Station delay', StationOnly: 'Off (station name only)', Carplay: 'CarPlay' };
            var delay = removed ? getStationModeDelaySeconds(removed) : 0;
            var summary = removed
                ? (modeLabels[getStationMode(removed)] || getStationMode(removed)) + (delay > 0 ? ', ' + delay + ' second delay' : ', no delay')
                : '';
            radioMetaConfirm('Remove the setting for "' + normalizedStation + '"' + (summary ? ' (' + summary + ')' : '') + '? ' +
                'Playback there goes back to Automatic unless another setting applies.', 'Remove setting').then(function (confirmed) {
                if (!confirmed) return;
                saveStationModeRules(nextRules, normalizedStation, 'Automatic', 0, '',
                    'Saved rule removed. Matching playback uses Automatic mode with no metadata delay unless another rule applies.', false);
            });
        }

        function getRulePhrase(rule) {
            return String(getValue(rule, 'Phrase', 'phrase') || '').trim();
        }

        function getRuleStation(rule) {
            return String(getValue(rule, 'StationName', 'stationName') || '').trim();
        }

        function renderIgnoreRules() {
            var container = radioMetaById('radioIgnoreRules');
            if (!container) {
                return;
            }

            container.replaceChildren();

            if (!ignoreRules.length) {
                addText(container, 'fieldDescription radio-ignore-empty', 'No ignored phrases configured.');
                return;
            }

            ignoreRules.forEach(function (rule, index) {
                var phrase = getRulePhrase(rule);
                var station = getRuleStation(rule);
                var row = document.createElement('div');
                row.className = 'listItem listItem-border radio-ignore-rule';

                var text = document.createElement('div');
                text.className = 'listItemBody two-line radio-ignore-rule-text';
                addText(text, 'listItemBodyText radio-ignore-rule-phrase', phrase);
                addText(
                    text,
                    'listItemBodyText listItemBodyText-secondary secondaryText radio-ignore-rule-scope',
                    station ? 'Station: ' + station : 'Applies to all stations'
                );
                row.appendChild(text);

                var remove = document.createElement('button');
                remove.type = 'button';
                remove.className = 'radio-ignore-remove';
                makeTrashIcon(remove);
                remove.title = 'Remove';
                remove.setAttribute('data-ignore-index', String(index));
                remove.setAttribute('aria-label', 'Remove ignore phrase ' + phrase);
                row.appendChild(remove);
                container.appendChild(row);
            });
        }

        function loadIgnorePhrases() {
            var status = radioMetaById('radioIgnoreStatus');
            if (!status || ignoreRequestInProgress) {
                return;
            }

            ignoreRequestInProgress = true;
            status.textContent = 'Loading ignore phrase settings...';

            ApiClient.getJSON(ApiClient.getUrl('RadioMeta/IgnorePhrases'))
                .then(function (data) {
                    var error = getValue(data, 'Error', 'error');
                    if (error) {
                        status.textContent = error;
                        return;
                    }

                    ignoreRules = getValue(data, 'Rules', 'rules') || [];
                    renderIgnoreRules();
                    status.textContent = ignoreRules.length
                        ? ignoreRules.length + ' ignore phrase rule(s) configured.'
                        : 'No ignore phrase rules configured.';
                })
                .catch(function (error) {
                    status.textContent = 'Unable to load ignore phrase settings: ' +
                        (error && error.message ? error.message : String(error));
                    console.error('Radio Meta ignore phrases:', error);
                })
                .finally(function () {
                    ignoreRequestInProgress = false;
                });
        }

        function saveIgnoreRules(nextRules, successMessage, clearInputs) {
            var status = radioMetaById('radioIgnoreStatus');
            var addButton = radioMetaById('radioIgnoreAdd');
            if (!status || ignoreSaveInProgress) {
                return;
            }

            ignoreSaveInProgress = true;
            if (addButton) {
                addButton.disabled = true;
            }
            view.querySelectorAll('.radio-ignore-remove').forEach(function (button) {
                button.disabled = true;
            });
            status.textContent = 'Saving ignore phrase settings...';

            ApiClient.ajax({
                type: 'POST',
                url: ApiClient.getUrl('RadioMeta/IgnorePhrases'),
                data: JSON.stringify({ Rules: nextRules }),
                contentType: 'application/json',
                dataType: 'json'
            }).then(radioMetaReadJson).then(function (data) {
                var error = getValue(data, 'Error', 'error');
                if (error) {
                    status.textContent = error;
                    return;
                }

                ignoreRules = getValue(data, 'Rules', 'rules') || nextRules;
                renderIgnoreRules();
                closeRadioMetaDialogs('radioIgnoreForm');
                status.textContent = successMessage ||
                    getValue(data, 'Message', 'message') || 'Ignore phrase settings saved.';

                if (clearInputs) {
                    var phraseInput = radioMetaById('radioIgnorePhrase');
                    var stationInput = radioMetaById('radioIgnoreStation');
                    if (phraseInput) {
                        phraseInput.value = '';
                    }
                    if (stationInput) {
                        stationInput.value = '';
                    }
                }
            }).catch(function (error) {
                status.textContent = 'Unable to save ignore phrase settings: ' +
                    (error && error.message ? error.message : String(error));
                console.error('Radio Meta ignore phrase save:', error);
            }).finally(function () {
                ignoreSaveInProgress = false;
                if (addButton) {
                    addButton.disabled = false;
                }
                view.querySelectorAll('.radio-ignore-remove').forEach(function (button) {
                    button.disabled = false;
                });
            });
        }

        function addIgnorePhrase() {
            var phraseInput = radioMetaById('radioIgnorePhrase');
            var stationInput = radioMetaById('radioIgnoreStation');
            var status = radioMetaById('radioIgnoreStatus');
            if (!phraseInput || !stationInput || !status) {
                return;
            }

            var phrase = phraseInput.value.trim();
            var stationName = stationInput.value.trim();
            if (!phrase) {
                status.textContent = 'Enter a phrase before adding a rule.';
                phraseInput.focus();
                return;
            }

            var duplicate = ignoreRules.some(function (rule) {
                return getRulePhrase(rule).toLowerCase() === phrase.toLowerCase() &&
                    getRuleStation(rule).toLowerCase() === stationName.toLowerCase();
            });
            if (duplicate) {
                status.textContent = 'That phrase rule already exists for the selected station scope.';
                return;
            }

            if (ignoreRules.length >= 100) {
                status.textContent = 'You have reached the limit of 100 ignore phrase rules.';
                return;
            }

            saveIgnoreRules(ignoreRules.concat([{
                StationName: stationName,
                Phrase: phrase
            }]), 'Ignore phrase added and saved.', true);
        }

        function getCleanupStation(rule) {
            return String(getValue(rule, 'StationName', 'stationName') || '').trim();
        }

        function getCleanupType(rule) {
            var type = String(getValue(rule, 'RuleType', 'ruleType') || 'TrailingBracketCode4').trim();
            var lower = type.toLowerCase();
            if (lower === 'exactsuffix') return 'ExactSuffix';
            if (lower === 'trailingsquarebracketany') return 'TrailingSquareBracketAny';
            if (lower === 'trailingparenthesisany') return 'TrailingParenthesisAny';
            return 'TrailingBracketCode4';
        }

        function getCleanupSuffix(rule) {
            return String(getValue(rule, 'Suffix', 'suffix') || '').trim();
        }

        function getCleanupPreserveLabels(rule) {
            return String(getValue(rule, 'PreserveLabels', 'preserveLabels') || '').trim();
        }

        function updateSavedTitleFixesStatus(message) {
            var status = radioMetaById('radioTitleFixesStatus');
            if (!status) return;
            if (message) {
                status.textContent = message;
                return;
            }
            if (!titleCorrectionsLoaded || !titleCleanupRulesLoaded) {
                status.textContent = 'Loading saved title fixes...';
                return;
            }
            var exactCount = titleCorrections.length;
            var cleanupCount = titleCleanupRules.length;
            if (exactCount === 0 && cleanupCount === 0) {
                status.textContent = 'No saved title fixes configured yet.';
            } else {
                status.textContent = exactCount + ' exact song correction(s) and ' + cleanupCount + ' reusable cleanup rule(s) saved.';
            }
        }

        function renderSavedTitleFixes() {
            var container = radioMetaById('radioTitleFixes');
            if (!container) return;
            container.replaceChildren();

            // The status line above the list is the single empty-state message.
            // Keep the list itself empty so we don't show duplicate empty notices.
            if (!titleCorrections.length && !titleCleanupRules.length) return;

            titleCorrections.forEach(function (correction, index) {
                var row = document.createElement('div');
                row.className = 'listItem listItem-border radio-title-correction';
                var details = document.createElement('div');
                details.className = 'listItemBody two-line radio-title-correction-text';
                addText(details, 'listItemBodyText radio-title-cleanup-rule-name', 'This song only · ' + (getValue(correction, 'StationName', 'stationName') || 'Unknown station'));
                addText(details, 'listItemBodyText listItemBodyText-secondary secondaryText radio-title-correction-scope',
                    String(getValue(correction, 'OriginalTitle', 'originalTitle') || '') + '  →  ' +
                    String(getValue(correction, 'CorrectedTitle', 'correctedTitle') || ''));
                row.appendChild(details);
                var remove = document.createElement('button');
                remove.type = 'button';
                remove.className = 'radio-title-correction-remove';
                makeTrashIcon(remove);
                remove.title = 'Remove';
                remove.setAttribute('data-title-correction-index', String(index));
                remove.setAttribute('aria-label', 'Remove exact title correction ' + (index + 1));
                row.appendChild(remove);
                container.appendChild(row);
            });

            titleCleanupRules.forEach(function (rule, index) {
                var station = getCleanupStation(rule);
                var type = getCleanupType(rule);
                var suffix = getCleanupSuffix(rule);
                var preserve = getCleanupPreserveLabels(rule);
                var ruleLabel = type === 'ExactSuffix'
                    ? 'Remove exact suffix: ' + suffix
                    : type === 'TrailingSquareBracketAny'
                        ? 'Remove trailing [bracketed] suffix'
                        : type === 'TrailingParenthesisAny'
                            ? 'Remove trailing (parenthetical) suffix'
                            : 'Remove trailing 4-character bracket code';
                var row = document.createElement('div');
                row.className = 'listItem listItem-border radio-title-cleanup-rule';
                var details = document.createElement('div');
                details.className = 'listItemBody two-line radio-title-cleanup-rule-text';
                addText(details, 'listItemBodyText radio-title-cleanup-rule-name', (station || 'All stations') + ' · ' + ruleLabel);
                var detailText = [];
                if (preserve && type !== 'ExactSuffix') detailText.push('Additional labels to preserve: ' + preserve);
                addText(details, 'listItemBodyText listItemBodyText-secondary secondaryText radio-title-cleanup-rule-scope', detailText.join(' · '));
                row.appendChild(details);
                var remove = document.createElement('button');
                remove.type = 'button';
                remove.className = 'radio-title-cleanup-remove';
                makeTrashIcon(remove);
                remove.title = 'Remove';
                remove.setAttribute('data-title-cleanup-index', String(index));
                remove.setAttribute('aria-label', 'Remove saved title cleanup rule ' + (index + 1));
                row.appendChild(remove);
                container.appendChild(row);
            });
        }

        function loadTitleCorrections() {
            if (titleCorrectionsRequestInProgress) return;
            titleCorrectionsRequestInProgress = true;
            ApiClient.getJSON(ApiClient.getUrl('RadioMeta/TitleCorrections'))
                .then(function (data) {
                    var error = getValue(data, 'Error', 'error');
                    if (error) throw new Error(error);
                    titleCorrections = getValue(data, 'Corrections', 'corrections') || [];
                    titleCorrectionsLoaded = true;
                    renderSavedTitleFixes();
                    updateSavedTitleFixesStatus();
                })
                .catch(function (error) {
                    titleCorrectionsLoaded = true;
                    updateSavedTitleFixesStatus('Unable to load exact title corrections: ' + (error && error.message ? error.message : String(error)));
                    console.error('Radio Meta title correction load:', error);
                })
                .finally(function () { titleCorrectionsRequestInProgress = false; });
        }

        function saveTitleCorrections(nextCorrections) {
            var status = radioMetaById('radioTitleFixesStatus');
            if (!status || titleCorrectionsSaveInProgress) return;
            var previous = titleCorrections;
            titleCorrectionsSaveInProgress = true;
            view.querySelectorAll('.radio-title-correction-remove').forEach(function (button) { button.disabled = true; });
            status.textContent = 'Saving exact title corrections to the plugin XML...';
            ApiClient.ajax({
                type: 'POST',
                url: ApiClient.getUrl('RadioMeta/TitleCorrections'),
                data: JSON.stringify({ Corrections: nextCorrections }),
                contentType: 'application/json',
                dataType: 'json'
            }).then(radioMetaReadJson).then(function (data) {
                var error = getValue(data, 'Error', 'error');
                if (error) throw new Error(error);
                titleCorrections = getValue(data, 'Corrections', 'corrections') || nextCorrections;
                renderSavedTitleFixes();
                updateSavedTitleFixesStatus(getValue(data, 'Message', 'message') || 'Exact title corrections saved.');
            }).catch(function (error) {
                titleCorrections = previous;
                renderSavedTitleFixes();
                updateSavedTitleFixesStatus('Unable to save exact title corrections: ' + (error && error.message ? error.message : String(error)));
                console.error('Radio Meta exact title correction save:', error);
            }).finally(function () {
                titleCorrectionsSaveInProgress = false;
                view.querySelectorAll('.radio-title-correction-remove').forEach(function (button) { button.disabled = false; });
            });
        }

        function loadTitleCleanupRules() {
            if (titleCleanupRequestInProgress) return;
            titleCleanupRequestInProgress = true;
            ApiClient.getJSON(ApiClient.getUrl('RadioMeta/TitleCleanup'))
                .then(function (data) {
                    var error = getValue(data, 'Error', 'error');
                    if (error) throw new Error(error);
                    titleCleanupRules = getValue(data, 'Rules', 'rules') || [];
                    titleCleanupRulesLoaded = true;
                    renderSavedTitleFixes();
                    updateSavedTitleFixesStatus();
                })
                .catch(function (error) {
                    titleCleanupRulesLoaded = true;
                    updateSavedTitleFixesStatus('Unable to load reusable title cleanup rules: ' + (error && error.message ? error.message : String(error)));
                    console.error('Radio Meta title cleanup load:', error);
                })
                .finally(function () { titleCleanupRequestInProgress = false; });
        }

        function saveTitleCleanupRules(nextRules, successMessage) {
            var status = radioMetaById('radioTitleFixesStatus');
            if (!status || titleCleanupSaveInProgress) return;
            var previousRules = titleCleanupRules;
            titleCleanupSaveInProgress = true;
            view.querySelectorAll('.radio-title-cleanup-remove').forEach(function (button) { button.disabled = true; });
            status.textContent = 'Saving reusable title cleanup rules to the plugin XML...';

            ApiClient.ajax({
                type: 'POST',
                url: ApiClient.getUrl('RadioMeta/TitleCleanup'),
                data: JSON.stringify({ Rules: nextRules }),
                contentType: 'application/json',
                dataType: 'json'
            }).then(radioMetaReadJson).then(function (data) {
                var error = getValue(data, 'Error', 'error');
                if (error) throw new Error(error);
                titleCleanupRules = getValue(data, 'Rules', 'rules') || nextRules;
                renderSavedTitleFixes();
                updateSavedTitleFixesStatus(successMessage || getValue(data, 'Message', 'message') || 'Title cleanup rules saved.');
            }).catch(function (error) {
                titleCleanupRules = previousRules;
                renderSavedTitleFixes();
                updateSavedTitleFixesStatus('Unable to save title cleanup rules: ' + (error && error.message ? error.message : String(error)));
                console.error('Radio Meta title cleanup save:', error);
            }).finally(function () {
                titleCleanupSaveInProgress = false;
                view.querySelectorAll('.radio-title-cleanup-remove').forEach(function (button) { button.disabled = false; });
            });
        }

        function removeTitleCorrection(indexValue) {
            if (titleCorrectionsSaveInProgress) return;
            var index = Number(indexValue);
            if (!Number.isInteger(index) || index < 0 || index >= titleCorrections.length) return;
            var correction = titleCorrections[index];
            var original = String(getValue(correction, 'OriginalTitle', 'originalTitle') || '');
            radioMetaConfirm('Remove this exact correction for "' + original + '"? This stops the rule from being applied to future metadata. Existing history titles are not automatically reverted.').then(function (confirmed) {
            if (!confirmed) return;
            var next = titleCorrections.filter(function (_correction, correctionIndex) { return correctionIndex !== index; });
            saveTitleCorrections(next);
        });
        }

        function removeTitleCleanupRule(indexValue) {
            if (titleCleanupSaveInProgress) return;
            var index = Number(indexValue);
            if (!Number.isInteger(index) || index < 0 || index >= titleCleanupRules.length) return;
            radioMetaConfirm('Remove this reusable cleanup rule? Future metadata will no longer use it. Existing history titles are not automatically reverted.').then(function (confirmed) {
            if (!confirmed) return;
            var nextRules = titleCleanupRules.filter(function (_rule, ruleIndex) { return ruleIndex !== index; });
            saveTitleCleanupRules(nextRules, 'Reusable title cleanup rule removed and saved.');
        });
        }

        // ---- Station loudness levels (1.3.160) ----------------------------
        // Levels learned from listening (Auto level radio in Embience), stored
        // by Radio Meta. Shown read-only with a reset per station.
        var stationLevelsRequestInProgress = false;
        var stationLevelResetInProgress = false;

        function formatSignedDb(value) {
            var number = Number(value);
            if (!isFinite(number)) return '';
            var rounded = Math.round(number * 10) / 10;
            return (rounded > 0 ? '+' : '') + rounded.toFixed(1) + ' dB';
        }

        function formatListenTime(seconds) {
            var total = Math.max(0, Math.round(Number(seconds) || 0));
            var hours = Math.floor(total / 3600);
            var minutes = Math.floor((total % 3600) / 60);
            if (hours > 0) return hours + ' h ' + minutes + ' min';
            if (minutes > 0) return minutes + ' min';
            return total + ' s';
        }

        function renderStationLevels(data) {
            var container = radioMetaById('radioStationLevels');
            var status = radioMetaById('radioStationLevelsStatus');
            if (!container || !status) return;
            container.replaceChildren();
            var items = getValue(data, 'Items', 'items') || [];
            var target = Number(getValue(data, 'TargetLufs', 'targetLufs'));
            if (!items.length) {
                status.textContent = 'No station levels learned yet.';
                return;
            }
            var readyCount = items.filter(function (item) { return !!getValue(item, 'Ready', 'ready'); }).length;
            status.textContent = items.length + ' station(s) measured, ' + readyCount + ' ready. Target: ' + (isFinite(target) ? target : -16) + ' LUFS.';
            items.forEach(function (item) {
                var itemId = String(getValue(item, 'ItemId', 'itemId') || '');
                var name = String(getValue(item, 'StationName', 'stationName') || '') || ('Item ' + itemId);
                var ready = !!getValue(item, 'Ready', 'ready');
                var lufs = Number(getValue(item, 'Lufs', 'lufs'));
                var seconds = getValue(item, 'Seconds', 'seconds');
                var row = document.createElement('div');
                row.className = 'listItem listItem-border radio-station-level';
                var details = document.createElement('div');
                details.className = 'listItemBody two-line radio-station-level-text';
                addText(details, 'listItemBodyText radio-station-level-name', name);
                var parts = [];
                if (isFinite(lufs)) parts.push('Loudness ' + (Math.round(lufs * 10) / 10).toFixed(1) + ' LUFS');
                parts.push(ready ? 'Gain ' + formatSignedDb(getValue(item, 'GainDb', 'gainDb')) : 'Not ready yet');
                parts.push('Measured ' + formatListenTime(seconds));
                addText(details, 'listItemBodyText listItemBodyText-secondary secondaryText radio-station-level-detail', parts.join(' · '));
                row.appendChild(details);
                var reset = document.createElement('button');
                reset.type = 'button';
                reset.className = 'radio-station-level-reset';
                makeRadioMetaIconButton(reset, 'refresh');
                reset.title = 'Reset';
                reset.setAttribute('data-station-level-reset', itemId);
                reset.setAttribute('data-station-level-name', name);
                reset.setAttribute('aria-label', 'Reset the loudness level of ' + name);
                row.appendChild(reset);
                container.appendChild(row);
            });
        }

        function loadStationLevels() {
            var status = radioMetaById('radioStationLevelsStatus');
            if (!status || stationLevelsRequestInProgress) return;
            stationLevelsRequestInProgress = true;
            ApiClient.getJSON(ApiClient.getUrl('RadioMeta/StationLevels'))
                .then(function (data) {
                    var error = getValue(data, 'Error', 'error');
                    if (error) throw new Error(error);
                    renderStationLevels(data);
                })
                .catch(function (error) {
                    status.textContent = 'Unable to load station levels: ' + (error && error.message ? error.message : String(error));
                    console.error('Radio Meta station levels load:', error);
                })
                .finally(function () { stationLevelsRequestInProgress = false; });
        }

        // ---- Learned break sounds (1.3.167) ------------------------------
        // Shared by every user (taught in Embience). Admins delete a station's,
        // one user's, or single sounds here.
        var learnedSoundsRequestInProgress = false;
        var learnedSoundsReloadWanted = false;
        var learnedSoundsOpenStation = '';

        function learnedKindName(kind) {
            switch (kind) {
                case 'start': return 'Break start';
                case 'end': return 'Break end';
                case 'notBreak': return 'Not a break';
                case 'notEnd': return 'Not the end';
                default: return kind || '';
            }
        }

        function makeLearnedDeleteButton(label, attributes) {
            var button = document.createElement('button');
            button.type = 'button';
            button.className = 'radio-learned-delete';
            makeRadioMetaIconButton(button, 'delete');
            button.title = label;
            button.setAttribute('aria-label', label);
            Object.keys(attributes).forEach(function (key) { button.setAttribute(key, attributes[key]); });
            return button;
        }

        function renderLearnedSounds(data) {
            var container = radioMetaById('radioLearnedSounds');
            var status = radioMetaById('radioLearnedSoundsStatus');
            if (!container || !status) return;
            container.replaceChildren();
            var stations = (getValue(data, 'Stations', 'stations') || []).filter(function (station) {
                return Number(getValue(station, 'Count', 'count')) > 0;
            });
            if (!stations.length) {
                status.textContent = 'No learned break sounds yet.';
                return;
            }
            var total = stations.reduce(function (sum, station) { return sum + Number(getValue(station, 'Count', 'count') || 0); }, 0);
            status.textContent = total + ' sound(s) on ' + stations.length + ' station(s).';
            stations.forEach(function (station) {
                var stationId = String(getValue(station, 'StationId', 'stationId') || '');
                var name = String(getValue(station, 'StationName', 'stationName') || '') || ('Item ' + stationId);
                var users = getValue(station, 'Users', 'users') || [];
                var row = document.createElement('div');
                row.className = 'listItem listItem-border radio-learned-station';
                var details = document.createElement('div');
                details.className = 'listItemBody two-line';
                addText(details, 'listItemBodyText', name);
                addText(details, 'listItemBodyText listItemBodyText-secondary secondaryText',
                    getValue(station, 'Count', 'count') + ' sound(s) · ' + users.map(function (user) {
                        return (getValue(user, 'Name', 'name') || 'Unknown user') + ' ' + getValue(user, 'Count', 'count');
                    }).join(' · '));
                row.appendChild(details);
                var show = document.createElement('button');
                show.type = 'button';
                show.className = 'radio-learned-show';
                makeRadioMetaIconButton(show, learnedSoundsOpenStation === stationId ? 'expand_less' : 'expand_more');
                show.title = learnedSoundsOpenStation === stationId ? 'Hide sounds' : 'Show sounds';
                show.setAttribute('aria-label', show.title + ' of ' + name);
                show.setAttribute('data-learned-show', stationId);
                row.appendChild(show);
                row.appendChild(makeLearnedDeleteButton('Delete all sounds of ' + name, {
                    'data-learned-delete-station': stationId, 'data-learned-name': name }));
                container.appendChild(row);
                users.forEach(function (user) {
                    // (No user id: nothing to delete by user; the station row deletes all.)
                    if (!String(getValue(user, 'UserId', 'userId') || '')) return;
                    var userRow = document.createElement('div');
                    userRow.className = 'listItem radio-learned-user';
                    userRow.style.paddingLeft = '2em';
                    var userName = String(getValue(user, 'Name', 'name') || 'Unknown user');
                    var body = document.createElement('div');
                    body.className = 'listItemBody';
                    addText(body, 'listItemBodyText secondaryText', userName + ': ' + getValue(user, 'Count', 'count') + ' sound(s)');
                    userRow.appendChild(body);
                    userRow.appendChild(makeLearnedDeleteButton('Delete ' + userName + "'s sounds on " + name, {
                        'data-learned-delete-station': stationId, 'data-learned-delete-user': String(getValue(user, 'UserId', 'userId') || ''),
                        'data-learned-name': name, 'data-learned-user-name': userName }));
                    container.appendChild(userRow);
                });
                if (learnedSoundsOpenStation === stationId) {
                    var list = document.createElement('div');
                    list.className = 'radio-learned-sounds';
                    list.setAttribute('data-learned-sounds-of', stationId);
                    addText(list, 'fieldDescription', 'Loading sounds...');
                    container.appendChild(list);
                    loadLearnedStation(stationId, list);
                }
            });
        }

        function loadLearnedStation(stationId, list) {
            ApiClient.getJSON(ApiClient.getUrl('RadioMeta/LearnedSounds/Station', { StationId: stationId }))
                .then(function (data) {
                    var error = getValue(data, 'Error', 'error');
                    if (error) throw new Error(error);
                    list.replaceChildren();
                    var sounds = (getValue(data, 'Sounds', 'sounds') || []).filter(function (sound) { return !getValue(sound, 'Deleted', 'deleted'); });
                    sounds.sort(function (a, b) { return String(getValue(b, 'LearnedAt', 'learnedAt')).localeCompare(String(getValue(a, 'LearnedAt', 'learnedAt'))); });
                    sounds.forEach(function (sound) {
                        var soundRow = document.createElement('div');
                        soundRow.className = 'listItem radio-learned-sound';
                        soundRow.style.paddingLeft = '3em';
                        var body = document.createElement('div');
                        body.className = 'listItemBody';
                        var learnedAt = new Date(getValue(sound, 'LearnedAt', 'learnedAt'));
                        var parts = [learnedKindName(getValue(sound, 'Kind', 'kind'))];
                        if (!isNaN(learnedAt.getTime())) parts.push(learnedAt.toLocaleString());
                        parts.push('by ' + (getValue(sound, 'CreatedByName', 'createdByName') || 'unknown'));
                        if (getValue(sound, 'Edited', 'edited')) parts.push('edited');
                        var sightings = Number(getValue(sound, 'Sightings', 'sightings') || 1);
                        if (sightings > 1) parts.push('taught ' + sightings + ' times');
                        addText(body, 'listItemBodyText secondaryText', parts.join(' · '));
                        soundRow.appendChild(body);
                        soundRow.appendChild(makeLearnedDeleteButton('Delete this sound', {
                            'data-learned-delete-sound': String(getValue(sound, 'Id', 'id') || ''),
                            'data-learned-delete-station': stationId }));
                        list.appendChild(soundRow);
                    });
                    if (!sounds.length) addText(list, 'fieldDescription', 'No sounds.');
                })
                .catch(function (error) {
                    list.replaceChildren();
                    addText(list, 'fieldDescription', 'Unable to load the sounds: ' + (error && error.message ? error.message : String(error)));
                });
        }

        function loadLearnedSounds() {
            var status = radioMetaById('radioLearnedSoundsStatus');
            if (!status) return;
            if (learnedSoundsRequestInProgress) {
                // One more load once this one is done (after a delete, or opening a station).
                learnedSoundsReloadWanted = true;
                return;
            }
            learnedSoundsRequestInProgress = true;
            ApiClient.getJSON(ApiClient.getUrl('RadioMeta/LearnedSounds'))
                .then(function (data) {
                    var error = getValue(data, 'Error', 'error');
                    if (error) throw new Error(error);
                    renderLearnedSounds(data);
                })
                .catch(function (error) {
                    status.textContent = 'Unable to load learned break sounds: ' + (error && error.message ? error.message : String(error));
                    console.error('Radio Meta learned sounds load:', error);
                })
                .finally(function () {
                    learnedSoundsRequestInProgress = false;
                    if (learnedSoundsReloadWanted) {
                        learnedSoundsReloadWanted = false;
                        loadLearnedSounds();
                    }
                });
        }

        function toggleLearnedStation(stationId) {
            learnedSoundsOpenStation = learnedSoundsOpenStation === stationId ? '' : stationId;
            loadLearnedSounds();
        }

        function deleteLearnedSounds(button) {
            var status = radioMetaById('radioLearnedSoundsStatus');
            if (!status) return;
            var stationId = button.getAttribute('data-learned-delete-station') || '';
            var soundId = button.getAttribute('data-learned-delete-sound') || '';
            var userId = button.getAttribute('data-learned-delete-user') || '';
            var name = button.getAttribute('data-learned-name') || stationId;
            var question = soundId ? 'Delete this learned sound?'
                : userId ? 'Delete ' + (button.getAttribute('data-learned-user-name') || 'this user') + '\'s learned sounds on "' + name + '"?'
                : 'Delete all learned sounds of "' + name + '"?';
            radioMetaConfirm(question + ' Every app removes them the next time it syncs.').then(function (confirmed) {
                if (!confirmed) return;
                view.querySelectorAll('.radio-learned-delete').forEach(function (other) { other.disabled = true; });
                status.textContent = 'Deleting...';
                ApiClient.ajax({
                    type: 'POST',
                    url: ApiClient.getUrl('RadioMeta/LearnedSounds/Delete'),
                    data: JSON.stringify({ StationId: stationId, SoundIds: soundId ? [soundId] : [], OfUserId: userId }),
                    contentType: 'application/json',
                    dataType: 'json'
                }).then(radioMetaReadJson).then(function (data) {
                    var error = getValue(data, 'Error', 'error');
                    if (error) throw new Error(error);
                    loadLearnedSounds();
                }).catch(function (error) {
                    status.textContent = 'Unable to delete: ' + (error && error.message ? error.message : String(error));
                    console.error('Radio Meta learned sounds delete:', error);
                }).finally(function () {
                    view.querySelectorAll('.radio-learned-delete').forEach(function (other) { other.disabled = false; });
                });
            });
        }

        function resetStationLevel(itemId, name) {
            var status = radioMetaById('radioStationLevelsStatus');
            if (!status || !itemId || stationLevelResetInProgress) return;
            radioMetaConfirm('Reset the loudness level of "' + (name || itemId) + '"? It will be learned again from the next listening.').then(function (confirmed) {
                if (!confirmed) return;
                stationLevelResetInProgress = true;
                view.querySelectorAll('.radio-station-level-reset').forEach(function (button) { button.disabled = true; });
                status.textContent = 'Resetting the station level...';
                ApiClient.ajax({
                    type: 'POST',
                    url: ApiClient.getUrl('RadioMeta/StationLevels/Reset'),
                    data: JSON.stringify({ ItemId: itemId }),
                    contentType: 'application/json',
                    dataType: 'json'
                }).then(radioMetaReadJson).then(function (data) {
                    var error = getValue(data, 'Error', 'error');
                    if (error) throw new Error(error);
                    renderStationLevels(data);
                    // The Stations list shows each station's Auto level too.
                    if (stationFolderPanelVisible) scanStationFolder();
                }).catch(function (error) {
                    status.textContent = 'Unable to reset the station level: ' + (error && error.message ? error.message : String(error));
                    console.error('Radio Meta station level reset:', error);
                }).finally(function () {
                    stationLevelResetInProgress = false;
                    view.querySelectorAll('.radio-station-level-reset').forEach(function (button) { button.disabled = false; });
                });
            });
        }
        function setHistoryButtonsDisabled(disabled) {
            var clearButton = radioMetaById('radioHistoryClear');
            var historyContainer = radioMetaById('radioHistory');
            if (clearButton) {
                clearButton.disabled = disabled || !historyContainer || !historyContainer.querySelector('.radio-history-row');
            }
            radioMetaQueryAll('.radio-history-delete, .radio-history-edit, .radio-history-edit-save, .radio-history-edit-cancel').forEach(function (button) {
                button.disabled = disabled;
            });
        }

        function deleteHistoryEntry(id) {
            if (historyActionInProgress || !id) {
                return;
            }
            if (activeHistoryEditId) closeHistoryEditor(activeHistoryEditId);
            radioMetaConfirm('Delete this history entry? This cannot be undone.').then(function (confirmed) {
            if (!confirmed) return;

            historyActionInProgress = true;
            setHistoryButtonsDisabled(true);
            var status = radioMetaById('radioStatus');
            if (status) {
                status.textContent = 'Deleting history entry...';
            }

            ApiClient.ajax({
                type: 'POST',
                url: ApiClient.getUrl('RadioMeta/History/Delete'),
                data: JSON.stringify({ Id: id }),
                contentType: 'application/json',
                dataType: 'json'
            }).then(radioMetaReadJson).then(function (data) {
                var error = getValue(data, 'Error', 'error');
                if (error) {
                    if (status) status.textContent = error;
                    return;
                }
                if (status) status.textContent = getValue(data, 'Message', 'message') || 'History entry deleted.';
                historyReloadPending = true;
            }).catch(function (error) {
                if (status) {
                    status.textContent = 'Unable to delete history entry: ' +
                        (error && error.message ? error.message : String(error));
                }
                console.error('Radio Meta history deletion:', error);
            }).finally(function () {
                historyActionInProgress = false;
                setHistoryButtonsDisabled(false);
                if (historyReloadPending) {
                    historyReloadPending = false;
                }
                loadHistory();
            });
        });
        }

        function clearHistory() {
            if (historyActionInProgress) {
                return;
            }
            if (activeHistoryEditId) closeHistoryEditor(activeHistoryEditId);
            var container = radioMetaById('radioHistory');
            if (!container || !container.querySelector('.radio-history-row')) {
                return;
            }
            radioMetaConfirm('Clear ALL Radio Meta history? This permanently deletes every recorded entry and cannot be undone.').then(function (confirmed) {
            if (!confirmed) return;

            historyActionInProgress = true;
            setHistoryButtonsDisabled(true);
            var status = radioMetaById('radioStatus');
            if (status) {
                status.textContent = 'Clearing all radio play history...';
            }

            ApiClient.ajax({
                type: 'POST',
                url: ApiClient.getUrl('RadioMeta/History/Clear'),
                data: JSON.stringify({}),
                contentType: 'application/json',
                dataType: 'json'
            }).then(radioMetaReadJson).then(function (data) {
                var error = getValue(data, 'Error', 'error');
                if (error) {
                    if (status) status.textContent = error;
                    return;
                }
                if (status) status.textContent = getValue(data, 'Message', 'message') || 'Radio play history cleared.';
                historyReloadPending = true;
            }).catch(function (error) {
                if (status) {
                    status.textContent = 'Unable to clear radio play history: ' +
                        (error && error.message ? error.message : String(error));
                }
                console.error('Radio Meta history clear:', error);
            }).finally(function () {
                historyActionInProgress = false;
                setHistoryButtonsDisabled(false);
                if (historyReloadPending) {
                    historyReloadPending = false;
                }
                loadHistory();
            });
        });
        }

        function updateStationFolderShortcut(folder) {
            var display = radioMetaById('radioStationFolderDisplay');
            var shortcut = radioMetaById('radioStationFolderShortcut');
            if (!display) return;

            var configuredFolder = String(folder || '').trim();
            var fullDisplayText = configuredFolder || 'Automatic detection';
            // Limit the visible folder label to 40 characters, including the ellipsis.
            var displayText = fullDisplayText.length > 40
                ? fullDisplayText.slice(0, 39) + '\u2026'
                : fullDisplayText;
            display.textContent = displayText;
            display.title = configuredFolder || 'No Station Folder configured; active audio .strm paths are detected automatically.';
            if (shortcut) {
                shortcut.setAttribute('aria-label', configuredFolder
                    ? 'Configured station folder: ' + configuredFolder
                    : 'Station folder not configured; automatic detection is enabled');
            }
        }

        function focusStationFolderSetting() {
            selectRadioMetaTab('settings');
            var section = radioMetaById('radioPathSettingsSection');
            var input = radioMetaById('radioStationFolder');
            if (section && typeof section.scrollIntoView === 'function') {
                section.scrollIntoView({ block: 'center', behavior: 'auto' });
            }
            if (input) {
                input.focus();
                if (typeof input.select === 'function') input.select();
            }
        }

        function loadPathSettings() {
            var status = radioMetaById('radioPathSettingsStatus');
            if (!status || pathSettingsRequestInProgress || pathSettingsSaveInProgress) {
                return;
            }

            pathSettingsRequestInProgress = true;
            status.textContent = 'Loading path settings...';
            ApiClient.getJSON(ApiClient.getUrl('RadioMeta/PathSettings'))
                .then(function (data) {
                    var error = getValue(data, 'Error', 'error');
                    if (error) {
                        status.textContent = error;
                        return;
                    }

                    var stationFolderInput = radioMetaById('radioStationFolder');
                    var ffprobePathInput = radioMetaById('radioFfprobePath');
                    var adaptiveRoutingInput = radioMetaById('radioAdaptiveMetadataRouting');
                    var outsideFolderInput = radioMetaById('radioStationsOutsideFolder');
                    if (stationFolderInput) {
                        stationFolderInput.value = String(getValue(data, 'StationFolder', 'stationFolder') || '');
                    }
                    updateStationFolderShortcut(getValue(data, 'StationFolder', 'stationFolder'));
                    if (ffprobePathInput) {
                        ffprobePathInput.value = String(getValue(data, 'FfprobePath', 'ffprobePath') || '');
                    }
                    if (adaptiveRoutingInput) {
                        // Missing values from an older server default to on for the adaptive-routing release.
                        adaptiveRoutingInput.checked = getValue(data, 'EnableAdaptiveMetadataRouting', 'enableAdaptiveMetadataRouting') !== false;
                    }
                    if (outsideFolderInput) {
                        // Missing values from an older server default to on.
                        outsideFolderInput.checked = getValue(data, 'EnableStationsOutsideFolder', 'enableStationsOutsideFolder') !== false;
                    }
                    var bufferBarSelect = radioMetaById('radioBufferBar');
                    var bufferBarValue = getValue(data, 'BufferBar', 'bufferBar');
                    if (bufferBarSelect && bufferBarValue) bufferBarSelect.value = String(bufferBarValue);
                    var levelTargetInput = radioMetaById('radioStationLevelTarget');
                    var levelTarget = getValue(data, 'StationLevelTargetLufs', 'stationLevelTargetLufs');
                    if (levelTargetInput && typeof levelTarget === 'number' && isFinite(levelTarget)) {
                        levelTargetInput.value = String(levelTarget);
                    }

                    var automatic = !!getValue(data, 'AutomaticStationDetection', 'automaticStationDetection');
                    var folderAvailable = !!getValue(data, 'StationFolderAvailable', 'stationFolderAvailable');
                    var ffprobeConfigured = String(getValue(data, 'FfprobePath', 'ffprobePath') || '').trim().length > 0;
                    var ffprobeAvailable = !!getValue(data, 'FfprobeAvailable', 'ffprobeAvailable');
                    var messages = [];

                    if (automatic) {
                        messages.push('Automatic station detection is enabled.');
                    } else if (folderAvailable) {
                        messages.push('Station folder found.');
                    } else {
                        messages.push('Station folder not found. Check the path or leave it blank for automatic detection.');
                    }

                    if (ffprobeAvailable) {
                        messages.push('FFprobe found.');
                    } else if (ffprobeConfigured) {
                        messages.push('FFprobe was not found at that path. Check it or leave blank to search PATH.');
                    } else {
                        messages.push('FFprobe path is blank; searching Windows PATH.');
                    }

                    if (!automatic && getValue(data, 'EnableStationsOutsideFolder', 'enableStationsOutsideFolder') !== false) {
                        messages.push('Audio stations outside the station folder, including web streams, also receive metadata.');
                    }

                    status.textContent = messages.join(' ');
                })
                .catch(function (error) {
                    status.textContent = 'Unable to load path settings. Please check the connection and retry.';
                    updateStationFolderShortcut('');
                    var shortcutDisplay = radioMetaById('radioStationFolderDisplay');
                    if (shortcutDisplay) {
                        shortcutDisplay.textContent = 'Unable to load';
                        shortcutDisplay.title = error && error.message ? error.message : String(error);
                    }
                    console.error('Radio Meta path settings load:', error);
                })
                .finally(function () {
                    pathSettingsRequestInProgress = false;
                });
        }

        function savePathSettings() {
            var status = radioMetaById('radioPathSettingsStatus');
            var saveButton = radioMetaById('radioPathSettingsSave');
            var stationFolderInput = radioMetaById('radioStationFolder');
            var ffprobePathInput = radioMetaById('radioFfprobePath');
            var adaptiveRoutingInput = radioMetaById('radioAdaptiveMetadataRouting');
            var outsideFolderInput = radioMetaById('radioStationsOutsideFolder');
            if (!status || !stationFolderInput || !ffprobePathInput || !adaptiveRoutingInput || pathSettingsSaveInProgress) {
                return;
            }

            var stationFolder = stationFolderInput.value.trim();
            var ffprobePath = ffprobePathInput.value.trim();
            if (stationFolder.length > 1024 || ffprobePath.length > 1024) {
                status.textContent = 'Paths must be 1024 characters or fewer.';
                return;
            }
            // Auto level radio target (1.3.160); a blank field keeps the saved value.
            var levelTargetInput = radioMetaById('radioStationLevelTarget');
            var levelTargetText = levelTargetInput ? String(levelTargetInput.value || '').trim() : '';
            var levelTarget;
            if (levelTargetText.length) {
                levelTarget = Number(levelTargetText);
                if (!isFinite(levelTarget) || levelTarget < -30 || levelTarget > -6) {
                    status.textContent = 'Target loudness must be between -30 and -6 LUFS.';
                    return;
                }
            }

            pathSettingsSaveInProgress = true;
            if (saveButton) {
                saveButton.disabled = true;
            }
            stationFolderInput.disabled = true;
            ffprobePathInput.disabled = true;
            adaptiveRoutingInput.disabled = true;
            if (outsideFolderInput) outsideFolderInput.disabled = true;
            status.textContent = 'Saving path settings to the plugin XML...';

            ApiClient.ajax({
                type: 'POST',
                url: ApiClient.getUrl('RadioMeta/PathSettings'),
                data: JSON.stringify({
                    StationFolder: stationFolder,
                    FfprobePath: ffprobePath,
                    EnableAdaptiveMetadataRouting: adaptiveRoutingInput.checked,
                    // Sent only when the checkbox exists, so the saved value is otherwise kept.
                    EnableStationsOutsideFolder: outsideFolderInput ? outsideFolderInput.checked : undefined,
                    StationLevelTargetLufs: levelTarget,
                    BufferBar: radioMetaById('radioBufferBar') ? radioMetaById('radioBufferBar').value : undefined
                }),
                contentType: 'application/json',
                dataType: 'json'
            }).then(radioMetaReadJson).then(function (data) {
                var error = getValue(data, 'Error', 'error');
                if (error) {
                    status.textContent = error;
                    return;
                }

                // Fill a field only from a value the reply actually contains, so a
                // reply that could not be read never blanks the fields (blank
                // fields would then be saved by the next Save; fixed in 1.3.153).
                function replyHas(pascalName, camelName) {
                    return !!data && typeof data === 'object' &&
                        (data[pascalName] !== undefined || data[camelName] !== undefined);
                }
                if (replyHas('StationFolder', 'stationFolder')) {
                    stationFolderInput.value = String(getValue(data, 'StationFolder', 'stationFolder') || '');
                }
                if (replyHas('FfprobePath', 'ffprobePath')) {
                    ffprobePathInput.value = String(getValue(data, 'FfprobePath', 'ffprobePath') || '');
                }
                if (replyHas('EnableAdaptiveMetadataRouting', 'enableAdaptiveMetadataRouting')) {
                    adaptiveRoutingInput.checked = getValue(data, 'EnableAdaptiveMetadataRouting', 'enableAdaptiveMetadataRouting') !== false;
                }
                if (outsideFolderInput && replyHas('EnableStationsOutsideFolder', 'enableStationsOutsideFolder')) {
                    outsideFolderInput.checked = getValue(data, 'EnableStationsOutsideFolder', 'enableStationsOutsideFolder') !== false;
                }
                if (radioMetaById('radioBufferBar') && replyHas('BufferBar', 'bufferBar')) {
                    radioMetaById('radioBufferBar').value = String(getValue(data, 'BufferBar', 'bufferBar'));
                }
                if (levelTargetInput && replyHas('StationLevelTargetLufs', 'stationLevelTargetLufs')) {
                    levelTargetInput.value = String(getValue(data, 'StationLevelTargetLufs', 'stationLevelTargetLufs'));
                    loadStationLevels();
                }
                updateStationFolderShortcut(stationFolderInput.value);
                var message = String(getValue(data, 'Message', 'message') || 'Path settings saved to the plugin XML.');
                status.textContent = message + ' Routing changes apply to the next metadata lookup; station-folder changes apply on the next playback progress update.';
            }).catch(function (error) {
                status.textContent = 'Unable to save path settings: ' +
                    (error && error.message ? error.message : String(error));
                console.error('Radio Meta path settings save:', error);
            }).finally(function () {
                pathSettingsSaveInProgress = false;
                if (saveButton) {
                    saveButton.disabled = false;
                }
                stationFolderInput.disabled = false;
                ffprobePathInput.disabled = false;
                adaptiveRoutingInput.disabled = false;
                if (outsideFolderInput) outsideFolderInput.disabled = false;
            });
        }

        function onViewClick(event) {
            var target = event.target;
            if (!target || !target.closest) {
                return;
            }

            var historyEdit = target.closest('button[data-history-edit-id]');
            if (historyEdit) {
                openHistoryEditor(historyEdit.getAttribute('data-history-edit-id'));
                return;
            }

            var historyEditCancel = target.closest('button[data-history-edit-cancel-id]');
            if (historyEditCancel) {
                closeHistoryEditor(historyEditCancel.getAttribute('data-history-edit-cancel-id'));
                return;
            }

            var historyEditSave = target.closest('button[data-history-edit-save-id]');
            if (historyEditSave) {
                saveHistoryTitleCorrection(historyEditSave.getAttribute('data-history-edit-save-id'));
                return;
            }

            var historyDelete = target.closest('button[data-history-delete-id]');
            if (historyDelete) {
                deleteHistoryEntry(historyDelete.getAttribute('data-history-delete-id'));
                return;
            }

            var stationEdit = target.closest('button[data-station-mode-edit]');
            if (stationEdit) {
                openStationModeDialog(stationEdit.getAttribute('data-station-mode-edit'));
                return;
            }

            var stationRemove = target.closest('button[data-station-mode-remove]');
            if (stationRemove) {
                removeStationModeRule(stationRemove.getAttribute('data-station-mode-remove'));
                return;
            }

            var learnedShow = target.closest('button[data-learned-show]');
            if (learnedShow) {
                toggleLearnedStation(learnedShow.getAttribute('data-learned-show'));
                return;
            }

            var learnedDelete = target.closest('button.radio-learned-delete');
            if (learnedDelete) {
                deleteLearnedSounds(learnedDelete);
                return;
            }

            var stationLevelReset = target.closest('button[data-station-level-reset]');
            if (stationLevelReset) {
                resetStationLevel(stationLevelReset.getAttribute('data-station-level-reset'), stationLevelReset.getAttribute('data-station-level-name'));
                return;
            }

            var exactCorrectionRemove = target.closest('button[data-title-correction-index]');
            if (exactCorrectionRemove) {
                removeTitleCorrection(exactCorrectionRemove.getAttribute('data-title-correction-index'));
                return;
            }

            var cleanupRemove = target.closest('button[data-title-cleanup-index]');
            if (cleanupRemove) {
                removeTitleCleanupRule(cleanupRemove.getAttribute('data-title-cleanup-index'));
                return;
            }

            var ignoreRemove = target.closest('button[data-ignore-index]');
            if (!ignoreRemove) {
                return;
            }

            var indexValue = ignoreRemove.getAttribute('data-ignore-index');
            var index = Number(indexValue);
            if (!Number.isInteger(index) || index < 0 || index >= ignoreRules.length) {
                return;
            }

            var removedRule = ignoreRules[index];
            var removedStation = getRuleStation(removedRule);
            radioMetaConfirm('Remove the ignore phrase "' + getRulePhrase(removedRule) + '" (' +
                (removedStation ? 'station ' + removedStation : 'all stations') + ')? Titles containing it will be shown again.',
                'Remove phrase').then(function (confirmed) {
                if (!confirmed) return;
                // The list may have changed while the question was open; remove by content.
                var nextRules = ignoreRules.filter(function (rule) { return rule !== removedRule; });
                if (nextRules.length === ignoreRules.length) return;
                saveIgnoreRules(nextRules, 'Ignore phrase removed and saved.', false);
            });
        }

        // ---------------------------------------------------------------
        // Tabs (1.3.153). Emby's own header tabs (maintabsmanager), as on
        // Emby's admin pages; if that module is not available, the same tabs
        // are shown at the top of the page. The selected tab is kept in the
        // page address (&tab=...), so Back and reloading keep it.
        // ---------------------------------------------------------------
        var RADIO_META_TABS = [
            { key: 'stations', name: 'Stations' },
            { key: 'history', name: 'History' },
            { key: 'rules', name: 'Metadata Rules' },
            { key: 'settings', name: 'Settings' },
            { key: 'diagnostics', name: 'Diagnostics' }
        ];
        var radioMetaCurrentTab = -1;
        var radioMetaHeaderTabs = false;

        function radioMetaTabPanels() {
            return RADIO_META_TABS.map(function (tab) {
                return view.querySelector('.radioMetaTab[data-tab="' + tab.key + '"]');
            });
        }

        function radioMetaTabIndex(key) {
            for (var i = 0; i < RADIO_META_TABS.length; i++) {
                if (RADIO_META_TABS[i].key === key) return i;
            }
            return -1;
        }

        function radioMetaTabFromAddress() {
            var match = /[?&]tab=([a-z]+)/.exec(String(window.location.hash || ''));
            var index = match ? radioMetaTabIndex(match[1]) : -1;
            return index >= 0 ? index : 0;
        }

        function rememberRadioMetaTab(key) {
            try {
                var hash = String(window.location.hash || '');
                if (!hash) return;
                var next = /[?&]tab=[a-z]*/.test(hash)
                    ? hash.replace(/([?&])tab=[a-z]*/, '$1tab=' + key)
                    : hash + (hash.indexOf('?') >= 0 ? '&' : '?') + 'tab=' + key;
                if (next !== hash && window.history && typeof window.history.replaceState === 'function') {
                    window.history.replaceState(window.history.state, '', window.location.href.split('#')[0] + next);
                }
            } catch (ignore) { }
        }

        // Each tab loads its contents when it is opened.
        function onRadioMetaTabShown(key) {
            if (key === 'stations') {
                if (!stationFolderPanelVisible) toggleStationFolderVisibility();
                else scanStationFolder();
            } else if (key === 'history') {
                if (!historyPanelVisible) toggleHistoryVisibility();
                else loadHistory();
            }
        }

        function showRadioMetaTab(index) {
            if (!(index >= 0 && index < RADIO_META_TABS.length) || index === radioMetaCurrentTab) return;
            radioMetaCurrentTab = index;
            radioMetaTabPanels().forEach(function (panel, panelIndex) {
                if (panel) panel.classList.toggle('is-active', panelIndex === index);
            });
            Array.prototype.slice.call(view.querySelectorAll('.radioMetaInPageTabs button')).forEach(function (button, buttonIndex) {
                button.classList.toggle('emby-tab-button-active', buttonIndex === index);
                button.setAttribute('aria-selected', buttonIndex === index ? 'true' : 'false');
            });
            rememberRadioMetaTab(RADIO_META_TABS[index].key);
            onRadioMetaTabShown(RADIO_META_TABS[index].key);
        }

        function selectRadioMetaTab(key) {
            var index = radioMetaTabIndex(key);
            if (index < 0) return;
            var tabs = radioMetaEmby.mainTabsManager;
            if (radioMetaHeaderTabs && tabs && typeof tabs.selectedTabIndex === 'function') {
                try { tabs.selectedTabIndex(index); } catch (ignore) { }
            }
            showRadioMetaTab(index);
        }

        function setUpRadioMetaTabs() {
            var index = radioMetaTabFromAddress();
            var inPageTabs = view.querySelector('.radioMetaInPageTabs');
            var tabs = radioMetaEmby.mainTabsManager;
            radioMetaHeaderTabs = false;
            // Emby's header may report the first tab while setting up; the
            // tab is (re)loaded once either way.
            radioMetaCurrentTab = -1;
            if (tabs && typeof tabs.setTabs === 'function') {
                try {
                    tabs.setTabs(view, index, function () {
                        return RADIO_META_TABS.map(function (tab) { return { name: tab.name }; });
                    }, radioMetaTabPanels, function (event) {
                        var selected = event && event.detail ? Number(event.detail.selectedTabIndex) : NaN;
                        if (!isNaN(selected)) showRadioMetaTab(selected);
                    });
                    radioMetaHeaderTabs = true;
                } catch (error) {
                    console.warn('Radio Meta: Emby header tabs are not available; using in-page tabs.', error);
                }
            }
            if (inPageTabs) {
                if (!radioMetaHeaderTabs && !inPageTabs.firstChild) {
                    RADIO_META_TABS.forEach(function (tab, tabIndex) {
                        var button = document.createElement('button');
                        button.type = 'button';
                        button.className = 'emby-button emby-tab-button';
                        button.setAttribute('role', 'tab');
                        button.textContent = tab.name;
                        button.addEventListener('click', function () { showRadioMetaTab(tabIndex); });
                        inPageTabs.appendChild(button);
                    });
                }
                inPageTabs.classList.toggle('hide', radioMetaHeaderTabs);
            }
            showRadioMetaTab(index);
        }

        // Emby removes header tabs itself when the next page is shown
        // (appheader, before that page appears), so they are not cleared here:
        // doing it at viewhide could remove the next page's own tabs.
        function clearRadioMetaTabs() {
            closeRadioMetaDialogs();
        }

        function onViewShow() {
            radioMetaModulesReady.then(setUpRadioMetaTabs);
            if (historyPanelVisible) loadHistory();
            loadStationModes();
            loadIgnorePhrases();
            loadTitleCleanupRules();
            loadTitleCorrections();
            loadStationLevels();
            loadLearnedSounds();
            loadPathSettings();

            if (refreshTimer === null) {
                refreshTimer = window.setInterval(function () {
                    if (historyPanelVisible) loadHistory();
                }, 20000);
            }
        }

        function onViewHide() {
            clearRadioMetaTabs();
            if (refreshTimer !== null) {
                window.clearInterval(refreshTimer);
                refreshTimer = null;
            }
        }

        function createStationFile() {
            var nameInput = radioMetaById('radioStationCreateName');
            var urlInput = radioMetaById('radioStationCreateUrl');
            var artworkInput = radioMetaById('radioStationCreateArtworkUrl');
            var proxyInput = radioMetaById('radioStationCreateUseProxy');
            var button = radioMetaById('radioStationCreateButton');
            var status = radioMetaById('radioStationCreateStatus');
            if (!nameInput || !urlInput || !artworkInput || !button || !status || button.disabled) return;
            var name = nameInput.value.trim();
            var streamUrl = urlInput.value.trim();
            var artworkUrl = artworkInput.value.trim();
            var useProxy = !!(proxyInput && proxyInput.checked);
            if (!name || !streamUrl) { status.textContent = 'Enter both a station name and a stream URL.'; return; }
            button.disabled = true;
            status.textContent = useProxy ? 'Creating proxy-enabled station file...' : 'Creating station file...';
            ApiClient.ajax({
                type: 'POST',
                url: ApiClient.getUrl('RadioMeta/Stations/Create'),
                data: JSON.stringify({ Name: name, StreamUrl: streamUrl, ArtworkUrl: artworkUrl, UseProxy: useProxy }),
                contentType: 'application/json',
                dataType: 'json'
            }).then(function (data) {
                if (data && typeof data.json === 'function') return data.json();
                return data;
            }).then(function (data) {
                if (typeof data === 'string') { try { data = JSON.parse(data); } catch (ignore) {} }
                if (data && (data.Success === true || data.success === true)) {
                    var filePath = data.FilePath || data.filePath || '';
                    var artworkPath = data.ArtworkPath || data.artworkPath || '';
                    var logoWarning = String(getValue(data, 'Warning', 'warning') || '');
                    var createdMessage = 'Created ' + (data.Name || data.name || name) + '.strm' + (useProxy ? ' with proxy enabled' : '') +
                        (filePath ? ': ' + filePath : '') +
                        (artworkPath ? '. Logo saved: ' + artworkPath : (artworkUrl ? '. Logo URL was supplied.' : '. No logo supplied.')) +
                        (logoWarning ? ' ' + logoWarning : '');
                    status.textContent = createdMessage + ' Resolving targeted Emby library refresh...';
                    closeRadioMetaDialogs('radioStationCreateForm');
                    nameInput.value = '';
                    urlInput.value = '';
                    artworkInput.value = '';
                    if (proxyInput) proxyInput.checked = false;
                    requestTargetedLibraryRefresh(data).then(function (scanResult) {
                        status.textContent = createdMessage + ' ' + scanResult.message;
                        scanStationFolder(scanResult.message, data);
                    });
                } else {
                    recordStationOperationFailure('Create station', name, 'server-rejected');
                    status.textContent = (data && (data.Error || data.error)) || 'The server did not confirm that the station file was created.';
                }
            }).catch(function (error) {
                recordStationOperationFailure('Create station', name, 'request-failed');
                status.textContent = 'Station creation failed: ' + (error && error.message ? error.message : String(error));
                console.error('Radio Meta station creation:', error);
            }).finally(function () { button.disabled = false; });
        }


        // On-demand diagnostic report. Read-only and designed to omit secrets.
        function diagnosticValue(object, pascalName, camelName) {
            if (!object) return '';
            if (object[pascalName] !== undefined) return object[pascalName];
            if (object[camelName] !== undefined) return object[camelName];
            return '';
        }

        function diagnosticText(value) {
            return String(value || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
        }

        function diagnosticProviderValue(item, wantedName) {
            var providerIds = diagnosticValue(item, 'ProviderIds', 'providerIds');
            if (!providerIds || typeof providerIds !== 'object') return '';
            var wanted = String(wantedName || '').toLowerCase();
            var keys = Object.keys(providerIds);
            for (var i = 0; i < keys.length; i++) {
                if (keys[i].toLowerCase() === wanted) {
                    var value = providerIds[keys[i]];
                    if (typeof value === 'string' && value.trim()) return diagnosticText(value);
                }
            }
            return '';
        }

        function diagnosticNormalize(value) {
            return diagnosticText(value).toLowerCase();
        }

        function diagnosticSanitizeError(value) {
            var message = String(value && value.message ? value.message : value || 'Unknown error');
            message = message.replace(/([?&](?:X-Emby-Token|api_key|access_token|token)=)[^&\s]+/gi, '$1[REDACTED]');
            message = message.replace(/https?:\/\/[^\s'"<>]+/gi, '[URL]');
            return message.slice(0, 220);
        }

        function diagnosticGetJson(path, timeoutMs) {
            return new Promise(function (resolve, reject) {
                var finished = false;
                var timeout = window.setTimeout(function () {
                    if (finished) return;
                    finished = true;
                    reject(new Error('Request timed out'));
                }, timeoutMs || 9000);
                try {
                    ApiClient.getJSON(ApiClient.getUrl(path)).then(function (result) {
                        if (finished) return;
                        finished = true;
                        window.clearTimeout(timeout);
                        resolve(result);
                    }).catch(function (error) {
                        if (finished) return;
                        finished = true;
                        window.clearTimeout(timeout);
                        reject(error || new Error('Request failed'));
                    });
                } catch (error) {
                    if (finished) return;
                    finished = true;
                    window.clearTimeout(timeout);
                    reject(error || new Error('Request failed'));
                }
            });
        }

        function diagnosticGetSessions(timeoutMs) {
            return new Promise(function (resolve, reject) {
                var finished = false;
                var timeout = window.setTimeout(function () {
                    if (finished) return;
                    finished = true;
                    reject(new Error('Request timed out'));
                }, timeoutMs || 9000);
                try {
                    if (!ApiClient || typeof ApiClient.getSessions !== 'function') {
                        throw new Error('Emby session API is not available in this page');
                    }
                    ApiClient.getSessions().then(function (result) {
                        if (finished) return;
                        finished = true;
                        window.clearTimeout(timeout);
                        resolve(Array.isArray(result) ? result : []);
                    }).catch(function (error) {
                        if (finished) return;
                        finished = true;
                        window.clearTimeout(timeout);
                        reject(error || new Error('Session request failed'));
                    });
                } catch (error) {
                    if (finished) return;
                    finished = true;
                    window.clearTimeout(timeout);
                    reject(error || new Error('Session request failed'));
                }
            });
        }

        function diagnosticPerformanceInsights(performance) {
            if (!performance || typeof performance !== 'object') return null;
            var networkCount = Number(diagnosticValue(performance, 'NetworkLookupCount', 'networkLookupCount') || 0);
            var cacheHits = Number(diagnosticValue(performance, 'NetworkCacheHitCount', 'networkCacheHitCount') || 0);
            var recentSamples = diagnosticValue(performance, 'RecentSamples', 'recentSamples') || [];
            if (!Array.isArray(recentSamples)) recentSamples = [];
            var recentNetwork = recentSamples.filter(function (sample) {
                return String(diagnosticValue(sample, 'Operation', 'operation') || '').toLowerCase() === 'network lookup';
            });
            var recentUncached = recentNetwork.filter(function (sample) {
                return diagnosticValue(sample, 'CacheHit', 'cacheHit') !== true;
            });
            function numericValue(sample, pascalName, camelName) {
                var raw = diagnosticValue(sample, pascalName, camelName);
                if (raw === '' || raw === null || raw === undefined) return null;
                var value = Number(raw);
                return Number.isFinite(value) ? value : null;
            }
            function mean(values) {
                return values.length ? values.reduce(function (total, value) { return total + value; }, 0) / values.length : null;
            }
            function stageValues(samples, pascalName, camelName) {
                return samples.map(function (sample) { return numericValue(sample, pascalName, camelName); })
                    .filter(function (value) { return value !== null; });
            }
            var recentDurations = stageValues(recentUncached, 'DurationMs', 'durationMs').sort(function (a, b) { return a - b; });
            var p95 = recentDurations.length ? recentDurations[Math.max(0, Math.ceil(recentDurations.length * 0.95) - 1)] : null;
            var shoutcastSamples = recentUncached.filter(function (sample) {
                var attempted = diagnosticValue(sample, 'ShoutcastAttempted', 'shoutcastAttempted');
                var cancelled = diagnosticValue(sample, 'ShoutcastCancelled', 'shoutcastCancelled') === true;
                return !cancelled && (attempted === true || attempted === undefined || attempted === null);
            });
            var shoutcast = stageValues(shoutcastSamples, 'ShoutcastDurationMs', 'shoutcastDurationMs');
            var icy = recentUncached.filter(function (sample) {
                return diagnosticValue(sample, 'IcyAttempted', 'icyAttempted') === true &&
                    diagnosticValue(sample, 'IcyCancelled', 'icyCancelled') !== true;
            });
            var icyDurations = stageValues(icy, 'IcyDurationMs', 'icyDurationMs');
            var resultCounts = {};
            recentNetwork.forEach(function (sample) {
                var cacheHit = diagnosticValue(sample, 'CacheHit', 'cacheHit') === true;
                var source = cacheHit ? 'cache hit' : String(diagnosticValue(sample, 'ResultSource', 'resultSource') || diagnosticValue(sample, 'Outcome', 'outcome') || 'unknown');
                resultCounts[source] = (resultCounts[source] || 0) + 1;
            });
            var resultSummary = Object.keys(resultCounts).sort().map(function (key) { return key + '=' + resultCounts[key]; }).join(', ');
            return {
                networkCount: networkCount,
                cacheHits: cacheHits,
                cacheHitRatePercent: networkCount > 0 ? (cacheHits / networkCount) * 100 : null,
                recentNetworkCount: recentNetwork.length,
                recentUncachedCount: recentUncached.length,
                recentP95UncachedMs: p95,
                recentAverageShoutcastMs: mean(shoutcast),
                recentAverageIcyMs: mean(icyDurations),
                recentIcyCount: icyDurations.length,
                recentResultSummary: resultSummary || 'no recent network samples'
            };
        }

        function diagnosticShoutcast404Summary(events) {
            if (!Array.isArray(events)) return null;
            var matches = events.filter(function (entry) {
                var source = String(diagnosticValue(entry, 'Source', 'source') || '');
                var detail = String(diagnosticValue(entry, 'Details', 'details') || '');
                return /shoutcast/i.test(source) && /(?:HTTP\s+request\s+returned\s+status\s+404|status\s*[:=]?\s*404|HTTP\s+404)/i.test(detail);
            });
            if (!matches.length) return null;
            var endpoints = [];
            matches.forEach(function (entry) {
                var source = String(diagnosticValue(entry, 'Source', 'source') || 'Shoutcast endpoint');
                if (endpoints.indexOf(source) < 0) endpoints.push(source);
            });
            return matches.length + ' recent HTTP 404 event(s) from ' + endpoints.join(', ') + '. These are non-fatal when the station supplies usable ICY metadata; repeated endpoint probes may add latency.';
        }

        function diagnosticAddCheck(checks, status, name, detail) {
            checks.push({ status: status, name: name, detail: String(detail || '') });
        }

        function diagnosticSetCopyButtonVisible(visible) {
            var button = radioMetaById('radioDiagnosticsCopy');
            if (button) button.style.display = visible ? '' : 'none';
        }

        function diagnosticRender(checks, headerLines, recentEvents, performance) {
            recentEvents = Array.isArray(recentEvents) ? recentEvents : [];
            performance = performance && typeof performance === 'object' ? performance : null;
            var results = radioMetaById('radioDiagnosticsResults');
            var summary = radioMetaById('radioDiagnosticsSummary');
            var checkList = radioMetaById('radioDiagnosticsChecks');
            var eventsSection = radioMetaById('radioDiagnosticsEvents');
            var eventList = radioMetaById('radioDiagnosticsEventList');
            var performanceSection = radioMetaById('radioDiagnosticsPerformance');
            var performanceSummary = radioMetaById('radioDiagnosticsPerformanceSummary');
            var performanceList = radioMetaById('radioDiagnosticsPerformanceList');
            var report = radioMetaById('radioDiagnosticsReport');
            var status = radioMetaById('radioDiagnosticsStatus');
            var runButton = radioMetaById('radioDiagnosticsRun');
            var copyButton = radioMetaById('radioDiagnosticsCopy');
            if (!results || !summary || !checkList || !report || !status) return;

            var passCount = checks.filter(function (item) { return item.status === 'PASS'; }).length;
            var warnCount = checks.filter(function (item) { return item.status === 'WARN'; }).length;
            var failCount = checks.filter(function (item) { return item.status === 'FAIL'; }).length;
            var infoCount = checks.filter(function (item) { return item.status === 'INFO'; }).length;

            summary.textContent = failCount
                ? 'Diagnostics completed: ' + failCount + ' FAIL, ' + warnCount + ' WARN, ' + passCount + ' PASS, ' + infoCount + ' INFO. Start with the FAIL items.'
                : warnCount
                    ? 'Diagnostics completed: ' + warnCount + ' WARN, ' + passCount + ' PASS, no FAIL items, ' + infoCount + ' INFO. Review WARN items.'
                    : infoCount
                        ? 'Diagnostics completed: ' + passCount + ' checks passed; ' + infoCount + ' additional checks could not be verified in this page.'
                        : 'Diagnostics completed: all ' + passCount + ' checks passed.';

            while (checkList.firstChild) checkList.removeChild(checkList.firstChild);
            checks.forEach(function (item) {
                var row = document.createElement('div');
                row.className = 'listItem listItem-border radio-diagnostic-check';
                var state = document.createElement('span');
                state.className = 'radio-diagnostic-status ' + item.status.toLowerCase();
                state.textContent = item.status;
                var body = document.createElement('div');
                body.className = 'listItemBody two-line';
                var name = document.createElement('div');
                name.className = 'listItemBodyText';
                name.textContent = item.name;
                var detail = document.createElement('div');
                detail.className = 'listItemBodyText listItemBodyText-secondary secondaryText radio-diagnostic-detail';
                detail.textContent = item.detail;
                body.appendChild(name);
                body.appendChild(detail);
                row.appendChild(state);
                row.appendChild(body);
                checkList.appendChild(row);
            });

            if (performanceSection && performanceSummary && performanceList) {
                while (performanceSummary.firstChild) performanceSummary.removeChild(performanceSummary.firstChild);
                while (performanceList.firstChild) performanceList.removeChild(performanceList.firstChild);
                var perfSamples = performance && Array.isArray(diagnosticValue(performance, 'RecentSamples', 'recentSamples'))
                    ? diagnosticValue(performance, 'RecentSamples', 'recentSamples') : [];
                if (performance) {
                    performanceSection.style.display = '';
                    var performanceInsights = diagnosticPerformanceInsights(performance);
                    var metricValues = [
                        ['Network lookups / uncached', (diagnosticValue(performance, 'NetworkLookupCount', 'networkLookupCount') || 0) + ' / ' + (diagnosticValue(performance, 'UncachedNetworkLookupCount', 'uncachedNetworkLookupCount') || 0)],
                        ['Cache hit rate', performanceInsights && performanceInsights.cacheHitRatePercent !== null ? performanceInsights.cacheHitRatePercent.toFixed(1) + '% (' + performanceInsights.cacheHits + '/' + performanceInsights.networkCount + ')' : 'n/a'],
                        ['Avg / max uncached lookup', Number(diagnosticValue(performance, 'AverageNetworkLookupMs', 'averageNetworkLookupMs') || 0).toFixed(1) + ' / ' + Number(diagnosticValue(performance, 'MaxNetworkLookupMs', 'maxNetworkLookupMs') || 0).toFixed(1) + ' ms'],
                        ['Recent p95 uncached lookup', performanceInsights && performanceInsights.recentP95UncachedMs !== null ? performanceInsights.recentP95UncachedMs.toFixed(1) + ' ms (up to 24 samples)' : 'n/a'],
                        ['Recent avg Shoutcast / ICY', performanceInsights ? (performanceInsights.recentAverageShoutcastMs === null ? 'n/a' : performanceInsights.recentAverageShoutcastMs.toFixed(1) + ' ms') + ' / ' + (performanceInsights.recentAverageIcyMs === null ? 'n/a' : performanceInsights.recentAverageIcyMs.toFixed(1) + ' ms') : 'n/a'],
                        ['Direct ICY reads', diagnosticValue(performance, 'DirectIcyReadCount', 'directIcyReadCount') || 0],
                        ['Avg ICY time / intervals', Number(diagnosticValue(performance, 'AverageIcyDurationMs', 'averageIcyDurationMs') || 0).toFixed(1) + ' ms / ' + Number(diagnosticValue(performance, 'AverageIcyIntervalsAttempted', 'averageIcyIntervalsAttempted') || 0).toFixed(1)],
                        ['FFprobe launches', (diagnosticValue(performance, 'FfprobeStartedCount', 'ffprobeStartedCount') || 0) + ' of ' + (diagnosticValue(performance, 'FfprobeAttemptCount', 'ffprobeAttemptCount') || 0) + ' attempts'],
                        ['FFprobe non-success outcomes', diagnosticValue(performance, 'FfprobeNonSuccessCount', 'ffprobeNonSuccessCount') || 0],
                        ['Avg / max FFprobe', Number(diagnosticValue(performance, 'AverageFfprobeDurationMs', 'averageFfprobeDurationMs') || 0).toFixed(1) + ' / ' + Number(diagnosticValue(performance, 'MaxFfprobeDurationMs', 'maxFfprobeDurationMs') || 0).toFixed(1) + ' ms']
                    ];
                    metricValues.forEach(function (metric) {
                        var card = document.createElement('div');
                        card.className = 'radio-diagnostic-performance-metric';
                        var label = document.createElement('span');
                        label.className = 'radio-diagnostic-performance-label';
                        label.textContent = metric[0];
                        var value = document.createElement('strong');
                        value.textContent = String(metric[1]);
                        card.appendChild(label);
                        card.appendChild(value);
                        performanceSummary.appendChild(card);
                    });
                    if (perfSamples.length) {
                        perfSamples.slice(0, 24).forEach(function (sample) {
                            var operation = String(diagnosticValue(sample, 'Operation', 'operation') || 'Operation');
                            var station = String(diagnosticValue(sample, 'StationName', 'stationName') || 'Unknown station');
                            var outcome = String(diagnosticValue(sample, 'Outcome', 'outcome') || 'unknown');
                            var timestamp = String(diagnosticValue(sample, 'TimestampUtc', 'timestampUtc') || '');
                            var row = document.createElement('article');
                            row.className = 'radio-diagnostic-performance-row' + (outcome === 'success' || outcome === 'title-found' ? ' performance-success' : outcome === 'timeout' || outcome === 'exception' || outcome.indexOf('error') >= 0 ? ' performance-warning' : '');
                            var heading = document.createElement('div');
                            heading.className = 'radio-diagnostic-performance-row-heading';
                            var title = document.createElement('strong');
                            title.textContent = operation + ' · ' + station;
                            var time = document.createElement('time');
                            time.textContent = timestamp ? timestamp.replace('T', ' ').replace(/\.\d+\+00:00$/, 'Z').replace('+00:00', 'Z') : 'Time unavailable';
                            heading.appendChild(title);
                            heading.appendChild(time);
                            row.appendChild(heading);
                            var details = document.createElement('div');
                            details.className = 'radio-diagnostic-performance-details';
                            var detailParts = ['duration=' + Number(diagnosticValue(sample, 'DurationMs', 'durationMs') || 0).toFixed(1) + ' ms', 'outcome=' + outcome];
                            if (operation === 'Network lookup') {
                                if (diagnosticValue(sample, 'ShoutcastAttempted', 'shoutcastAttempted') === false) {
                                    detailParts.push('Shoutcast=not attempted');
                                } else if (diagnosticValue(sample, 'ShoutcastCancelled', 'shoutcastCancelled') === true) {
                                    detailParts.push('Shoutcast=cancelled early (partial time not averaged)');
                                } else {
                                    detailParts.push('Shoutcast=' + Number(diagnosticValue(sample, 'ShoutcastDurationMs', 'shoutcastDurationMs') || 0).toFixed(1) + ' ms');
                                }
                                if (diagnosticValue(sample, 'IcyAttempted', 'icyAttempted') === true) {
                                    if (diagnosticValue(sample, 'IcyCancelled', 'icyCancelled') === true) {
                                        detailParts.push('ICY=cancelled early (partial time not averaged)');
                                    } else {
                                        detailParts.push('ICY=' + Number(diagnosticValue(sample, 'IcyDurationMs', 'icyDurationMs') || 0).toFixed(1) + ' ms');
                                    }
                                    detailParts.push('intervals=' + Number(diagnosticValue(sample, 'IcyIntervalsAttempted', 'icyIntervalsAttempted') || 0));
                                } else {
                                    detailParts.push('ICY=not attempted');
                                }
                                if (diagnosticValue(sample, 'CacheHit', 'cacheHit') === true) detailParts.push('cache hit');
                                var resultSource = String(diagnosticValue(sample, 'ResultSource', 'resultSource') || '');
                                if (resultSource) detailParts.push('result=' + resultSource);
                            } else if (operation === 'FFprobe process') {
                                detailParts.push('process started=' + (diagnosticValue(sample, 'ProcessStarted', 'processStarted') === true ? 'yes' : 'no'));
                            }
                            details.textContent = detailParts.join(' · ');
                            row.appendChild(details);
                            performanceList.appendChild(row);
                        });
                    } else {
                        var noSamples = document.createElement('p');
                        noSamples.className = 'radio-diagnostics-no-performance';
                        noSamples.textContent = 'No performance samples yet. Start a station and run diagnostics after a lookup occurs.';
                        performanceList.appendChild(noSamples);
                    }
                } else {
                    performanceSection.style.display = 'none';
                }
            }

            if (eventList && eventsSection) {
                while (eventList.firstChild) eventList.removeChild(eventList.firstChild);
                if (recentEvents.length) {
                    eventsSection.style.display = '';
                    recentEvents.slice(0, 40).forEach(function (entry) {
                        var item = function (pascal, camel) { return diagnosticValue(entry, pascal, camel); };
                        var eventStatus = String(item('Status', 'status') || 'info').toLowerCase().replace(/[^a-z0-9_-]/g, '');
                        var station = String(item('StationName', 'stationName') || 'Unknown station');
                        var source = String(item('Source', 'source') || 'Metadata reader');
                        var title = String(item('Title', 'title') || item('RawMetadata', 'rawMetadata') || '');
                        var artist = String(item('Artist', 'artist') || '');
                        var details = String(item('Details', 'details') || '');
                        var timestamp = String(item('TimestampUtc', 'timestampUtc') || '');
                        var row = document.createElement('article');
                        row.className = 'radio-diagnostic-event event-' + eventStatus;
                        var meta = document.createElement('div');
                        meta.className = 'radio-diagnostic-event-meta';
                        var statusText = document.createElement('span');
                        statusText.className = 'radio-diagnostic-event-status';
                        statusText.textContent = eventStatus || 'info';
                        var context = document.createElement('span');
                        context.textContent = station + ' · ' + source;
                        var time = document.createElement('time');
                        time.textContent = timestamp ? timestamp.replace('T', ' ').replace(/\.\d+\+00:00$/, 'Z').replace('+00:00', 'Z') : 'Time unavailable';
                        meta.appendChild(statusText);
                        meta.appendChild(context);
                        meta.appendChild(time);
                        row.appendChild(meta);
                        if (title || artist) {
                            var titleNode = document.createElement('div');
                            titleNode.className = 'radio-diagnostic-event-title';
                            titleNode.textContent = (artist ? artist + ' — ' : '') + title;
                            row.appendChild(titleNode);
                        }
                        if (details) {
                            var detailNode = document.createElement('div');
                            detailNode.className = 'radio-diagnostic-event-details';
                            detailNode.textContent = details;
                            row.appendChild(detailNode);
                        }
                        eventList.appendChild(row);
                    });
                } else {
                    eventsSection.style.display = '';
                    var noEvents = document.createElement('p');
                    noEvents.className = 'radio-diagnostic-no-events';
                    noEvents.textContent = 'No recent metadata-reader events are recorded. Start a radio station, wait for an update, then run diagnostics again.';
                    eventList.appendChild(noEvents);
                }
            }

            var reportLines = headerLines.slice();
            reportLines.push('');
            reportLines.push('SUMMARY: ' + passCount + ' PASS, ' + warnCount + ' WARN, ' + failCount + ' FAIL, ' + infoCount + ' INFO');
            reportLines.push('');
            checks.forEach(function (item) {
                reportLines.push('[' + item.status + '] ' + item.name + ': ' + item.detail);
            });
            reportLines.push('');
            reportLines.push('PERFORMANCE MEASUREMENTS (rolling in-memory window; up to 120 most-recent samples; resets on restart):');
            if (performance) {
                var reportPerformanceInsights = diagnosticPerformanceInsights(performance);
                reportLines.push('  Retained samples: ' + (diagnosticValue(performance, 'RetainedSampleCount', 'retainedSampleCount') || 0));
                reportLines.push('  Network lookups: ' + (diagnosticValue(performance, 'NetworkLookupCount', 'networkLookupCount') || 0) +
                    '; cache hits: ' + (diagnosticValue(performance, 'NetworkCacheHitCount', 'networkCacheHitCount') || 0) +
                    '; uncached lookups: ' + (diagnosticValue(performance, 'UncachedNetworkLookupCount', 'uncachedNetworkLookupCount') || 0) +
                    '; cache hit rate: ' + (reportPerformanceInsights && reportPerformanceInsights.cacheHitRatePercent !== null ? reportPerformanceInsights.cacheHitRatePercent.toFixed(1) + '%' : 'n/a') +
                    '; average/max uncached: ' + Number(diagnosticValue(performance, 'AverageNetworkLookupMs', 'averageNetworkLookupMs') || 0).toFixed(1) + '/' + Number(diagnosticValue(performance, 'MaxNetworkLookupMs', 'maxNetworkLookupMs') || 0).toFixed(1) + ' ms');
                if (reportPerformanceInsights) {
                    reportLines.push('  Recent stage timing (up to 24 recent network samples; uncached only; excludes cancelled partial requests): Shoutcast average=' + (reportPerformanceInsights.recentAverageShoutcastMs === null ? 'n/a' : reportPerformanceInsights.recentAverageShoutcastMs.toFixed(1) + ' ms') +
                        '; ICY average=' + (reportPerformanceInsights.recentAverageIcyMs === null ? 'n/a' : reportPerformanceInsights.recentAverageIcyMs.toFixed(1) + ' ms') +
                        '; uncached lookup p95=' + (reportPerformanceInsights.recentP95UncachedMs === null ? 'n/a' : reportPerformanceInsights.recentP95UncachedMs.toFixed(1) + ' ms') +
                        '; recent result sources: ' + reportPerformanceInsights.recentResultSummary);
                }
                reportLines.push('  Direct ICY reads: ' + (diagnosticValue(performance, 'DirectIcyReadCount', 'directIcyReadCount') || 0) +
                    '; average duration: ' + Number(diagnosticValue(performance, 'AverageIcyDurationMs', 'averageIcyDurationMs') || 0).toFixed(1) + ' ms' +
                    '; average intervals attempted: ' + Number(diagnosticValue(performance, 'AverageIcyIntervalsAttempted', 'averageIcyIntervalsAttempted') || 0).toFixed(1) + '; cancelled partial reads excluded from timing averages');
                reportLines.push('  FFprobe attempts/process launches/non-success outcomes: ' + (diagnosticValue(performance, 'FfprobeAttemptCount', 'ffprobeAttemptCount') || 0) + '/' +
                    (diagnosticValue(performance, 'FfprobeStartedCount', 'ffprobeStartedCount') || 0) + '/' + (diagnosticValue(performance, 'FfprobeNonSuccessCount', 'ffprobeNonSuccessCount') || 0) +
                    '; average/max launched-process time: ' + Number(diagnosticValue(performance, 'AverageFfprobeDurationMs', 'averageFfprobeDurationMs') || 0).toFixed(1) + '/' + Number(diagnosticValue(performance, 'MaxFfprobeDurationMs', 'maxFfprobeDurationMs') || 0).toFixed(1) + ' ms');
                reportLines.push('  Recent samples (newest first):');
                (diagnosticValue(performance, 'RecentSamples', 'recentSamples') || []).slice(0, 24).forEach(function (sample) {
                    var op = String(diagnosticValue(sample, 'Operation', 'operation') || 'Operation');
                    var station = String(diagnosticValue(sample, 'StationName', 'stationName') || 'Unknown station');
                    var time = String(diagnosticValue(sample, 'TimestampUtc', 'timestampUtc') || 'unknown time');
                    var duration = Number(diagnosticValue(sample, 'DurationMs', 'durationMs') || 0).toFixed(1);
                    var outcome = String(diagnosticValue(sample, 'Outcome', 'outcome') || 'unknown');
                    var extras = [];
                    if (op === 'Network lookup') {
                        if (diagnosticValue(sample, 'ShoutcastAttempted', 'shoutcastAttempted') === false) {
                            extras.push('Shoutcast not attempted');
                        } else if (diagnosticValue(sample, 'ShoutcastCancelled', 'shoutcastCancelled') === true) {
                            extras.push('Shoutcast cancelled early; partial time excluded from averages');
                        } else {
                            extras.push('Shoutcast=' + Number(diagnosticValue(sample, 'ShoutcastDurationMs', 'shoutcastDurationMs') || 0).toFixed(1) + 'ms');
                        }
                        if (diagnosticValue(sample, 'IcyAttempted', 'icyAttempted') === true) {
                            if (diagnosticValue(sample, 'IcyCancelled', 'icyCancelled') === true) {
                                extras.push('ICY cancelled early; partial time excluded from averages');
                            } else {
                                extras.push('ICY=' + Number(diagnosticValue(sample, 'IcyDurationMs', 'icyDurationMs') || 0).toFixed(1) + 'ms');
                            }
                            extras.push('intervals=' + Number(diagnosticValue(sample, 'IcyIntervalsAttempted', 'icyIntervalsAttempted') || 0));
                        } else extras.push('ICY not attempted');
                        if (diagnosticValue(sample, 'CacheHit', 'cacheHit') === true) extras.push('cache hit');
                        var source = String(diagnosticValue(sample, 'ResultSource', 'resultSource') || '');
                        if (source) extras.push('result=' + source);
                    } else if (op === 'FFprobe process') {
                        extras.push('process started=' + (diagnosticValue(sample, 'ProcessStarted', 'processStarted') === true ? 'yes' : 'no'));
                    }
                    reportLines.push('    [' + time + '] ' + op + ' | ' + station + ' | ' + duration + 'ms | ' + outcome + (extras.length ? ' | ' + extras.join('; ') : ''));
                });
            } else {
                reportLines.push('  Performance measurements are unavailable in this plugin build.');
            }
            reportLines.push('');
            reportLines.push('RECENT METADATA ACTIVITY (newest first; titles are marked for visibility):');
            if (recentEvents.length) {
                recentEvents.slice(0, 40).forEach(function (entry) {
                    var status = String(diagnosticValue(entry, 'Status', 'status') || 'info').toUpperCase();
                    var station = String(diagnosticValue(entry, 'StationName', 'stationName') || 'Unknown station');
                    var source = String(diagnosticValue(entry, 'Source', 'source') || 'Metadata reader');
                    var title = String(diagnosticValue(entry, 'Title', 'title') || diagnosticValue(entry, 'RawMetadata', 'rawMetadata') || '');
                    var artist = String(diagnosticValue(entry, 'Artist', 'artist') || '');
                    var detail = String(diagnosticValue(entry, 'Details', 'details') || '');
                    var timestamp = String(diagnosticValue(entry, 'TimestampUtc', 'timestampUtc') || 'unknown time');
                    var displayedTitle = (artist ? artist + ' — ' : '') + title;
                    reportLines.push('[' + timestamp + '] [' + status + '] ' + station + ' / ' + source +
                        (displayedTitle ? '  >>> TITLE: ' + displayedTitle + ' <<<' : '') +
                        (detail ? ' — ' + detail : ''));
                });
            } else {
                reportLines.push('No recent metadata-reader events were recorded.');
            }
            reportLines.push('');
            reportLines.push('Privacy: report excludes stream URLs, query tokens, access tokens, filesystem paths, session IDs, and device IDs.');
            report.textContent = reportLines.join('\n');
            results.style.display = '';
            diagnosticSetCopyButtonVisible(true);
            status.textContent = failCount
                ? 'Diagnostics finished. One or more checks need attention.'
                : warnCount
                    ? 'Diagnostics finished. Some items could not be verified in this page.'
                    : 'Diagnostics finished successfully.';
            if (runButton) {
                runButton.disabled = false;
                runButton.innerHTML = '<span>Run diagnostics again</span>';
            }
            if (copyButton) copyButton.disabled = false;
        }

        function runRadioMetaDiagnostics() {
            var runButton = radioMetaById('radioDiagnosticsRun');
            var statusElement = radioMetaById('radioDiagnosticsStatus');
            var resultsElement = radioMetaById('radioDiagnosticsResults');
            if (!runButton || !statusElement || runButton.disabled) return;

            runButton.disabled = true;
            runButton.innerHTML = '<span>Running diagnostics...</span>';
            statusElement.textContent = 'Checking plugin, metadata, and Emby sessions...';
            if (resultsElement) resultsElement.style.display = 'none';
            diagnosticSetCopyButtonVisible(false);

            var checks = [];
            var startedAt = new Date();
            var dashboardControllerInfo = window.__radioMetaDashboardControllerInfo_v1368;
            diagnosticAddCheck(checks,
                dashboardControllerInfo && dashboardControllerInfo.initialized === true ? 'PASS' : 'WARN',
                'Dashboard controller bundle',
                dashboardControllerInfo
                    ? 'Version=' + String(dashboardControllerInfo.version || 'unknown') +
                        '; source mode=' + String(dashboardControllerInfo.sourceMode || 'unknown') +
                        '; sections=' + String((dashboardControllerInfo.sections || []).length) + '.'
                    : 'Dashboard controller build marker is unavailable. The browser may have an older cached controller or an incomplete dashboard resource.');
            var pagePath = String(window.location && window.location.pathname || '/');
            var userAgent = String(window.navigator && window.navigator.userAgent || 'unknown');
            var localDeviceId = '';
            try {
                if (ApiClient && typeof ApiClient.deviceId === 'function') localDeviceId = String(ApiClient.deviceId() || '');
            } catch (_) {}

            Promise.all([
                diagnosticGetJson('RadioMeta/Diagnostics/Health', 9000).then(function (value) {
                    return { ok: true, value: value };
                }).catch(function (error) {
                    return { ok: false, error: error };
                }),
                diagnosticGetJson('RadioMeta/CurrentTracks', 9000).then(function (value) {
                    return { ok: true, value: value };
                }).catch(function (error) {
                    return { ok: false, error: error };
                }),
                diagnosticGetJson('RadioMeta/PathSettings', 9000).then(function (value) {
                    return { ok: true, value: value };
                }).catch(function (error) {
                    return { ok: false, error: error };
                }),
                diagnosticGetSessions(9000).then(function (value) {
                    return { ok: true, value: value };
                }).catch(function (error) {
                    return { ok: false, error: error };
                }),
                diagnosticGetJson('System/Info/Public', 9000).then(function (value) {
                    return { ok: true, value: value };
                }).catch(function (error) {
                    return { ok: false, error: error };
                }),
                diagnosticGetJson('RadioMeta/History', 9000).then(function (value) { return { ok: true, value: value }; }).catch(function (error) { return { ok: false, error: error }; }),
                diagnosticGetJson('RadioMeta/TitleCleanup', 9000).then(function (value) { return { ok: true, value: value }; }).catch(function (error) { return { ok: false, error: error }; }),
                diagnosticGetJson('RadioMeta/TitleCorrections', 9000).then(function (value) { return { ok: true, value: value }; }).catch(function (error) { return { ok: false, error: error }; }),
                diagnosticGetJson('RadioMeta/StationModes', 9000).then(function (value) { return { ok: true, value: value }; }).catch(function (error) { return { ok: false, error: error }; }),
                diagnosticGetJson('RadioMeta/IgnorePhrases', 9000).then(function (value) { return { ok: true, value: value }; }).catch(function (error) { return { ok: false, error: error }; })
            ]).then(function (responses) {
                var healthResult = responses[0];
                var tracksResult = responses[1];
                var pathsResult = responses[2];
                var sessionsResult = responses[3];
                var serverInfoResult = responses[4];
                var separatedApiResults = [
                    { label: 'History API', result: responses[5], field: 'Items' },
                    { label: 'Title cleanup API', result: responses[6], field: 'Rules' },
                    { label: 'Title corrections API', result: responses[7], field: 'Corrections' },
                    { label: 'Station modes API', result: responses[8], field: 'Rules' },
                    { label: 'Ignore phrases API', result: responses[9], field: 'Rules' }
                ];
                var serverInfo = serverInfoResult.ok ? (serverInfoResult.value || {}) : null;
                var health = healthResult.ok ? (healthResult.value || {}) : null;
                var currentTrackData = tracksResult.ok ? (tracksResult.value || {}) : null;
                var pathData = pathsResult.ok ? (pathsResult.value || {}) : null;
                var sessions = sessionsResult.ok ? sessionsResult.value : [];
                var currentTracks = currentTrackData ? (diagnosticValue(currentTrackData, 'Items', 'items') || []) : [];
                var activeRadioSessions = [];

                separatedApiResults.forEach(function (entry) {
                    var response = entry.result && entry.result.ok ? (entry.result.value || {}) : null;
                    var apiError = response ? String(diagnosticValue(response, 'Error', 'error') || '').trim() : '';
                    var collection = response ? diagnosticValue(response, entry.field, entry.field.charAt(0).toLowerCase() + entry.field.slice(1)) : null;
                    var validResponse = !!response && !apiError && Array.isArray(collection);
                    var failureDetail = entry.result && entry.result.error
                        ? diagnosticSanitizeError(entry.result.error.message || entry.result.error)
                        : apiError || 'The endpoint response did not contain the expected ' + entry.field + ' collection.';
                    diagnosticAddCheck(checks, validResponse ? 'PASS' : 'FAIL', entry.label,
                        validResponse ? 'Endpoint responded and returned its expected collection.' : 'Endpoint failed: ' + failureDetail);
                });

                sessions.forEach(function (session) {
                    var item = diagnosticValue(session, 'NowPlayingItem', 'nowPlayingItem');
                    if (!item) return;
                    var song = diagnosticProviderValue(item, 'RadioMetaSong');
                    var artist = diagnosticProviderValue(item, 'RadioMetaArtist');
                    var station = diagnosticProviderValue(item, 'RadioMetaStation');
                    if (song || artist || station) {
                        activeRadioSessions.push({ session: session, item: item, song: song, artist: artist, station: station });
                    }
                });

                // Emby can return more than one session row with the same browser DeviceId.
                // Prefer the row that actually carries Radio Meta ProviderIds; selecting the
                // first device match can otherwise report 'no Now Playing item' while a second
                // row for the same browser is actively playing the station.
                var localSessionCandidates = [];
                var localRadioSessionCandidates = [];
                if (localDeviceId) {
                    localSessionCandidates = sessions.filter(function (session) {
                        return String(diagnosticValue(session, 'DeviceId', 'deviceId') || '') === localDeviceId;
                    });
                    localRadioSessionCandidates = activeRadioSessions.filter(function (entry) {
                        return String(diagnosticValue(entry.session, 'DeviceId', 'deviceId') || '') === localDeviceId;
                    });
                }

                var localPlayerItemId = '';
                try {
                    var bridgeForSessionMatch = window.__radioMetaPlayerIntegration1368;
                    var bridgePlayer = bridgeForSessionMatch && bridgeForSessionMatch.modules &&
                        bridgeForSessionMatch.modules.currentPlayer && bridgeForSessionMatch.modules.currentPlayer.get();
                    var bridgeItem = bridgePlayer && bridgeForSessionMatch.modules.playbackManager &&
                        bridgeForSessionMatch.modules.playbackManager.currentItem(bridgePlayer);
                    localPlayerItemId = String(diagnosticValue(bridgeItem, 'Id', 'id') || '');
                } catch (_) {}

                var localRadioSession = null;
                if (localRadioSessionCandidates.length) {
                    localRadioSession = localPlayerItemId
                        ? (localRadioSessionCandidates.find(function (entry) {
                            return String(diagnosticValue(entry.item, 'Id', 'id') || '') === localPlayerItemId;
                        }) || localRadioSessionCandidates[0])
                        : localRadioSessionCandidates[0];
                }

                var localSession = localRadioSession ? localRadioSession.session :
                    (localSessionCandidates.find(function (session) {
                        return !!diagnosticValue(session, 'NowPlayingItem', 'nowPlayingItem');
                    }) || localSessionCandidates[0] || null);

                if (!localRadioSession && localSession) {
                    localRadioSession = activeRadioSessions.find(function (entry) {
                        return entry.session === localSession;
                    }) || null;
                }

                var expectedTrack = localRadioSession ? {
                    song: localRadioSession.song,
                    artist: localRadioSession.artist,
                    station: localRadioSession.station
                } : null;

                if (!healthResult.ok || !health || diagnosticValue(health, 'Available', 'available') !== true) {
                    diagnosticAddCheck(checks, 'FAIL', 'Plugin diagnostic endpoint',
                        'The Radio Meta diagnostic endpoint did not respond. Build/install the current diagnostics update and restart Emby.');
                } else {
                    var pluginVersion = String(diagnosticValue(health, 'PluginVersion', 'pluginVersion') || 'unknown');
                    var expectedPluginVersionLine = /^1\.3\./.test(pluginVersion);
                    diagnosticAddCheck(checks, expectedPluginVersionLine ? 'PASS' : 'WARN',
                        'Plugin version',
                        expectedPluginVersionLine
                            ? 'Server reports Radio Meta ' + pluginVersion + '.'
                            : 'Server reports Radio Meta ' + pluginVersion + '; this release expects the 1.3.x mainline version line.');
                    var dashboardReportedVersion = dashboardControllerInfo ? String(dashboardControllerInfo.version || 'unknown') : 'unknown';
                    // Assembly versions may include a fourth trailing zero, while the dashboard bundle
                    // intentionally reports the equivalent three-part release version.
                    // Normalize only that exact equivalent form so the diagnostic does not report a false mismatch.
                    var normalizeVersionForAlignment = function (value) {
                        var version = String(value || '').trim();
                        return version.replace(/^(\d+\.\d+\.\d+)\.0$/, '$1');
                    };
                    var normalizedDashboardVersion = normalizeVersionForAlignment(dashboardReportedVersion);
                    var normalizedPluginVersion = normalizeVersionForAlignment(pluginVersion);
                    var dashboardVersionMatchesPlugin = normalizedDashboardVersion === normalizedPluginVersion;
                    diagnosticAddCheck(checks,
                        dashboardVersionMatchesPlugin ? 'PASS' : (dashboardReportedVersion === 'unknown' ? 'INFO' : 'WARN'),
                        'Dashboard bundle version alignment',
                        dashboardVersionMatchesPlugin
                            ? 'Dashboard controller reports ' + dashboardReportedVersion + ' and server plugin reports ' + pluginVersion + '; these versions are equivalent.'
                            : dashboardReportedVersion === 'unknown'
                                ? 'Dashboard controller version could not be read. A hard refresh may be needed to load the current bundle.'
                                : 'Dashboard controller reports ' + dashboardReportedVersion + ' while the server plugin reports ' + pluginVersion + '. This may indicate a stale browser-cached bundle or a mismatched source/DLL. Hard-refresh Emby Web and verify the installed DLL before reporting a bug.');
                    var adaptiveRoutingValue = pathData ? diagnosticValue(pathData, 'EnableAdaptiveMetadataRouting', 'enableAdaptiveMetadataRouting') : undefined;
                    if (adaptiveRoutingValue === true) {
                        diagnosticAddCheck(checks, 'INFO', 'Adaptive metadata routing',
                            'Adaptive routing is enabled and persisted per station. After four consecutive parallel race losses it tries the learned winner first. Successful parallel rechecks can grow from 10 to 20, 40, then 80 uncached lookups after two consecutive confirmations; a failed recheck returns the interval to 10. Endpoint backoff/block state is stored separately. Inspect recent Adaptive routing events for per-station decisions.');
                    } else if (adaptiveRoutingValue === false) {
                        diagnosticAddCheck(checks, 'INFO', 'Adaptive metadata routing',
                            'Adaptive routing is disabled. Uncached lookups continue to run Shoutcast and direct ICY in parallel without learning a per-station preference.');
                    } else {
                        diagnosticAddCheck(checks, 'INFO', 'Adaptive metadata routing',
                            'This plugin build did not report the adaptive-routing toggle. The setting may be unavailable in this build or its response.');
                    }

                    if (pathData && diagnosticValue(pathData, 'EnableStationsOutsideFolder', 'enableStationsOutsideFolder') !== undefined) {
                        var outsideFolderOn = diagnosticValue(pathData, 'EnableStationsOutsideFolder', 'enableStationsOutsideFolder') !== false;
                        var outsideAutomatic = !!diagnosticValue(pathData, 'AutomaticStationDetection', 'automaticStationDetection');
                        diagnosticAddCheck(checks, 'INFO', 'Stations outside the station folder',
                            outsideAutomatic
                                ? 'The Station folder is blank, so automatic detection already gives metadata to every audio .strm and web-address station; this option has no effect.'
                                : outsideFolderOn
                                    ? 'On. Any audio .strm playing from another folder, and any audio station played straight from a web address (for example WebStreams), also receives metadata. Nothing is listed, scanned or written.'
                                    : 'Off. Only stations in the Station folder receive metadata.');
                    }

                    var readerLimit = Number(diagnosticValue(health, 'DirectIcyMaxIntervals', 'directIcyMaxIntervals') || 0);
                    var liveSourceTimeout = Number(diagnosticValue(health, 'LiveMetadataSourceTimeoutSeconds', 'liveMetadataSourceTimeoutSeconds') || 0);
                    var manualTestTimeout = Number(diagnosticValue(health, 'ManualStreamTestTimeoutSeconds', 'manualStreamTestTimeoutSeconds') || 0);
                    var directIcyEnabled = diagnosticValue(health, 'DirectIcyFallbackEnabled', 'directIcyFallbackEnabled') === true;
                    diagnosticAddCheck(checks,
                        readerLimit > 0 && liveSourceTimeout > 0 && manualTestTimeout > 0 ? 'INFO' : 'WARN',
                        'Live metadata capture guardrail',
                        readerLimit > 0 && liveSourceTimeout > 0 && manualTestTimeout > 0
                            ? 'Automatic playback metadata uses up to ' + liveSourceTimeout + ' seconds for the Shoutcast stage and a separate up-to-' + liveSourceTimeout + '-second ICY fallback when needed; direct ICY checks up to ' + readerLimit + ' metadata intervals and returns early when a usable title is found. Direct ICY fallback is ' + (directIcyEnabled ? 'enabled' : 'DISABLED') + '. The manual stream test has a separate overall limit of ' + manualTestTimeout + ' seconds. Shoutcast negative caching only skips recently unsupported Shoutcast endpoints; it does not reduce the ICY timeout or interval limit. Do not lower these live-reader limits solely for speed without testing delayed/intermittent stations, especially Affinity Radio.'
                            : 'The live metadata timeout, ICY interval limit, or manual-test timeout was not reported. Do not reduce reader limits until the active values are confirmed and tested.');
                    diagnosticAddCheck(checks, readerLimit > 0 ? 'INFO' : 'WARN', 'Direct ICY sampling limit',
                        readerLimit > 0
                            ? 'Direct ICY can inspect up to ' + readerLimit + ' metadata intervals per live attempt, returning as soon as a usable title is found. Keep this interval count paired with the live timeout when making performance changes.'
                            : 'The direct ICY sampling limit was not reported by this plugin build.');
                    var currentStationMode = String(diagnosticValue(health, 'CurrentStationMetadataMode', 'currentStationMetadataMode') || 'Unknown');
                    var currentStationLookupDisabled = diagnosticValue(health, 'CurrentStationMetadataLookupDisabled', 'currentStationMetadataLookupDisabled') === true;
                    var currentStationModeMessage = String(diagnosticValue(health, 'CurrentStationMetadataModeMessage', 'currentStationMetadataModeMessage') || 'The active station metadata mode was not reported by this plugin build.');
                    var currentStationNameForMode = String(diagnosticValue(health, 'CurrentlyPlayingStationName', 'currentlyPlayingStationName') || '');
                    var currentStationModeRule = String(diagnosticValue(health, 'CurrentStationMetadataModeRule', 'currentStationMetadataModeRule') || '');
                    var currentStationIdentityNames = diagnosticValue(health, 'CurrentStationMetadataIdentityNames', 'currentStationMetadataIdentityNames') || [currentStationNameForMode];
                    if (!Array.isArray(currentStationIdentityNames)) currentStationIdentityNames = [currentStationNameForMode];
                    currentStationIdentityNames = currentStationIdentityNames.concat(currentStationModeRule ? [currentStationModeRule] : []).filter(Boolean).map(diagnosticNormalize);
                    var configuredStationOnlyRules = diagnosticValue(health, 'ConfiguredStationOnlyRuleNames', 'configuredStationOnlyRuleNames') || [];
                    if (!Array.isArray(configuredStationOnlyRules)) configuredStationOnlyRules = [];
                    function diagnosticStationRuleIdentity(value) {
                        var identity = diagnosticNormalize(value).trim();
                        // Mirror the server's narrow StationOnly fallback: ignore only a recognized
                        // trailing bitrate label, such as " - 96k" or " (128 kbps)".
                        return identity.replace(/\s*(?:[-‐‑‒–—−]\s*|\(\s*|\s+)\d{2,4}\s*(?:k(?:bps|bit\/s|bit)?|kb\/s|bps|bit\/s)(?:\s*\))?\s*$/i, '').trim();
                    }
                    var sameNamedStationOnlyRule = configuredStationOnlyRules.some(function (name) {
                        var normalizedRule = diagnosticStationRuleIdentity(name);
                        return currentStationIdentityNames.some(function (identity) {
                            return identity === diagnosticNormalize(name) ||
                                diagnosticStationRuleIdentity(identity) === normalizedRule;
                        });
                    });
                    var modeCheckStatus = currentStationLookupDisabled && currentStationMode.toLowerCase() === 'stationonly'
                        ? 'PASS'
                        : (sameNamedStationOnlyRule ? 'WARN' : (currentStationMode === 'Unknown' ? 'WARN' : 'INFO'));
                    var modeCheckMessage = currentStationLookupDisabled && currentStationMode.toLowerCase() === 'stationonly'
                        ? currentStationModeMessage + ' The plugin should not initiate HTTP/ICY or FFprobe metadata lookups for this station.'
                        : sameNamedStationOnlyRule
                            ? 'A StationOnly rule named for the detected station exists, but the server did not resolve it as active. Metadata probing may still occur; check the saved station title and the rule shown below. ' + currentStationModeMessage
                            : currentStationModeMessage;
                    diagnosticAddCheck(checks, modeCheckStatus, 'Current station metadata policy', modeCheckMessage);
                    var recentReaderEvents = diagnosticValue(health, 'RecentEvents', 'recentEvents') || [];
                    var serverStationDetectedForTrace = diagnosticValue(health, 'CurrentlyPlayingStationDetected', 'currentlyPlayingStationDetected') === true;
                    var traceMissingStatus = (activeRadioSessions.length || serverStationDetectedForTrace) && !currentStationLookupDisabled ? 'WARN' : 'INFO';
                    if (currentStationLookupDisabled && currentStationNameForMode) {
                        var sameStationLookupEvents = recentReaderEvents.filter(function (event) {
                            var eventStation = diagnosticNormalize(diagnosticValue(event, 'StationName', 'stationName'));
                            var eventSource = String(diagnosticValue(event, 'Source', 'source') || '').toLowerCase();
                            var eventStatus = String(diagnosticValue(event, 'Status', 'status') || '').toLowerCase();
                            var eventTime = Date.parse(diagnosticValue(event, 'TimestampUtc', 'timestampUtc') || '');
                            var skipTime = 0;
                            for (var ei = 0; ei < recentReaderEvents.length; ei++) {
                                var candidateEvent = recentReaderEvents[ei];
                                if (String(diagnosticValue(candidateEvent, 'Source', 'source') || '').toLowerCase() === 'station metadata mode' &&
                                    String(diagnosticValue(candidateEvent, 'Status', 'status') || '').toLowerCase() === 'skipped' &&
                                    currentStationIdentityNames.indexOf(diagnosticNormalize(diagnosticValue(candidateEvent, 'StationName', 'stationName'))) >= 0) {
                                    skipTime = Math.max(skipTime, Date.parse(diagnosticValue(candidateEvent, 'TimestampUtc', 'timestampUtc') || '') || 0);
                                }
                            }
                            return currentStationIdentityNames.indexOf(eventStation) >= 0 &&
                                eventSource !== 'station metadata mode' && eventTime > skipTime &&
                                (eventStatus === 'detected' || eventStatus === 'parsed' || eventStatus === 'accepted' || eventStatus === 'error' || eventStatus === 'fallback' || eventStatus === 'empty');
                        });
                        if (sameStationLookupEvents.length) {
                            diagnosticAddCheck(checks, 'WARN', 'StationOnly lookup enforcement',
                                'The current station is configured as StationOnly, but newer metadata-reader events exist for this station after the most recent intentional-skip event. An already-running lookup or a separate metadata path may still be active; inspect timestamps in Recent metadata activity.');
                        } else {
                            diagnosticAddCheck(checks, 'PASS', 'StationOnly lookup enforcement',
                                'No newer metadata-reader activity is recorded for the current StationOnly station. The configured no-lookup rule appears to be taking effect.');
                        }
                    }
                    diagnosticAddCheck(checks, recentReaderEvents.length ? 'INFO' : traceMissingStatus, 'Recent metadata reader trace',
                        recentReaderEvents.length
                            ? recentReaderEvents.length + ' in-memory reader event(s) are available below, including detected/filtered titles and reader errors.'
                            : traceMissingStatus === 'WARN'
                                ? 'No reader events are recorded although a radio session/station appears active. Rerun in a few seconds; if still empty, check plugin startup and reader logs.'
                                : 'No reader events are recorded. This is normal before radio playback has started or after a fresh server restart.');
                    var shoutcast404Summary = diagnosticShoutcast404Summary(recentReaderEvents);
                    if (shoutcast404Summary) {
                        diagnosticAddCheck(checks, 'INFO', 'Shoutcast endpoint fallback', shoutcast404Summary);
                    }
                    var perf = diagnosticValue(health, 'Performance', 'performance') || null;
                    if (perf) {
                        var networkCount = Number(diagnosticValue(perf, 'NetworkLookupCount', 'networkLookupCount') || 0);
                        var averageNetworkMs = Number(diagnosticValue(perf, 'AverageNetworkLookupMs', 'averageNetworkLookupMs') || 0);
                        var maxNetworkMs = Number(diagnosticValue(perf, 'MaxNetworkLookupMs', 'maxNetworkLookupMs') || 0);
                        var ffprobeStarted = Number(diagnosticValue(perf, 'FfprobeStartedCount', 'ffprobeStartedCount') || 0);
                        var ffprobeAverage = Number(diagnosticValue(perf, 'AverageFfprobeDurationMs', 'averageFfprobeDurationMs') || 0);
                        var performanceInsights = diagnosticPerformanceInsights(perf);
                        var performanceDetail = 'Rolling in-memory window: ' + networkCount + ' network lookup(s), average/max uncached lookup ' + averageNetworkMs.toFixed(1) + '/' + maxNetworkMs.toFixed(1) + ' ms; ' + ffprobeStarted + ' FFprobe process launch(es), average ' + ffprobeAverage.toFixed(1) + ' ms.';
                        if (performanceInsights) {
                            performanceDetail += ' Cache hit rate=' + (performanceInsights.cacheHitRatePercent === null ? 'n/a' : performanceInsights.cacheHitRatePercent.toFixed(1) + '% (' + performanceInsights.cacheHits + '/' + performanceInsights.networkCount + ')') +
                                '; recent uncached p95=' + (performanceInsights.recentP95UncachedMs === null ? 'n/a' : performanceInsights.recentP95UncachedMs.toFixed(1) + ' ms') +
                                '; recent average Shoutcast/ICY=' + (performanceInsights.recentAverageShoutcastMs === null ? 'n/a' : performanceInsights.recentAverageShoutcastMs.toFixed(1) + ' ms') + '/' + (performanceInsights.recentAverageIcyMs === null ? 'n/a' : performanceInsights.recentAverageIcyMs.toFixed(1) + ' ms') +
                                '; recent results=' + performanceInsights.recentResultSummary + '.';
                        }
                        diagnosticAddCheck(checks, 'INFO', 'Performance measurements', performanceDetail);
                    } else {
                        diagnosticAddCheck(checks, 'INFO', 'Performance measurements', 'No performance measurements are available in this server response.');
                    }
                    diagnosticAddCheck(checks, 
                        diagnosticValue(health, 'ConfigurationAvailable', 'configurationAvailable') === true ? 'PASS' : 'FAIL',
                        'Plugin configuration',
                        diagnosticValue(health, 'ConfigurationAvailable', 'configurationAvailable') === true
                            ? 'Plugin configuration is available.'
                            : 'Configuration was not available to the loaded plugin.'
                    );
                    var playerBootstrapInstalled = diagnosticValue(health, 'PlayerIntegrationBootstrapInstalled', 'playerIntegrationBootstrapInstalled') === true;
                    var playerResourceEmbedded = diagnosticValue(health, 'PlayerIntegrationResourceEmbedded', 'playerIntegrationResourceEmbedded') === true;
                    var playerInstallStatus = String(diagnosticValue(health, 'PlayerIntegrationInstallStatus', 'playerIntegrationInstallStatus') || 'unknown');
                    var playerDeploymentReady = playerBootstrapInstalled && playerResourceEmbedded;
                    diagnosticAddCheck(checks, playerDeploymentReady ? 'PASS' : 'WARN', 'Native player integration deployment',
                        playerDeploymentReady
                            ? 'The DLL startup reference is installed and the player integration resource is embedded in RadioMeta.dll. The integration updates Emby native mini-player, full-player, and Dashboard display slots. It does not modify nowplayingbar.js or other Emby player modules.'
                            : 'The native player integration is not fully deployed. Bootstrap installed=' + playerBootstrapInstalled + '; embedded resource=' + playerResourceEmbedded + '; install status=' + playerInstallStatus + '. Check plugin startup logs and the Emby dashboard-ui folder.');

                    var browserPlayerBridge = null;
                    var bridgeLookupWindow = window;
                    for (var bridgeLookupDepth = 0; bridgeLookupDepth < 5; bridgeLookupDepth++) {
                        try {
                            browserPlayerBridge = bridgeLookupWindow.__radioMetaPlayerIntegration1368 || null;
                            if (browserPlayerBridge || !bridgeLookupWindow.parent || bridgeLookupWindow.parent === bridgeLookupWindow) break;
                            bridgeLookupWindow = bridgeLookupWindow.parent;
                        } catch (_) {
                            break;
                        }
                    }
                    // An older cached player script uses an older version key.
                    var stalePlayerScriptVersion = '';
                    if (!browserPlayerBridge) {
                        try {
                            Object.keys(window).forEach(function (key) {
                                if (/^__radioMetaPlayerIntegration\d+$/.test(key) && window[key] && window[key].scriptVersion) {
                                    stalePlayerScriptVersion = String(window[key].scriptVersion);
                                } else if (/^__radioMetaPlayerIntegration\d+$/.test(key) && !stalePlayerScriptVersion) {
                                    stalePlayerScriptVersion = 'an older version';
                                }
                            });
                        } catch (_) { stalePlayerScriptVersion = ''; }
                    } else if (browserPlayerBridge.scriptOutOfDate) {
                        stalePlayerScriptVersion = String(browserPlayerBridge.scriptVersion || '');
                    }
                    if (stalePlayerScriptVersion) {
                        diagnosticAddCheck(checks, 'WARN', 'Player script out of date',
                            'This browser is running a cached Radio Meta player script (' + stalePlayerScriptVersion +
                            ') that is older than the plugin on the server. Press Ctrl+F5 (on a phone, close and reopen the tab) to load the new version.');
                    }
                    var browserBridgeStarted = !!(browserPlayerBridge && browserPlayerBridge.started === true);
                    var browserModulesConnected = !!(browserPlayerBridge && browserPlayerBridge.modules &&
                        browserPlayerBridge.modules.currentPlayer && browserPlayerBridge.modules.playbackManager && browserPlayerBridge.modules.events);
                    // The players only get the song through Radio Meta's hook on Emby's
                    // display event; without it they show the station title.
                    var browserDisplayHookInPlace = !!(browserModulesConnected && browserPlayerBridge.eventTriggerWrapper &&
                        browserPlayerBridge.modules.events.trigger !== browserPlayerBridge.eventTriggerOriginal);
                    var browserBridgeStatus = browserBridgeStarted && browserModulesConnected
                        ? (browserDisplayHookInPlace ? 'PASS' : 'FAIL')
                        : (localRadioSession ? 'WARN' : 'INFO');
                    diagnosticAddCheck(checks, browserBridgeStatus, 'Native player browser bridge',
                        browserBridgeStarted && browserModulesConnected && browserDisplayHookInPlace
                            ? 'The DLL-embedded browser bridge is running and connected to Emby current-player, PlaybackManager, and event modules, and its hook on the player display is in place.'
                            : browserBridgeStarted && browserModulesConnected
                                ? 'The browser bridge is running, but its hook on Emby\'s player display is missing, so the players show the station title instead of the song. Radio Meta puts it back on its next check (within 2.5 seconds); rerun diagnostics. If this stays, press Ctrl+F5.'
                            : localRadioSession
                                ? 'This browser has an active Radio Meta session, but its embedded player bridge is not confirmed as running and connected. Restart the web app and rerun diagnostics.'
                                : 'The bridge is not visible in this page context. This is informational when diagnostics are viewed from another device or browser context.');
                    diagnosticAddCheck(checks, 
                        diagnosticValue(health, 'HistoryStoreInitialized', 'historyStoreInitialized') === true ? 'PASS' : 'WARN',
                        'History service',
                        diagnosticValue(health, 'HistoryStoreInitialized', 'historyStoreInitialized') === true
                            ? 'History store initialized.'
                            : 'History store is not initialized; check plugin startup logs.'
                    );
                    var autoFolder = diagnosticValue(health, 'AutomaticStationDetection', 'automaticStationDetection') === true;
                    var folderConfigured = diagnosticValue(health, 'StationFolderConfigured', 'stationFolderConfigured') === true;
                    var folderAvailable = diagnosticValue(health, 'StationFolderAvailable', 'stationFolderAvailable') === true;
                    diagnosticAddCheck(checks, 
                        autoFolder || (folderConfigured && folderAvailable) ? 'PASS' : 'FAIL',
                        'Station folder',
                        autoFolder
                            ? 'Automatic active-station detection is enabled; no fixed folder is required.'
                            : folderAvailable
                                ? 'Configured station folder is available to the Emby process.'
                                : 'Configured station folder was not found by the Emby process. Correct the path or enable automatic detection.'
                    );
                    diagnosticAddCheck(checks, 
                        diagnosticValue(health, 'FfprobeAvailable', 'ffprobeAvailable') === true ? 'PASS' : 'WARN',
                        'FFprobe',
                        diagnosticValue(health, 'FfprobeAvailable', 'ffprobeAvailable') === true
                            ? 'FFprobe is available to the server.'
                            : 'FFprobe was not found. It is optional; metadata sources that do not need it can still work.'
                    );
                    var serverStationDetected = diagnosticValue(health, 'CurrentlyPlayingStationDetected', 'currentlyPlayingStationDetected') === true;
                    diagnosticAddCheck(checks,
                        serverStationDetected ? 'PASS' : (activeRadioSessions.length ? 'WARN' : 'INFO'),
                        'Playback station detection',
                        serverStationDetected
                            ? 'Radio Meta observed station "' + (diagnosticValue(health, 'CurrentlyPlayingStationName', 'currentlyPlayingStationName') || 'unnamed station') +
                                '". Stream URL available: ' +
                                (diagnosticValue(health, 'CurrentlyPlayingStreamUrlAvailable', 'currentlyPlayingStreamUrlAvailable') === true ? 'yes' : 'no') + '.'
                            : activeRadioSessions.length
                                ? 'Radio Meta-bearing playback is visible, but the server has no recent station-capture record. Rerun after a few seconds; if it persists, inspect playback station detection.'
                                : 'No recent station capture is recorded. This is informational when no Radio Meta station is playing at diagnostic time.');
                    var trackCount = Number(diagnosticValue(health, 'CurrentTrackCount', 'currentTrackCount') || 0);
                    diagnosticAddCheck(checks, trackCount > 0 ? 'PASS' : (currentStationLookupDisabled ? 'INFO' : (activeRadioSessions.length || serverStationDetected ? 'WARN' : 'INFO')),
                        'Accepted metadata cache',
                        trackCount > 0
                            ? trackCount + ' accepted current-track record(s) are cached.'
                            : currentStationLookupDisabled
                                ? 'No accepted track metadata is cached, as expected: StationOnly is configured to skip metadata lookup for this station.'
                                : (activeRadioSessions.length || serverStationDetected)
                                    ? 'No accepted track metadata is cached although radio activity appears present. Wait a few seconds, then inspect the recent reader trace.'
                                    : 'No accepted track metadata is cached. This is normal before Radio Meta playback begins.');
                }

                if (serverInfoResult.ok && serverInfo) {
                    var embyVersion = String(diagnosticValue(serverInfo, 'Version', 'version') || 'unknown');
                    diagnosticAddCheck(checks, 'PASS', 'Emby server version', 'Emby reports version ' + embyVersion + '.');
                } else {
                    diagnosticAddCheck(checks, 'WARN', 'Emby server version', 'Could not read System/Info/Public; other checks may still be valid.');
                }

                if (tracksResult.ok && currentTrackData && !diagnosticValue(currentTrackData, 'Error', 'error')) {
                    diagnosticAddCheck(checks, 'PASS', 'Current-track API',
                        'The Radio Meta CurrentTracks endpoint responded (' + currentTracks.length + ' record(s)).');
                } else {
                    diagnosticAddCheck(checks, 'FAIL', 'Current-track API',
                        'Could not read Radio Meta CurrentTracks. Check that the plugin is loaded and review server logs.');
                }

                if (pathsResult.ok && pathData && !diagnosticValue(pathData, 'Error', 'error')) {
                    diagnosticAddCheck(checks, 'PASS', 'Settings API',
                        'The station-folder and FFprobe settings endpoint responded; path values are intentionally omitted from this report.');
                } else {
                    diagnosticAddCheck(checks, 'WARN', 'Settings API',
                        'The settings endpoint could not be checked. This is separate from current song metadata processing.');
                }

                if (sessionsResult.ok) {
                    diagnosticAddCheck(checks, 'PASS', 'Emby session API',
                        'The browser can read Emby sessions (' + sessions.length + ' session(s) visible).');
                    if (activeRadioSessions.length) {
                        diagnosticAddCheck(checks, 'PASS', 'Radio Meta session metadata',
                            activeRadioSessions.length + ' active session(s) expose at least one RadioMeta ProviderId.');
                    } else {
                        var serverSawStation = health && diagnosticValue(health, 'CurrentlyPlayingStationDetected', 'currentlyPlayingStationDetected') === true;
                        diagnosticAddCheck(checks, currentStationLookupDisabled ? 'INFO' : (serverSawStation ? 'WARN' : 'INFO'), 'Radio Meta session metadata',
                            currentStationLookupDisabled
                                ? 'No visible session exposes RadioMetaSong/Artist/Station, as expected: StationOnly intentionally clears injected song metadata and skips lookups.'
                                : serverSawStation
                                    ? 'The server recently detected a radio station, but no visible Emby session currently exposes RadioMetaSong/Artist/Station. Rerun during active playback; if it persists, inspect the recent reader trace.'
                                    : 'No active session currently exposes Radio Meta provider IDs. This is normal when no Radio Meta station is playing at diagnostic time.');
                    }
                } else {
                    diagnosticAddCheck(checks, 'FAIL', 'Emby session API',
                        'The browser could not read Emby sessions. Refresh Emby Web, sign in again if needed, and rerun diagnostics.');
                }

                if (localRadioSession) {
                    expectedTrack = { song: localRadioSession.song, artist: localRadioSession.artist, station: localRadioSession.station };
                    diagnosticAddCheck(checks, 
                        expectedTrack.song && expectedTrack.artist && expectedTrack.station ? 'PASS' : 'WARN',
                        'This browser session metadata',
                        String(diagnosticValue(localSession, 'Client', 'client') || 'Emby client') + ' / ' +
                            String(diagnosticValue(localSession, 'DeviceName', 'deviceName') || 'this browser') +
                            ': song=' + (expectedTrack.song || '(missing)') +
                            '; artist=' + (expectedTrack.artist || '(missing)') +
                            '; station=' + (expectedTrack.station || '(missing)') + '.'
                    );
                } else if (localSession) {
                    var localItem = diagnosticValue(localSession, 'NowPlayingItem', 'nowPlayingItem');
                    var localItemName = String(diagnosticValue(localItem, 'Name', 'name') || '');
                    var capturedStationName = String(diagnosticValue(health, 'CurrentlyPlayingStationName', 'currentlyPlayingStationName') || '');
                    var localItemMatchesCapturedStation = !!localItemName && !!capturedStationName &&
                        diagnosticNormalize(localItemName) === diagnosticNormalize(capturedStationName);
                    diagnosticAddCheck(checks, localItemMatchesCapturedStation ? 'WARN' : 'INFO', 'This browser session metadata',
                        localItemMatchesCapturedStation
                            ? 'This browser item matches the most recently detected station but has no Radio Meta provider IDs. If the song/artist should be available, inspect recent metadata reader events.'
                            : localItem
                                ? 'This browser is playing an item without Radio Meta provider IDs. That is normal for non-radio media; local player checks cannot confirm Radio Meta output unless this item is the active station.'
                                : 'This browser has no active Now Playing item. This is informational unless you expected this exact browser to be playing the station.');
                } else {
                    diagnosticAddCheck(checks, 'INFO', 'This browser session metadata',
                        'No visible Emby session matched this browser. This is normal when diagnostics are run from a settings page or a different device than the one playing radio; local player and Media Session checks cannot be verified from this page. Device IDs are not included in the report.');
                }

                var cacheCompareEntry = localRadioSession || (activeRadioSessions.length === 1 ? activeRadioSessions[0] : null);
                var acceptedCacheTracks = health ? (diagnosticValue(health, 'CurrentTracks', 'currentTracks') || []) : [];
                if (cacheCompareEntry && acceptedCacheTracks.length) {
                    var sessionSongKey = diagnosticNormalize(cacheCompareEntry.song);
                    var sessionArtistKey = diagnosticNormalize(cacheCompareEntry.artist);
                    var sessionStationKey = diagnosticNormalize(cacheCompareEntry.station);
                    var cacheMatch = acceptedCacheTracks.find(function (track) {
                        var cachedSong = diagnosticNormalize(diagnosticValue(track, 'SongTitle', 'songTitle'));
                        var cachedArtist = diagnosticNormalize(diagnosticValue(track, 'Artist', 'artist'));
                        var cachedStation = diagnosticNormalize(diagnosticValue(track, 'StationName', 'stationName'));
                        return cachedSong === sessionSongKey &&
                            cachedArtist === sessionArtistKey &&
                            (!sessionStationKey || !cachedStation || cachedStation === sessionStationKey);
                    });
                    diagnosticAddCheck(checks, cacheMatch ? 'PASS' : 'WARN',
                        'Plugin cache vs session',
                        cacheMatch
                            ? 'The accepted plugin track cache agrees with the session song and artist.'
                            : 'The plugin accepted-track cache does not currently match this session metadata. This may be a track-transition timing difference; wait a few seconds and rerun if the mismatch persists.');
                } else {
                    diagnosticAddCheck(checks, 'INFO', 'Plugin cache vs session',
                        'A session could not be matched to an accepted cache entry for a direct comparison.');
                }

                diagnosticAddCheck(checks, 'INFO', 'Native player visual verification',
                    'The diagnostic confirms DLL deployment and browser bridge connectivity, but does not measure final rendered pixels. Visual styling and station artwork should be checked directly in the mini-player, full player, and Dashboard after client or Emby updates.');

                if (!window.navigator || !('mediaSession' in window.navigator) || !window.navigator.mediaSession) {
                    diagnosticAddCheck(checks, localRadioSession ? 'WARN' : 'INFO', 'Browser Media Session',
                        localRadioSession
                            ? 'This active playback browser does not expose navigator.mediaSession, so Lock Screen/Control Center metadata cannot be inspected here.'
                            : 'This page does not expose navigator.mediaSession. This is not evidence of a failure unless this exact browser is the active radio player.');
                } else {
                    var mediaMetadata = window.navigator.mediaSession.metadata;
                    var mediaTitle = mediaMetadata ? String(mediaMetadata.title || '') : '';
                    var mediaArtist = mediaMetadata ? String(mediaMetadata.artist || '') : '';
                    if (!mediaMetadata) {
                        diagnosticAddCheck(checks, localRadioSession ? 'WARN' : 'INFO', 'Browser Media Session',
                            localRadioSession
                                ? 'This active radio browser has no Media Session metadata at the moment. Rerun after a song title and artist are accepted.'
                                : 'This page has no Media Session metadata. This is normal when playback is occurring on another device or browser.');
                    } else if (expectedTrack && expectedTrack.song && expectedTrack.artist) {
                        var mediaOk = diagnosticNormalize(mediaTitle) === diagnosticNormalize(expectedTrack.song) &&
                            diagnosticNormalize(mediaArtist) === diagnosticNormalize(expectedTrack.artist);
                        diagnosticAddCheck(checks, mediaOk ? 'PASS' : 'FAIL', 'Browser Media Session',
                            mediaOk ? 'Media Session title and artist match the current browser session.'
                                : 'Media Session mismatch. Expected "' + expectedTrack.song + '" by "' + expectedTrack.artist +
                                    '"; reported "' + mediaTitle + '" by "' + mediaArtist + '".');
                    } else {
                        diagnosticAddCheck(checks, 'INFO', 'Browser Media Session',
                            'Current Media Session title="' + mediaTitle + '", artist="' + mediaArtist +
                                '". Comparison requires a matching local Radio Meta session.');
                    }
                }

                var recentStationOperations = health
                    ? diagnosticValue(health, 'RecentStationOperations', 'recentStationOperations')
                    : null;
                if (!Array.isArray(recentStationOperations)) {
                    diagnosticAddCheck(checks, 'INFO', 'Station-file operation tracking',
                        'This server response does not include station-file operation history. Build/install the diagnostics-enabled plugin version and retry.');
                } else if (!recentStationOperations.length) {
                    diagnosticAddCheck(checks, 'INFO', 'Station-file operation tracking',
                        'No station create/edit/delete/proxy operation has been recorded since the plugin last started. The history is kept in memory and resets when Emby restarts.');
                } else {
                    var latestOperation = recentStationOperations[0] || {};
                    var latestFileStatus = String(diagnosticValue(latestOperation, 'FileChangeStatus', 'fileChangeStatus') || 'unknown');
                    var latestSidecarStatus = String(diagnosticValue(latestOperation, 'ProxySidecarStatus', 'proxySidecarStatus') || 'unknown');
                    var latestLibraryStatus = String(diagnosticValue(latestOperation, 'LibraryRefreshStatus', 'libraryRefreshStatus') || 'unknown');
                    var latestStationListStatus = String(diagnosticValue(latestOperation, 'StationListRefreshStatus', 'stationListRefreshStatus') || 'unknown');
                    var operationFailure = /failed|unconfirmed|not confirmed|incomplete|missing or invalid|not requested: no matching library|zero stations/i.test(latestFileStatus + ' ' + latestSidecarStatus + ' ' + latestLibraryStatus + ' ' + latestStationListStatus);
                    var operationPending = /pending|not verified|not attempted|not started|not run/i.test(latestLibraryStatus + ' ' + latestStationListStatus + ' ' + latestSidecarStatus);
                    var operationCheckStatus = operationFailure ? 'WARN' : (operationPending ? 'INFO' : 'PASS');
                    diagnosticAddCheck(checks, operationCheckStatus, 'Station-file operation tracking',
                        'Most recent action: ' + String(diagnosticValue(latestOperation, 'Operation', 'operation') || 'unknown') +
                        ' for ' + String(diagnosticValue(latestOperation, 'StationName', 'stationName') || 'unnamed station') +
                        '; file change=' + latestFileStatus + '; proxy sidecar=' + latestSidecarStatus +
                        '; library refresh=' + latestLibraryStatus + '; station-list refresh=' + latestStationListStatus +
                        '. Recent operation history contains ' + recentStationOperations.length + ' item(s).');
                }

                var proxyHealth = health ? diagnosticValue(health, 'Proxy', 'proxy') : null;
                if (!proxyHealth || typeof proxyHealth !== 'object') {
                    diagnosticAddCheck(checks, 'INFO', 'Proxy health',
                        'This server response does not include proxy health data. Build/install the diagnostics-enabled package and retry.');
                } else {
                    var proxyListenerRunning = diagnosticValue(proxyHealth, 'ListenerRunning', 'listenerRunning') === true;
                    var proxyFfmpegAvailable = diagnosticValue(proxyHealth, 'FfmpegExecutableAvailable', 'ffmpegExecutableAvailable') === true;
                    var proxyEnabledCount = Number(diagnosticValue(proxyHealth, 'EnabledStationCount', 'enabledStationCount') || 0);
                    var proxyInvalidCount = Number(diagnosticValue(proxyHealth, 'InvalidSidecarCount', 'invalidSidecarCount') || 0);
                    var proxyOrphanCount = Number(diagnosticValue(proxyHealth, 'OrphanSidecarCount', 'orphanSidecarCount') || 0);
                    var proxyMismatchCount = Number(diagnosticValue(proxyHealth, 'SidecarMismatchCount', 'sidecarMismatchCount') || 0);
                    var proxySidecarScanCompleted = diagnosticValue(proxyHealth, 'SidecarScanCompleted', 'sidecarScanCompleted') === true;
                    var proxyFolderAvailable = diagnosticValue(health, 'StationFolderAvailable', 'stationFolderAvailable') === true;
                    var proxyFolderConfigured = diagnosticValue(health, 'StationFolderConfigured', 'stationFolderConfigured') === true;
                    var proxyActiveClients = Number(diagnosticValue(proxyHealth, 'ActiveClients', 'activeClients') || 0);
                    var proxyMaxClients = Number(diagnosticValue(proxyHealth, 'MaxConcurrentClients', 'maxConcurrentClients') || 0);
                    var proxyActiveFfmpeg = Number(diagnosticValue(proxyHealth, 'ActiveFfmpegProcesses', 'activeFfmpegProcesses') || 0);
                    var proxyMaxFfmpeg = Number(diagnosticValue(proxyHealth, 'MaxConcurrentFfmpegProcesses', 'maxConcurrentFfmpegProcesses') || 0);
                    var proxySidecarIssues = proxyInvalidCount + proxyOrphanCount + proxyMismatchCount;
                    var proxyCheckStatus = 'INFO';
                    var proxyCheckMessage = String(diagnosticValue(proxyHealth, 'ListenerStatus', 'listenerStatus') || 'Proxy listener state unavailable') +
                        '; proxy-enabled stations=' + proxyEnabledCount + '; FFmpeg available=' + (proxyFfmpegAvailable ? 'yes' : 'no') +
                        '; sidecar scan=' + String(diagnosticValue(proxyHealth, 'SidecarScanStatus', 'sidecarScanStatus') || 'unknown') + '.';
                    if (proxySidecarIssues > 0 || (proxyEnabledCount > 0 && (!proxyListenerRunning || !proxyFfmpegAvailable)) ||
                        (proxyFolderConfigured && !proxyFolderAvailable) || (!proxySidecarScanCompleted && proxyFolderAvailable) ||
                        (proxyMaxClients > 0 && proxyActiveClients > proxyMaxClients) || (proxyMaxFfmpeg > 0 && proxyActiveFfmpeg > proxyMaxFfmpeg)) {
                        proxyCheckStatus = 'WARN';
                    } else if (proxyListenerRunning && proxySidecarScanCompleted) {
                        proxyCheckStatus = 'PASS';
                    }
                    proxyCheckMessage += ' Active clients=' + proxyActiveClients + '/' + proxyMaxClients +
                        '; active FFmpeg processes=' + proxyActiveFfmpeg + '/' + proxyMaxFfmpeg +
                        '; accepted connections since startup=' + Number(diagnosticValue(proxyHealth, 'TotalClientConnectionsSinceStart', 'totalClientConnectionsSinceStart') || 0) +
                        '; FFmpeg starts=' + Number(diagnosticValue(proxyHealth, 'FfmpegStartedProcessesSinceStart', 'ffmpegStartedProcessesSinceStart') || 0) +
                        '; audio responses=' + Number(diagnosticValue(proxyHealth, 'SuccessfulAudioResponsesSinceStart', 'successfulAudioResponsesSinceStart') || 0) +
                        '; startup failures=' + Number(diagnosticValue(proxyHealth, 'FfmpegStartupFailuresSinceStart', 'ffmpegStartupFailuresSinceStart') || 0) + '.';
                    if (!proxyListenerRunning && proxyEnabledCount === 0) {
                        proxyCheckMessage += ' No proxied stations are currently inventoried; a stopped proxy is not necessarily a playback issue for direct stations.';
                    }
                    diagnosticAddCheck(checks, proxyCheckStatus, 'Proxy health', proxyCheckMessage);
                }

                var runtimeComponents = health ? diagnosticValue(health, 'RuntimeComponents', 'runtimeComponents') : null;
                if (!runtimeComponents || typeof runtimeComponents !== 'object') {
                    diagnosticAddCheck(checks, 'INFO', 'Background component health',
                        'This server response does not include background component start state.');
                } else {
                    var stationCaptureStarted = diagnosticValue(runtimeComponents, 'StationCaptureStarted', 'stationCaptureStarted') === true;
                    var sessionPublisherStarted = diagnosticValue(runtimeComponents, 'SessionMetadataPublisherStarted', 'sessionMetadataPublisherStarted') === true;
                    var historyStoreStarted = diagnosticValue(runtimeComponents, 'HistoryStoreInitialized', 'historyStoreInitialized') === true;
                    var componentStatus = stationCaptureStarted && sessionPublisherStarted && historyStoreStarted ? 'PASS' : 'WARN';
                    diagnosticAddCheck(checks, componentStatus, 'Background component health',
                        'Playback station capture=' + (stationCaptureStarted ? 'started' : 'NOT STARTED') +
                        '; session metadata publisher=' + (sessionPublisherStarted ? 'started' : 'NOT STARTED') +
                        '; history store=' + (historyStoreStarted ? 'initialized' : 'NOT INITIALIZED') + '.');
                }

                var metadataCache = health ? diagnosticValue(health, 'MetadataCache', 'metadataCache') : null;
                if (!metadataCache || typeof metadataCache !== 'object') {
                    diagnosticAddCheck(checks, 'INFO', 'Metadata cache health',
                        'This server response does not include metadata-cache counts.');
                } else {
                    var probeCacheEntries = Number(diagnosticValue(metadataCache, 'ProbeCacheEntries', 'probeCacheEntries') || 0);
                    var probeCacheMax = Number(diagnosticValue(metadataCache, 'ProbeCacheMaximumEntries', 'probeCacheMaximumEntries') || 0);
                    var networkCacheEntries = Number(diagnosticValue(metadataCache, 'NetworkCacheEntries', 'networkCacheEntries') || 0);
                    var networkCacheMax = Number(diagnosticValue(metadataCache, 'NetworkCacheMaximumEntries', 'networkCacheMaximumEntries') || 0);
                    var negativeCacheEntries = Number(diagnosticValue(metadataCache, 'UnsupportedShoutcastEndpointEntries', 'unsupportedShoutcastEndpointEntries') || 0);
                    var negativeCacheMax = Number(diagnosticValue(metadataCache, 'UnsupportedShoutcastEndpointMaximumEntries', 'unsupportedShoutcastEndpointMaximumEntries') || 0);
                    var cacheOverLimit = (probeCacheMax > 0 && probeCacheEntries > probeCacheMax) ||
                        (networkCacheMax > 0 && networkCacheEntries > networkCacheMax) ||
                        (negativeCacheMax > 0 && negativeCacheEntries > negativeCacheMax);
                    diagnosticAddCheck(checks, cacheOverLimit ? 'WARN' : 'PASS', 'Metadata cache health',
                        'Probe cache=' + probeCacheEntries + '/' + probeCacheMax + ' (fresh=' + Number(diagnosticValue(metadataCache, 'ProbeCacheFreshEntries', 'probeCacheFreshEntries') || 0) +
                        ', expired=' + Number(diagnosticValue(metadataCache, 'ProbeCacheExpiredEntries', 'probeCacheExpiredEntries') || 0) +
                        ', TTL=' + Number(diagnosticValue(metadataCache, 'ProbeCacheDurationSeconds', 'probeCacheDurationSeconds') || 0) + 's); network cache=' + networkCacheEntries + '/' + networkCacheMax +
                        ' (fresh=' + Number(diagnosticValue(metadataCache, 'NetworkCacheFreshEntries', 'networkCacheFreshEntries') || 0) +
                        ', expired=' + Number(diagnosticValue(metadataCache, 'NetworkCacheExpiredEntries', 'networkCacheExpiredEntries') || 0) +
                        ', TTL=' + Number(diagnosticValue(metadataCache, 'NetworkCacheDurationSeconds', 'networkCacheDurationSeconds') || 0) + 's); persistent station-specific Shoutcast endpoint records=' +
                        Number(diagnosticValue(metadataCache, 'UnsupportedShoutcastEndpointActiveEntries', 'unsupportedShoutcastEndpointActiveEntries') || 0) + '/' + negativeCacheEntries +
                        ' blocked (recovery-ready=' + Number(diagnosticValue(metadataCache, 'UnsupportedShoutcastEndpointExpiredEntries', 'unsupportedShoutcastEndpointExpiredEntries') || 0) +
                        '). Endpoint records include automatic/manual blocks and transient retry backoff; auto-block recovery requires 24 hours plus 320 uncached station lookups. Stream URLs and cache keys are omitted.');
                }

                if (metadataCache && typeof metadataCache === 'object') {
                    var routingPersistenceEnabled = diagnosticValue(metadataCache, 'RoutingStatePersistenceEnabled', 'routingStatePersistenceEnabled') === true;
                    var routingPersistenceHealthyValue = diagnosticValue(metadataCache, 'RoutingStatePersistenceHealthy', 'routingStatePersistenceHealthy');
                    var routingPersistenceHealthy = routingPersistenceHealthyValue === true;
                    var routingStateStatus = routingPersistenceEnabled && routingPersistenceHealthy ? 'PASS' :
                        (routingPersistenceEnabled && routingPersistenceHealthyValue === false ? 'WARN' : 'INFO');
                    var routeStateCount = Number(diagnosticValue(metadataCache, 'PersistentAdaptiveStationRoutingEntries', 'persistentAdaptiveStationRoutingEntries') || 0);
                    var endpointStateCount = Number(diagnosticValue(metadataCache, 'PersistentEndpointStateEntries', 'persistentEndpointStateEntries') || 0);
                    var autoBlockedCount = Number(diagnosticValue(metadataCache, 'AutomaticallyBlockedEndpointEntries', 'automaticallyBlockedEndpointEntries') || 0);
                    var manualBlockedCount = Number(diagnosticValue(metadataCache, 'ManuallyBlockedEndpointEntries', 'manuallyBlockedEndpointEntries') || 0);
                    var backoffCount = Number(diagnosticValue(metadataCache, 'EndpointBackoffEntries', 'endpointBackoffEntries') || 0);
                    var readyRecoveryCount = Number(diagnosticValue(metadataCache, 'EndpointsReadyForRecoveryProbe', 'endpointsReadyForRecoveryProbe') || 0);
                    var routeRecheckMin = Number(diagnosticValue(metadataCache, 'RouteRecheckInitialLookups', 'routeRecheckInitialLookups') || 10);
                    var routeRecheckMax = Number(diagnosticValue(metadataCache, 'RouteRecheckMaximumLookups', 'routeRecheckMaximumLookups') || 80);
                    var recoveryLookups = Number(diagnosticValue(metadataCache, 'EndpointRecoveryLookupThreshold', 'endpointRecoveryLookupThreshold') || 320);
                    var recoveryHours = Number(diagnosticValue(metadataCache, 'EndpointPermanentRecoveryHours', 'endpointPermanentRecoveryHours') || 24);
                    var backoffFirst = Number(diagnosticValue(metadataCache, 'TransientBackoffFirstLookups', 'transientBackoffFirstLookups') || 10);
                    var backoffMax = Number(diagnosticValue(metadataCache, 'TransientBackoffMaximumLookups', 'transientBackoffMaximumLookups') || 80);
                    var lastPersisted = diagnosticValue(metadataCache, 'RoutingStateLastPersistedUtc', 'routingStateLastPersistedUtc');
                    var persistenceError = String(diagnosticValue(metadataCache, 'RoutingStatePersistenceError', 'routingStatePersistenceError') || 'none');
                    diagnosticAddCheck(checks, routingStateStatus, 'Persistent adaptive routing and endpoint recovery',
                        'Persistence=' + (routingPersistenceEnabled ? (routingPersistenceHealthy ? 'healthy' : 'ERROR: ' + persistenceError) : 'unavailable') +
                        '; remembered station preferences=' + routeStateCount +
                        '; endpoint state entries=' + endpointStateCount +
                        '; automatic blocks=' + autoBlockedCount +
                        '; manual blocks=' + manualBlockedCount +
                        '; transient endpoints in backoff=' + backoffCount +
                        '; automatic blocks ready for a recovery probe=' + readyRecoveryCount +
                        '. Transient retry intervals=' + backoffFirst + '/20/40/' + backoffMax + ' eligible uncached lookups; permanent-ish endpoint recovery requires ' + recoveryHours +
                        ' hours and ' + recoveryLookups + ' eligible lookups. Preferred-source rechecks grow from ' + routeRecheckMin + ' to ' + routeRecheckMax +
                        ' lookups after consistent wins. State checkpoint time=' + (lastPersisted ? String(lastPersisted) : 'not yet saved') +
                        '. Station paths may be stored in the state XML; stream URLs/tokens are never included in this report.');
                }

                var artworkDownloads = health ? diagnosticValue(health, 'ArtworkDownloads', 'artworkDownloads') : null;
                if (!artworkDownloads || typeof artworkDownloads !== 'object') {
                    diagnosticAddCheck(checks, 'INFO', 'Artwork download health',
                        'This server response does not include artwork-download counters.');
                } else {
                    var artworkAttempts = Number(diagnosticValue(artworkDownloads, 'DownloadAttemptsSinceStart', 'downloadAttemptsSinceStart') || 0);
                    var artworkValidated = Number(diagnosticValue(artworkDownloads, 'ValidatedDownloadsSinceStart', 'validatedDownloadsSinceStart') || 0);
                    var artworkFailed = Number(diagnosticValue(artworkDownloads, 'FailedDownloadsSinceStart', 'failedDownloadsSinceStart') || 0);
                    var artworkLastStatus = String(diagnosticValue(artworkDownloads, 'LastDownloadStatus', 'lastDownloadStatus') || 'not reported');
                    var artworkLastFailed = artworkLastStatus.toLowerCase().indexOf('failed') >= 0;
                    diagnosticAddCheck(checks, artworkLastFailed ? 'WARN' : 'INFO', 'Artwork download health',
                        'Attempts=' + artworkAttempts + '; validated=' + artworkValidated + '; failed=' + artworkFailed +
                        '; most recent result=' + artworkLastStatus + '. Counts cover explicit logo URL download/validation attempts since plugin start, not local artwork display.');
                }

                var stationArtwork = health ? diagnosticValue(health, 'StationArtworkInventory', 'stationArtworkInventory') : null;
                if (!stationArtwork || typeof stationArtwork !== 'object') {
                    diagnosticAddCheck(checks, 'INFO', 'Local station artwork inventory',
                        'This server response does not include local artwork inventory.');
                } else {
                    var artworkInventoryDone = diagnosticValue(stationArtwork, 'Completed', 'completed') === true;
                    var artworkInventoryStatus = String(diagnosticValue(stationArtwork, 'Status', 'status') || 'not checked');
                    var automaticFolderMode = artworkInventoryStatus.toLowerCase().indexOf('automatic station-folder mode') >= 0;
                    var artworkInventoryCheckStatus = artworkInventoryDone ? 'INFO' : (automaticFolderMode ? 'INFO' : 'WARN');
                    diagnosticAddCheck(checks, artworkInventoryCheckStatus, 'Local station artwork inventory',
                        artworkInventoryStatus + ' Scanned station files=' + Number(diagnosticValue(stationArtwork, 'ScannedStationFiles', 'scannedStationFiles') || 0) +
                        '; with artwork=' + Number(diagnosticValue(stationArtwork, 'StationFilesWithArtwork', 'stationFilesWithArtwork') || 0) +
                        '; without artwork=' + Number(diagnosticValue(stationArtwork, 'StationFilesWithoutArtwork', 'stationFilesWithoutArtwork') || 0) +
                        '; scan limit=' + Number(diagnosticValue(stationArtwork, 'SafetyLimit', 'safetyLimit') || 0) + '. Missing artwork is informational, not a playback failure.');
                }

                function diagnosticMemoryMiB(value) {
                    return value === null || value === undefined || !isFinite(Number(value)) ? 'n/a' : (Number(value) / 1048576).toFixed(1) + ' MiB';
                }
                var memory = health ? diagnosticValue(health, 'Memory', 'memory') : null;
                if (!memory || typeof memory !== 'object' || diagnosticValue(memory, 'Available', 'available') !== true) {
                    diagnosticAddCheck(checks, 'INFO', 'Memory trend monitor',
                        'This server response does not include memory telemetry. Install a Radio Meta build with the memory trend monitor to enable this check.');
                } else {
                    var memorySamples = Number(diagnosticValue(memory, 'RetainedSampleCount', 'retainedSampleCount') || 0);
                    var memoryWindowMinutes = Number(diagnosticValue(memory, 'ObservedWindowMinutes', 'observedWindowMinutes') || 0);
                    var memoryPotentialGrowth = diagnosticValue(memory, 'PotentialGrowthDetected', 'potentialGrowthDetected') === true;
                    var memoryReady = diagnosticValue(memory, 'TrendAssessmentReady', 'trendAssessmentReady') === true;
                    var memoryTrendAssessment = String(diagnosticValue(memory, 'TrendAssessment', 'trendAssessment') || 'No assessment was returned.');
                    var memoryWorkingSet = diagnosticValue(memory, 'CurrentWorkingSetBytes', 'currentWorkingSetBytes');
                    var memoryPrivate = diagnosticValue(memory, 'CurrentPrivateMemoryBytes', 'currentPrivateMemoryBytes');
                    var memoryManaged = Number(diagnosticValue(memory, 'CurrentManagedHeapBytes', 'currentManagedHeapBytes') || 0);
                    diagnosticAddCheck(checks, memoryPotentialGrowth ? 'WARN' : (memoryReady ? 'PASS' : 'INFO'), 'Memory trend monitor',
                        'Process working set=' + diagnosticMemoryMiB(memoryWorkingSet) + '; private memory=' + diagnosticMemoryMiB(memoryPrivate) +
                        '; managed heap=' + diagnosticMemoryMiB(memoryManaged) + '; samples=' + memorySamples + '/' + Number(diagnosticValue(memory, 'MaximumRetainedSamples', 'maximumRetainedSamples') || 0) +
                        '; window=' + memoryWindowMinutes.toFixed(1) + ' min; sample interval=' + Number(diagnosticValue(memory, 'SamplingIntervalSeconds', 'samplingIntervalSeconds') || 0) + ' s. ' +
                        memoryTrendAssessment + ' Metrics are process-wide and shared with Emby and all plugins.');
                }

                var headerLines = [
                    'RADIO META DIAGNOSTIC REPORT',
                    'Generated (UTC): ' + startedAt.toISOString(),
                    'Emby server version: ' + (serverInfo ? String(diagnosticValue(serverInfo, 'Version', 'version') || 'unknown') : 'unknown'),
                    'Plugin version (reported): ' + (health ? String(diagnosticValue(health, 'PluginVersion', 'pluginVersion') || 'unknown') : 'health endpoint unavailable'),
                    'Page path: ' + pagePath,
                    'Browser: ' + userAgent,
                    'Local Emby session matched: ' + (localSession ? 'yes' : 'no'),
                    'Local session has Now Playing item: ' + (localSession && diagnosticValue(localSession, 'NowPlayingItem', 'nowPlayingItem') ? 'yes' : 'no'),
                    'Local session has Radio Meta metadata: ' + (localRadioSession ? 'yes' : 'no'),
                    'Current accepted tracks: ' + (health ? String(diagnosticValue(health, 'CurrentTrackCount', 'currentTrackCount') || 0) : 'unknown'),
                    'Radio Meta-bearing Emby sessions: ' + activeRadioSessions.length
                ];

                if (health) {
                    headerLines.push('Plugin configuration available: ' +
                        (diagnosticValue(health, 'ConfigurationAvailable', 'configurationAvailable') === true ? 'yes' : 'no'));
                    var healthTracks = diagnosticValue(health, 'CurrentTracks', 'currentTracks') || [];
                    if (healthTracks.length) {
                        headerLines.push('Recent accepted metadata (up to 10):');
                        healthTracks.slice(0, 10).forEach(function (track) {
                            headerLines.push('  ' +
                                String(diagnosticValue(track, 'StationName', 'stationName') || 'Unknown station') + ' | ' +
                                String(diagnosticValue(track, 'SongTitle', 'songTitle') || '(no song)') + ' | ' +
                                String(diagnosticValue(track, 'Artist', 'artist') || '(no artist)') + ' | source ' +
                                String(diagnosticValue(track, 'Source', 'source') || 'unknown') + ' | updated ' +
                                String(diagnosticValue(track, 'UpdatedAt', 'updatedAt') || 'unknown'));
                        });
                    }
                    var settingsSaves = diagnosticValue(health, 'RecentSettingsSaves', 'recentSettingsSaves');
                    if (Array.isArray(settingsSaves)) {
                        headerLines.push('Recent settings saves (in-memory since start; paths omitted; also in the Emby server log):');
                        if (!settingsSaves.length) {
                            headerLines.push('  No settings saves since Emby started.');
                        } else {
                            settingsSaves.forEach(function (save) {
                                headerLines.push('  ' +
                                    String(diagnosticValue(save, 'TimestampUtc', 'timestampUtc') || 'time unknown') + ' | ' +
                                    String(diagnosticValue(save, 'Device', 'device') || 'unknown device') +
                                    ' | station folder ' + String(diagnosticValue(save, 'StationFolder', 'stationFolder') || '?') +
                                    ' | FFprobe path ' + String(diagnosticValue(save, 'FfprobePath', 'ffprobePath') || '?') +
                                    ' | adaptive routing ' + String(diagnosticValue(save, 'AdaptiveRouting', 'adaptiveRouting') || '?') +
                                    ' | outside folder ' + String(diagnosticValue(save, 'StationsOutsideFolder', 'stationsOutsideFolder') || '?') +
                                    ' | ' + String(diagnosticValue(save, 'Result', 'result') || ''));
                            });
                        }
                    }
                    var operationReport = diagnosticValue(health, 'RecentStationOperations', 'recentStationOperations');
                    if (Array.isArray(operationReport)) {
                        headerLines.push('Recent station-file operations (in-memory; paths and URLs omitted):');
                        if (!operationReport.length) {
                            headerLines.push('  No station create/edit/delete/proxy operations recorded since plugin startup.');
                        } else {
                            operationReport.slice(0, 12).forEach(function (operation) {
                                headerLines.push('  ' +
                                    String(diagnosticValue(operation, 'TimestampUtc', 'timestampUtc') || 'time unknown') + ' | ' +
                                    String(diagnosticValue(operation, 'Operation', 'operation') || 'unknown operation') + ' | ' +
                                    String(diagnosticValue(operation, 'StationName', 'stationName') || 'unnamed station') +
                                    ' | file=' + String(diagnosticValue(operation, 'FileChangeStatus', 'fileChangeStatus') || 'unknown') +
                                    ' | proxy sidecar=' + String(diagnosticValue(operation, 'ProxySidecarStatus', 'proxySidecarStatus') || 'unknown') +
                                    ' | library refresh=' + String(diagnosticValue(operation, 'LibraryRefreshStatus', 'libraryRefreshStatus') || 'unknown') +
                                    ' | station-list refresh=' + String(diagnosticValue(operation, 'StationListRefreshStatus', 'stationListRefreshStatus') || 'unknown') +
                                    ' | ' + String(diagnosticValue(operation, 'Details', 'details') || ''));
                            });
                        }
                    }
                }
                var proxyReportData = health ? diagnosticValue(health, 'Proxy', 'proxy') : null;
                if (proxyReportData && typeof proxyReportData === 'object') {
                    headerLines.push('Proxy health (privacy-safe; no paths, URLs, or tokens): status=' +
                        String(diagnosticValue(proxyReportData, 'ListenerStatus', 'listenerStatus') || 'unknown') +
                        '; bind=' + String(diagnosticValue(proxyReportData, 'BindScope', 'bindScope') || 'unknown') +
                        ' (' + String(diagnosticValue(proxyReportData, 'BindAddress', 'bindAddress') || 'unknown') + ')' +
                        '; port=' + Number(diagnosticValue(proxyReportData, 'Port', 'port') || 0) +
                        '; FFmpeg available=' + (diagnosticValue(proxyReportData, 'FfmpegExecutableAvailable', 'ffmpegExecutableAvailable') === true ? 'yes' : 'no') +
                        '; enabled station files=' + Number(diagnosticValue(proxyReportData, 'EnabledStationCount', 'enabledStationCount') || 0) +
                        '; sidecars=' + Number(diagnosticValue(proxyReportData, 'ProxySidecarCount', 'proxySidecarCount') || 0) +
                        '; invalid=' + Number(diagnosticValue(proxyReportData, 'InvalidSidecarCount', 'invalidSidecarCount') || 0) +
                        '; orphaned=' + Number(diagnosticValue(proxyReportData, 'OrphanSidecarCount', 'orphanSidecarCount') || 0) +
                        '; mismatched=' + Number(diagnosticValue(proxyReportData, 'SidecarMismatchCount', 'sidecarMismatchCount') || 0) +
                        '; inventory=' + String(diagnosticValue(proxyReportData, 'SidecarScanStatus', 'sidecarScanStatus') || 'unknown'));
                    headerLines.push('Proxy activity since plugin start: accepted client connections=' + Number(diagnosticValue(proxyReportData, 'TotalClientConnectionsSinceStart', 'totalClientConnectionsSinceStart') || 0) +
                        '; FFmpeg starts attempted=' + Number(diagnosticValue(proxyReportData, 'FfmpegStartAttemptsSinceStart', 'ffmpegStartAttemptsSinceStart') || 0) +
                        '; FFmpeg starts=' + Number(diagnosticValue(proxyReportData, 'FfmpegStartedProcessesSinceStart', 'ffmpegStartedProcessesSinceStart') || 0) +
                        '; audio responses=' + Number(diagnosticValue(proxyReportData, 'SuccessfulAudioResponsesSinceStart', 'successfulAudioResponsesSinceStart') || 0) +
                        '; startup failures=' + Number(diagnosticValue(proxyReportData, 'FfmpegStartupFailuresSinceStart', 'ffmpegStartupFailuresSinceStart') || 0) +
                        '; active clients=' + Number(diagnosticValue(proxyReportData, 'ActiveClients', 'activeClients') || 0) + '/' + Number(diagnosticValue(proxyReportData, 'MaxConcurrentClients', 'maxConcurrentClients') || 0) +
                        '; active FFmpeg processes=' + Number(diagnosticValue(proxyReportData, 'ActiveFfmpegProcesses', 'activeFfmpegProcesses') || 0) + '/' + Number(diagnosticValue(proxyReportData, 'MaxConcurrentFfmpegProcesses', 'maxConcurrentFfmpegProcesses') || 0));
                }

                var runtimeComponentReport = health ? diagnosticValue(health, 'RuntimeComponents', 'runtimeComponents') : null;
                if (runtimeComponentReport && typeof runtimeComponentReport === 'object') {
                    headerLines.push('Background component health: station capture=' +
                        (diagnosticValue(runtimeComponentReport, 'StationCaptureStarted', 'stationCaptureStarted') === true ? 'started' : 'not started') +
                        '; session metadata publisher=' +
                        (diagnosticValue(runtimeComponentReport, 'SessionMetadataPublisherStarted', 'sessionMetadataPublisherStarted') === true ? 'started' : 'not started') +
                        '; history store=' +
                        (diagnosticValue(runtimeComponentReport, 'HistoryStoreInitialized', 'historyStoreInitialized') === true ? 'initialized' : 'not initialized'));
                }
                var metadataCacheReport = health ? diagnosticValue(health, 'MetadataCache', 'metadataCache') : null;
                if (metadataCacheReport && typeof metadataCacheReport === 'object') {
                    headerLines.push('Metadata cache health (counts only): probe=' + Number(diagnosticValue(metadataCacheReport, 'ProbeCacheEntries', 'probeCacheEntries') || 0) +
                        '/' + Number(diagnosticValue(metadataCacheReport, 'ProbeCacheMaximumEntries', 'probeCacheMaximumEntries') || 0) +
                        '; fresh=' + Number(diagnosticValue(metadataCacheReport, 'ProbeCacheFreshEntries', 'probeCacheFreshEntries') || 0) +
                        '; expired=' + Number(diagnosticValue(metadataCacheReport, 'ProbeCacheExpiredEntries', 'probeCacheExpiredEntries') || 0) +
                        '; network=' + Number(diagnosticValue(metadataCacheReport, 'NetworkCacheEntries', 'networkCacheEntries') || 0) +
                        '/' + Number(diagnosticValue(metadataCacheReport, 'NetworkCacheMaximumEntries', 'networkCacheMaximumEntries') || 0) +
                        '; fresh=' + Number(diagnosticValue(metadataCacheReport, 'NetworkCacheFreshEntries', 'networkCacheFreshEntries') || 0) +
                        '; expired=' + Number(diagnosticValue(metadataCacheReport, 'NetworkCacheExpiredEntries', 'networkCacheExpiredEntries') || 0) +
                        '; unsupported Shoutcast endpoints active=' + Number(diagnosticValue(metadataCacheReport, 'UnsupportedShoutcastEndpointActiveEntries', 'unsupportedShoutcastEndpointActiveEntries') || 0) +
                        '/' + Number(diagnosticValue(metadataCacheReport, 'UnsupportedShoutcastEndpointEntries', 'unsupportedShoutcastEndpointEntries') || 0) +
                        '; expired=' + Number(diagnosticValue(metadataCacheReport, 'UnsupportedShoutcastEndpointExpiredEntries', 'unsupportedShoutcastEndpointExpiredEntries') || 0));
                }
                var memoryReport = diagnosticValue(health, 'Memory', 'memory');
                    if (memoryReport && typeof memoryReport === 'object') {
                        headerLines.push('Memory trend monitor (process-wide; shared by Emby and all plugins; no forced GC): sampling=' +
                            (diagnosticValue(memoryReport, 'SamplingEnabled', 'samplingEnabled') === true ? 'enabled' : 'disabled') +
                            '; interval=' + Number(diagnosticValue(memoryReport, 'SamplingIntervalSeconds', 'samplingIntervalSeconds') || 0) + 's' +
                            '; retained=' + Number(diagnosticValue(memoryReport, 'RetainedSampleCount', 'retainedSampleCount') || 0) + '/' + Number(diagnosticValue(memoryReport, 'MaximumRetainedSamples', 'maximumRetainedSamples') || 0) +
                            '; observed window=' + Number(diagnosticValue(memoryReport, 'ObservedWindowMinutes', 'observedWindowMinutes') || 0).toFixed(1) + ' minutes' +
                            '; oldest=' + String(diagnosticValue(memoryReport, 'FirstSampleAtUtc', 'firstSampleAtUtc') || 'not recorded') +
                            '; newest=' + String(diagnosticValue(memoryReport, 'LatestSampleAtUtc', 'latestSampleAtUtc') || 'not recorded'));
                        headerLines.push('Memory current: working set=' + diagnosticMemoryMiB(diagnosticValue(memoryReport, 'CurrentWorkingSetBytes', 'currentWorkingSetBytes')) +
                            '; private=' + diagnosticMemoryMiB(diagnosticValue(memoryReport, 'CurrentPrivateMemoryBytes', 'currentPrivateMemoryBytes')) +
                            '; managed heap=' + diagnosticMemoryMiB(diagnosticValue(memoryReport, 'CurrentManagedHeapBytes', 'currentManagedHeapBytes')) +
                            '; cumulative allocated=' + diagnosticMemoryMiB(diagnosticValue(memoryReport, 'CurrentTotalAllocatedBytesSinceProcessStart', 'currentTotalAllocatedBytesSinceProcessStart')) +
                            '; threads=' + (diagnosticValue(memoryReport, 'CurrentProcessThreadCount', 'currentProcessThreadCount') == null ? 'n/a' : String(diagnosticValue(memoryReport, 'CurrentProcessThreadCount', 'currentProcessThreadCount'))) +
                            '; handles=' + (diagnosticValue(memoryReport, 'CurrentProcessHandleCount', 'currentProcessHandleCount') == null ? 'n/a' : String(diagnosticValue(memoryReport, 'CurrentProcessHandleCount', 'currentProcessHandleCount'))) +
                            '; GC collections Gen0/1/2=' + Number(diagnosticValue(memoryReport, 'CurrentGen0Collections', 'currentGen0Collections') || 0) + '/' +
                            Number(diagnosticValue(memoryReport, 'CurrentGen1Collections', 'currentGen1Collections') || 0) + '/' + Number(diagnosticValue(memoryReport, 'CurrentGen2Collections', 'currentGen2Collections') || 0));
                        headerLines.push('Memory change oldest-to-current: working set=' + diagnosticMemoryMiB(diagnosticValue(memoryReport, 'WorkingSetChangeFromFirstBytes', 'workingSetChangeFromFirstBytes')) +
                            '; private=' + diagnosticMemoryMiB(diagnosticValue(memoryReport, 'PrivateMemoryChangeFromFirstBytes', 'privateMemoryChangeFromFirstBytes')) +
                            '; managed heap=' + diagnosticMemoryMiB(diagnosticValue(memoryReport, 'ManagedHeapChangeFromFirstBytes', 'managedHeapChangeFromFirstBytes')) +
                            '; peaks: working set=' + diagnosticMemoryMiB(diagnosticValue(memoryReport, 'PeakWorkingSetBytes', 'peakWorkingSetBytes')) +
                            ', private=' + diagnosticMemoryMiB(diagnosticValue(memoryReport, 'PeakPrivateMemoryBytes', 'peakPrivateMemoryBytes')) +
                            ', managed heap=' + diagnosticMemoryMiB(diagnosticValue(memoryReport, 'PeakManagedHeapBytes', 'peakManagedHeapBytes')) + '.');
                        headerLines.push('Memory assessment: ' + String(diagnosticValue(memoryReport, 'TrendAssessment', 'trendAssessment') || 'not available'));
                        headerLines.push('Memory warning thresholds: assessed after at least 60 minutes and 13 periodic samples; private-memory growth >=128 MiB and >=20%, or managed-heap growth >=64 MiB and >=25%, compared with the oldest retained sample (up to seven days). Samples are held in RAM only and reset when Emby restarts.');
                        var memorySamplesForReport = diagnosticValue(memoryReport, 'RecentSamples', 'recentSamples') || [];
                        if (memorySamplesForReport.length) {
                            headerLines.push('Memory trend samples (hourly across retained history plus most recent four hours at five-minute resolution; UTC; MiB):');
                            memorySamplesForReport.forEach(function (sample) {
                                headerLines.push('  ' + String(diagnosticValue(sample, 'TimestampUtc', 'timestampUtc') || 'unknown time') +
                                    ' | working set=' + diagnosticMemoryMiB(diagnosticValue(sample, 'ProcessWorkingSetBytes', 'processWorkingSetBytes')) +
                                    ' | private=' + diagnosticMemoryMiB(diagnosticValue(sample, 'ProcessPrivateMemoryBytes', 'processPrivateMemoryBytes')) +
                                    ' | managed heap=' + diagnosticMemoryMiB(diagnosticValue(sample, 'ManagedHeapBytes', 'managedHeapBytes')) +
                                    ' | allocated=' + diagnosticMemoryMiB(diagnosticValue(sample, 'TotalAllocatedBytesSinceProcessStart', 'totalAllocatedBytesSinceProcessStart')) +
                                    ' | Gen2=' + Number(diagnosticValue(sample, 'Gen2Collections', 'gen2Collections') || 0));
                            });
                        }
                    }

                    var artworkDownloadReport = health ? diagnosticValue(health, 'ArtworkDownloads', 'artworkDownloads') : null;
                if (artworkDownloadReport && typeof artworkDownloadReport === 'object') {
                    headerLines.push('Artwork URL downloads since plugin start: attempts=' + Number(diagnosticValue(artworkDownloadReport, 'DownloadAttemptsSinceStart', 'downloadAttemptsSinceStart') || 0) +
                        '; validated=' + Number(diagnosticValue(artworkDownloadReport, 'ValidatedDownloadsSinceStart', 'validatedDownloadsSinceStart') || 0) +
                        '; failed=' + Number(diagnosticValue(artworkDownloadReport, 'FailedDownloadsSinceStart', 'failedDownloadsSinceStart') || 0) +
                        '; last status=' + String(diagnosticValue(artworkDownloadReport, 'LastDownloadStatus', 'lastDownloadStatus') || 'not reported') +
                        '; last at UTC=' + String(diagnosticValue(artworkDownloadReport, 'LastDownloadAtUtc', 'lastDownloadAtUtc') || 'not recorded'));
                }
                var stationArtworkReport = health ? diagnosticValue(health, 'StationArtworkInventory', 'stationArtworkInventory') : null;
                if (stationArtworkReport && typeof stationArtworkReport === 'object') {
                    headerLines.push('Local station artwork inventory: status=' + String(diagnosticValue(stationArtworkReport, 'Status', 'status') || 'not checked') +
                        '; scanned=' + Number(diagnosticValue(stationArtworkReport, 'ScannedStationFiles', 'scannedStationFiles') || 0) +
                        '; with artwork=' + Number(diagnosticValue(stationArtworkReport, 'StationFilesWithArtwork', 'stationFilesWithArtwork') || 0) +
                        '; without artwork=' + Number(diagnosticValue(stationArtworkReport, 'StationFilesWithoutArtwork', 'stationFilesWithoutArtwork') || 0) +
                        '; scan limit=' + Number(diagnosticValue(stationArtworkReport, 'SafetyLimit', 'safetyLimit') || 0));
                }

                if (activeRadioSessions.length) {
                    headerLines.push('Active Radio Meta sessions:');
                    activeRadioSessions.slice(0, 8).forEach(function (entry) {
                        headerLines.push('  ' +
                            String(diagnosticValue(entry.session, 'Client', 'client') || 'Unknown client') + ' / ' +
                            String(diagnosticValue(entry.session, 'DeviceName', 'deviceName') || 'Unknown device') + ' | ' +
                            (entry.song || '(no song)') + ' | ' + (entry.artist || '(no artist)') + ' | ' +
                            (entry.station || '(no station)'));
                    });
                }

                diagnosticRender(checks, headerLines, health ? (diagnosticValue(health, 'RecentEvents', 'recentEvents') || []) : [], health ? diagnosticValue(health, 'Performance', 'performance') : null);
            }).catch(function (error) {
                diagnosticAddCheck(checks, 'FAIL', 'Diagnostic runner',
                    'Unexpected diagnostic error: ' + String(error && error.message ? error.message : error || 'Unknown error'));
                diagnosticRender(checks, [
                    'RADIO META DIAGNOSTIC REPORT',
                    'Generated (UTC): ' + startedAt.toISOString(),
                    'Page path: ' + pagePath,
                    'Browser: ' + userAgent
                ], [], null);
            }).then(function () {
                runButton.disabled = false;
                runButton.innerHTML = '<span>Run diagnostics again</span>';
            });
        }

        function copyRadioMetaDiagnosticReport() {
            var report = radioMetaById('radioDiagnosticsReport');
            var status = radioMetaById('radioDiagnosticsStatus');
            if (!report || !report.textContent) return;
            var text = report.textContent;

            function fallbackCopy() {
                var textarea = document.createElement('textarea');
                textarea.value = text;
                textarea.setAttribute('readonly', 'readonly');
                textarea.style.position = 'fixed';
                textarea.style.left = '-10000px';
                textarea.style.top = '0';
                document.body.appendChild(textarea);
                textarea.select();
                var copied = false;
                try { copied = document.execCommand('copy'); } catch (_) { copied = false; }
                textarea.remove();
                if (status) status.textContent = copied
                    ? 'Diagnostic report copied. Paste it into your support message.'
                    : 'Copy was blocked by the browser. Select the report text below and copy it manually.';
                if (!copied) {
                    report.focus();
                    if (window.getSelection && document.createRange) {
                        var range = document.createRange();
                        range.selectNodeContents(report);
                        var selection = window.getSelection();
                        selection.removeAllRanges();
                        selection.addRange(range);
                    }
                }
            }

            if (window.navigator && window.navigator.clipboard && typeof window.navigator.clipboard.writeText === 'function') {
                window.navigator.clipboard.writeText(text).then(function () {
                    if (status) status.textContent = 'Diagnostic report copied. Paste it into your support message.';
                }).catch(fallbackCopy);
            } else fallbackCopy();
        }

        var diagnosticsRunButton = radioMetaById('radioDiagnosticsRun');
        if (diagnosticsRunButton) diagnosticsRunButton.addEventListener('click', runRadioMetaDiagnostics);
        var diagnosticsCopyButton = radioMetaById('radioDiagnosticsCopy');
        if (diagnosticsCopyButton) diagnosticsCopyButton.addEventListener('click', copyRadioMetaDiagnosticReport);

        var stationScanButton = radioMetaById('radioStationScanButton');
        if (stationScanButton) {
            stationScanButton.addEventListener('click', toggleStationFolderVisibility);
        }
        updateStationFolderVisibilityButton();
        var stationCreateButton = radioMetaById('radioStationCreateButton');
        if (stationCreateButton) stationCreateButton.addEventListener('click', createStationFile);

        function resolveCurrentPlaybackInfoStation() {
            if (!ApiClient || typeof ApiClient.getSessions !== 'function' ||
                typeof ApiClient.getPlaybackInfo !== 'function') {
                return Promise.resolve(null);
            }

            function apiValue(name) {
                try {
                    var value = ApiClient[name];
                    return typeof value === 'function' ? value.call(ApiClient) : value;
                } catch (ignore) { return null; }
            }

            function isExternalStreamUrl(value) {
                if (typeof value !== 'string' || !value.trim()) return '';
                try {
                    var parsed = new URL(value.trim(), window.location.href);
                    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
                    if (parsed.username || parsed.password) return '';

                    // Reject Emby-internal playback URLs: they normally require the
                    // logged-in user's session and are not portable .strm URLs.
                    if (/^\/(?:emby\/)?(?:Audio|Videos?|Items|LiveTv|PlaybackInfo|Sessions)\//i.test(parsed.pathname)) return '';
                    var embyHost = '';
                    try {
                        var serverAddress = apiValue('serverAddress');
                        if (!serverAddress && typeof ApiClient.getUrl === 'function') serverAddress = ApiClient.getUrl('');
                        if (serverAddress) embyHost = new URL(serverAddress, window.location.href).host.toLowerCase();
                    } catch (ignore) { }
                    if (embyHost && parsed.host.toLowerCase() === embyHost && /^\/(?:emby\/)?(?:Audio|Videos?|Items|LiveTv|PlaybackInfo|Sessions)\//i.test(parsed.pathname)) return '';

                    // Never persist an Emby API/auth token into a .strm URL. Other
                    // provider-specific query values (e.g. TuneIn partnertok) are
                    // retained because the provider may require them to play.
                    var sensitiveEmbyKeys = ['api_key', 'apikey', 'x-emby-token', 'access_token', 'authorization'];
                    var hasEmbyCredential = false;
                    parsed.searchParams.forEach(function (_, key) {
                        if (sensitiveEmbyKeys.indexOf(String(key).toLowerCase()) >= 0) hasEmbyCredential = true;
                    });
                    if (hasEmbyCredential) return '';
                    return parsed.href;
                } catch (ignore) { return ''; }
            }

            return ApiClient.getSessions().then(function (sessions) {
                if (!Array.isArray(sessions)) return null;
                var currentUserId = apiValue('getCurrentUserId');
                var currentDeviceId = apiValue('deviceId');
                if (!currentDeviceId) currentDeviceId = apiValue('getDeviceId');
                var candidates = sessions.filter(function (session) {
                    var item = session && session.NowPlayingItem;
                    if (!item || !item.Id) return false;
                    var mediaType = String(item.MediaType || item.Type || '').toLowerCase();
                    return mediaType === 'audio';
                });
                if (currentUserId) {
                    var sameUser = candidates.filter(function (session) {
                        return String(session.UserId || '') === String(currentUserId);
                    });
                    if (sameUser.length) candidates = sameUser;
                }
                if (currentDeviceId) {
                    var sameDevice = candidates.filter(function (session) {
                        return String(session.DeviceId || '') === String(currentDeviceId);
                    });
                    if (sameDevice.length) candidates = sameDevice;
                }
                if (!candidates.length) return null;
                var session = candidates[0];
                var item = session.NowPlayingItem;
                var options = {};
                if (currentUserId) options.UserId = currentUserId;

                return ApiClient.getPlaybackInfo(item.Id, options).then(function (info) {
                    if (!info || typeof info !== 'object') return null;
                    var mediaSources = getValue(info, 'MediaSources', 'mediaSources');
                    if (!Array.isArray(mediaSources)) {
                        var singleSource = getValue(info, 'MediaSource', 'mediaSource');
                        mediaSources = singleSource ? [singleSource] : [];
                    }
                    mediaSources = mediaSources.slice().sort(function (a, b) {
                        return (getValue(b, 'IsInfiniteStream', 'isInfiniteStream') === true ? 1 : 0) -
                            (getValue(a, 'IsInfiniteStream', 'isInfiniteStream') === true ? 1 : 0);
                    });

                    var streamUrl = '';
                    for (var i = 0; i < mediaSources.length && !streamUrl; i++) {
                        var source = mediaSources[i];
                        var sourceCandidates = [
                            getValue(source, 'DirectStreamUrl', 'directStreamUrl'),
                            getValue(source, 'Path', 'path'),
                            getValue(source, 'ResolvedUrl', 'resolvedUrl'),
                            getValue(source, 'Url', 'url'),
                            getValue(source, 'Uri', 'uri')
                        ];
                        for (var j = 0; j < sourceCandidates.length; j++) {
                            streamUrl = isExternalStreamUrl(sourceCandidates[j]);
                            if (streamUrl) break;
                        }
                    }
                    if (!streamUrl) return null;

                    var name = String(item.Name || '').trim();
                    if (!name) name = String(info.Name || info.name || '').trim();
                    if (!name) return null;
                    return {
                        Available: true,
                        Name: name,
                        StreamUrl: streamUrl,
                        ArtworkUrl: '',
                        ItemId: String(item.Id || ''),
                        Source: 'Emby playback information',
                        Message: 'Resolved the external stream URL from Emby playback information. Review the station details before creating the .strm file.'
                    };
                });
            }).catch(function () {
                // Best-effort fallback. Do not log playback URLs, since provider URLs
                // may contain partner credentials or signed query values.
                return null;
            });
        }

        function setCurrentStreamTestResult(state, message, detail) {
            var result = radioMetaById('radioStationStreamTestResult');
            if (!result) return;
            result.setAttribute('data-state', state || 'idle');
            result.textContent = message || '';
            result.title = detail || message || '';
        }

        function normalizeCurrentStreamTestResponse(value) {
            function parse(valueToParse) {
                if (typeof valueToParse !== 'string') return valueToParse;
                try { return JSON.parse(valueToParse); } catch (ignore) { return valueToParse; }
            }
            var payload = parse(value);
            if (payload && typeof payload === 'object') {
                if (payload.responseJSON !== undefined) payload = parse(payload.responseJSON);
                else if (payload.responseText !== undefined) payload = parse(payload.responseText);
                else if (payload.body !== undefined && typeof payload.body === 'string') payload = parse(payload.body);
            }
            var envelopes = ['Response', 'response', 'Result', 'result', 'd', 'Data', 'data', 'Body', 'body'];
            function isTestResponse(item) {
                return !!item && typeof item === 'object' &&
                    (item.MetadataDetected !== undefined || item.metadataDetected !== undefined ||
                     item.Available !== undefined || item.available !== undefined);
            }
            for (var depth = 0; depth < 5 && !isTestResponse(payload); depth++) {
                var nested = null;
                for (var i = 0; payload && typeof payload === 'object' && i < envelopes.length; i++) {
                    var candidate = parse(payload[envelopes[i]]);
                    if (isTestResponse(candidate)) { nested = candidate; break; }
                    if (!nested && candidate && typeof candidate === 'object' && envelopes.some(function (key) { return candidate[key] !== undefined; })) nested = candidate;
                }
                if (!nested) break;
                payload = nested;
            }
            return payload;
        }

        function testCurrentStreamMetadata(stationName, resolvedStreamUrl) {
            var name = String(stationName || '').trim();
            var streamUrl = String(resolvedStreamUrl || '').trim();
            if (!name) {
                setCurrentStreamTestResult('empty', 'No metadata detected · station name unavailable.', 'Radio Meta could not identify the current station.');
                return;
            }

            setCurrentStreamTestResult('checking', 'Checking stream for metadata… (up to 30 seconds)', 'Read-only test with one shared 30-second timeout. FFprobe is not launched and Ignore Metadata Phrases is not applied to this preview.');
            // POST keeps potentially signed stream URLs out of the request URL/query string.
            // The server independently validates that the candidate is a public stream URL.
            ApiClient.ajax({
                type: 'POST',
                url: ApiClient.getUrl('RadioMeta/Stations/TestCurrentStreamMetadata'),
                data: JSON.stringify({ StationName: name, StreamUrl: streamUrl }),
                contentType: 'application/json',
                dataType: 'json'
            }).then(function (value) {
                    if (value && typeof value.json === 'function') return value.json();
                    return value;
                }).then(function (value) {
                    var data = normalizeCurrentStreamTestResponse(value);
                    if (!data || typeof data !== 'object') throw new Error('The metadata test returned an unreadable response.');

                    var available = getValue(data, 'Available', 'available') === true;
                    var detected = getValue(data, 'MetadataDetected', 'metadataDetected') === true;
                    var artist = String(getValue(data, 'Artist', 'artist') || '').trim();
                    var song = String(getValue(data, 'SongTitle', 'songTitle') || '').trim();
                    var rawTitle = String(getValue(data, 'StreamTitle', 'streamTitle') || '').trim();
                    var source = String(getValue(data, 'Source', 'source') || '').trim();
                    var detail = String(getValue(data, 'Message', 'message') || '').trim();
                    var durationMs = Number(getValue(data, 'ElapsedMilliseconds', 'elapsedMilliseconds') || 0);
                    var duration = durationMs > 0 ? (durationMs / 1000).toFixed(1) + ' s' : '';

                    if (detected) {
                        var titleText = artist && song ? artist + ' — ' + song : (song || rawTitle);
                        if (!artist) titleText += ' · artist not supplied';
                        var foundMessage = titleText + (source ? ' · ' + source : '') + (duration ? ' · ' + duration : '');
                        setCurrentStreamTestResult('found', foundMessage, detail || foundMessage);
                        return;
                    }

                    var emptyMessage = 'No metadata detected';
                    if (!available) {
                        // Distinguish a test that never started from a completed
                        // 30-second lookup that found no usable station metadata.
                        emptyMessage = /url|stream|test not started|safety|public/i.test(detail)
                            ? 'Test not started · stream URL unavailable'
                            : 'Test not started · current station unavailable';
                        setCurrentStreamTestResult('error', emptyMessage, detail || 'The metadata test did not start because no valid active stream URL was available.');
                    } else {
                        if (detail && /timed?\s*out|timeout/i.test(detail)) {
                            emptyMessage = 'No metadata detected within 30 seconds';
                            if (duration) emptyMessage += ' · ' + duration;
                        } else if (duration) {
                            emptyMessage += ' · ' + duration;
                        }
                        setCurrentStreamTestResult('empty', emptyMessage, detail || 'The stream did not provide a usable song title during this one-shot test.');
                    }
                })
                .catch(function (error) {
                    var detail = error && error.message ? error.message : 'The metadata test request failed.';
                    setCurrentStreamTestResult('error', 'Stream metadata test unavailable.', detail);
                    console.warn('Radio Meta stream metadata test:', error);
                });
        }

        function addCurrentlyPlayingStationToForm() {
            var button = radioMetaById('radioStationAddCurrentButton');
            var status = radioMetaById('radioStationCreateStatus');
            var nameInput = radioMetaById('radioStationCreateName');
            var urlInput = radioMetaById('radioStationCreateUrl');
            var artworkInput = radioMetaById('radioStationCreateArtworkUrl');
            if (!button || !status || !nameInput || !urlInput || !artworkInput || button.disabled) return;

            button.disabled = true;
            var previousText = button.textContent;
            button.textContent = 'Reading station...';
            status.textContent = 'Looking for the currently playing station in Emby. No files will be created by this action.';
            setCurrentStreamTestResult('checking', 'Preparing stream metadata test…', 'The test will run against the active station stream after station details are identified.');

            ApiClient.getJSON(ApiClient.getUrl('RadioMeta/Stations/CurrentlyPlaying'))
                .then(function (data) {
                    if (data && typeof data.json === 'function') return data.json();
                    function parseStationPayload(value) {
                        if (typeof value !== 'string') return value;
                        try { return JSON.parse(value); } catch (ignore) { return value; }
                    }
                    var payload = parseStationPayload(data);
                    if (payload && typeof payload === 'object') {
                        if (payload.responseJSON !== undefined) payload = parseStationPayload(payload.responseJSON);
                        else if (payload.responseText !== undefined) payload = parseStationPayload(payload.responseText);
                    }
                    var envelopeNames = ['Response', 'response', 'Result', 'result', 'd', 'Data', 'data', 'Body', 'body'];
                    function isCurrentStationDto(value) {
                        return !!value && typeof value === 'object' &&
                            (value.Available !== undefined || value.available !== undefined ||
                             value.Name !== undefined || value.name !== undefined ||
                             value.Error !== undefined || value.error !== undefined);
                    }
                    for (var depth = 0; depth < 5 && !isCurrentStationDto(payload); depth++) {
                        var nested = null;
                        for (var i = 0; payload && typeof payload === 'object' && i < envelopeNames.length; i++) {
                            var candidate = parseStationPayload(payload[envelopeNames[i]]);
                            if (isCurrentStationDto(candidate)) { nested = candidate; break; }
                            if (!nested && candidate && typeof candidate === 'object' && envelopeNames.some(function (key) { return candidate[key] !== undefined; })) nested = candidate;
                        }
                        if (!nested) break;
                        payload = nested;
                    }
                    return payload;
                })
                .catch(function (requestError) {
                    // Still try the client-side playback-info path if the plugin's
                    // in-memory capture endpoint has no candidate or cannot respond.
                    return {
                        Available: false,
                        Error: requestError && requestError.message
                            ? 'The plugin capture endpoint did not return a station (' + requestError.message + ').'
                            : 'The plugin capture endpoint did not return a station.'
                    };
                })
                .then(function (data) {
                    var available = getValue(data, 'Available', 'available') === true;
                    var existingStreamUrl = String(getValue(data, 'StreamUrl', 'streamUrl') || '').trim();
                    if (available && existingStreamUrl) return data;

                    // TuneIn/Radio Browser can omit the original URL from getSessions()
                    // and the item DTO, while Emby's GetPlaybackInfo returns it under
                    // MediaSources[].Path. Use that API only as a fallback; never save
                    // Emby's own /emby/Audio/... playback URL as a station stream.
                    return resolveCurrentPlaybackInfoStation().then(function (fallback) {
                        if (!fallback) return data;
                        var serverName = String(getValue(data, 'Name', 'name') || '').trim();
                        var serverUrl = String(getValue(data, 'StreamUrl', 'streamUrl') || '').trim();
                        var serverArtwork = String(getValue(data, 'ArtworkUrl', 'artworkUrl') || '').trim();
                        fallback.Name = serverName || fallback.Name;
                        fallback.StreamUrl = serverUrl || fallback.StreamUrl;
                        fallback.ArtworkUrl = serverArtwork || fallback.ArtworkUrl;
                        fallback.ItemId = String(getValue(data, 'ItemId', 'itemId') || getValue(fallback, 'ItemId', 'itemId') || '').trim();
                        var priorMessage = String(getValue(data, 'Message', 'message') || '').trim();
                        if (priorMessage && available) fallback.Message = priorMessage + ' ' + fallback.Message;
                        return fallback;
                    });
                })
                .then(function (data) {
                    var error = getValue(data, 'Error', 'error');
                    var available = getValue(data, 'Available', 'available') === true;
                    if (error || !available) {
                        status.textContent = error || getValue(data, 'Message', 'message') || 'No currently playing radio station could be identified. Start the station in Emby, wait a few seconds, and try again.';
                        setCurrentStreamTestResult('error', 'Test not started · current stream unavailable.', status.textContent);
                        return;
                    }

                    var name = String(getValue(data, 'Name', 'name') || '');
                    var streamUrl = String(getValue(data, 'StreamUrl', 'streamUrl') || '');
                    var artworkUrl = String(getValue(data, 'ArtworkUrl', 'artworkUrl') || '').trim();

                    // Radio Browser/Emby channel items may have a valid Primary image
                    // even when they expose no path, image source list, or provider IDs.
                    // Ask Emby for that image using the captured library item id.
                    if (!artworkUrl) {
                        var embyItemId = String(getValue(data, 'ItemId', 'itemId') || '').trim();
                        if (embyItemId && ApiClient && typeof ApiClient.getImageUrl === 'function') {
                            try {
                                artworkUrl = ApiClient.getImageUrl(embyItemId, { type: 'Primary' });
                                var accessToken = typeof ApiClient.accessToken === 'function' ? ApiClient.accessToken() : '';
                                if (artworkUrl && accessToken && !/[?&]api_key=/i.test(artworkUrl)) {
                                    artworkUrl += (artworkUrl.indexOf('?') >= 0 ? '&' : '?') + 'api_key=' + encodeURIComponent(accessToken);
                                }
                            } catch (imageUrlError) {
                                artworkUrl = '';
                            }
                        }
                    }
                    if (!name.trim() && !streamUrl.trim()) {
                        status.textContent = getValue(data, 'Message', 'message') || 'Emby did not expose enough station details to pre-fill the form.';
                        setCurrentStreamTestResult('error', 'Test not started · station details unavailable.', status.textContent);
                        return;
                    }

                    // Replace the three inputs as one pre-fill operation so an
                    // unavailable field cannot accidentally retain an older URL.
                    nameInput.value = name;
                    urlInput.value = streamUrl;
                    artworkInput.value = artworkUrl;

                    // Run separately so the station form is still filled promptly.
                    // Test the exact resolved stream URL supplied by the Current Playback workflow. The server can run this independently of its capture store.
                    testCurrentStreamMetadata(name, streamUrl);

                    var missing = [];
                    if (!name.trim()) missing.push('station name');
                    if (!streamUrl.trim()) missing.push('stream URL');
                    if (!artworkUrl.trim()) missing.push('station logo URL');
                    var source = String(getValue(data, 'Source', 'source') || 'Emby playback');
                    var note = String(getValue(data, 'Message', 'message') || '');
                    status.textContent = 'Pre-filled station details from ' + source + '. Review or edit the fields, then click Create .strm when ready. No files have been created.' +
                        (note ? ' ' + note : (missing.length ? ' Still needed or unavailable: ' + missing.join(', ') + '.' : ''));

                    var focusTarget = !name.trim() ? nameInput : (!streamUrl.trim() ? urlInput : (!artworkUrl.trim() ? artworkInput : nameInput));
                    if (typeof nameInput.scrollIntoView === 'function') nameInput.scrollIntoView({ block: 'center', behavior: 'auto' });
                    focusTarget.focus();
                })
                .catch(function (error) {
                    status.textContent = 'Could not read the current station: ' + (error && error.message ? error.message : String(error));
                    setCurrentStreamTestResult('empty', 'No metadata detected · station lookup failed.', status.textContent);
                    console.error('Radio Meta currently-playing station pre-fill:', error);
                })
                .finally(function () {
                    button.disabled = false;
                    button.textContent = previousText || 'Add to Radio Meta';
                });
        }

        // Optional paste-import for Radio Meta Stream Capture JSON.
        // This remains isolated to the existing Station Name field and does not
        // change ordinary station creation or metadata capture behavior.
        function parseRadioMetaStreamCapturePaste(rawText) {
            if (typeof rawText !== 'string' || rawText.length > 250000) {
                return { recognized: false };
            }
            var text = rawText.trim();
            if (!text || text.charAt(0) !== '{') return { recognized: false };

            var payload;
            try {
                payload = JSON.parse(text);
            } catch (parseError) {
                return /radiometa-add-station-capture/i.test(text)
                    ? { recognized: true, error: 'The pasted Stream Capture data is not valid JSON. Copy Add Data again and retry.' }
                    : { recognized: false };
            }
            if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
                String(payload.schema || '') !== 'radiometa-add-station-capture') {
                return { recognized: false };
            }

            var schemaVersion = Number(payload.schemaVersion == null ? 1 : payload.schemaVersion);
            if (schemaVersion !== 1) {
                return { recognized: true, error: 'This Stream Capture schema version (' + String(payload.schemaVersion) + ') is not supported. Use a compatible Radio Meta Stream Capture version.' };
            }

            function firstText(values) {
                for (var index = 0; index < values.length; index++) {
                    var value = values[index];
                    if (typeof value === 'string' && value.trim()) return value.trim();
                }
                return '';
            }
            function objectUrl(value) {
                if (typeof value === 'string') return value.trim();
                if (value && typeof value === 'object' && typeof value.url === 'string') return value.url.trim();
                return '';
            }
            function validHttpUrl(value) {
                if (!value || value.length > 2048) return false;
                try {
                    var parsed = new URL(value);
                    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && !!parsed.hostname;
                } catch (urlError) {
                    return false;
                }
            }

            var icy = payload.icyMetadataProbe && typeof payload.icyMetadataProbe === 'object'
                ? payload.icyMetadataProbe : {};
            var stationArtwork = payload.stationArtwork;
            var logoUrl = firstText([
                payload.stationArtworkUrl,
                payload.stationLogoUrl,
                payload.stationLogoURL,
                payload.logoUrl,
                payload.artworkUrl,
                payload.artworkURL,
                objectUrl(stationArtwork),
                objectUrl(payload.stationLogo),
                objectUrl(payload.stationArt)
            ]);
            // Compatible with Capture v1.0.2 payloads which include ranked artwork candidates.
            if (!logoUrl && Array.isArray(payload.stationArtworkCandidates)) {
                var recommendedArtwork = payload.stationArtworkCandidates.find(function (item) {
                    return item && typeof item.url === 'string' && item.url.trim() &&
                        (item.selected === true || item.isSelected === true || item.chosen === true);
                });
                if (!recommendedArtwork) {
                    recommendedArtwork = payload.stationArtworkCandidates.find(function (item) {
                        return item && typeof item.url === 'string' && item.url.trim() &&
                            /station|logo|brand/i.test(String(item.role || '') + ' ' + String(item.source || ''));
                    });
                }
                if (recommendedArtwork) logoUrl = recommendedArtwork.url.trim();
            }

            var name = firstText([
                payload.stationName,
                payload.stationNameCandidate,
                icy.stationName,
                icy.icyName,
                payload.station && (payload.station.name || payload.station.stationName)
            ]);
            var streamUrl = firstText([
                payload.streamUrl,
                payload.StreamUrl,
                payload.stream && (payload.stream.url || payload.stream.streamUrl)
            ]);

            return {
                recognized: true,
                schemaVersion: schemaVersion,
                stationName: name,
                streamUrl: streamUrl,
                stationArtworkUrl: logoUrl,
                streamType: firstText([payload.streamTypeLabel, payload.streamType]),
                icyStatus: firstText([icy.status]),
                icyReasonCode: firstText([icy.reasonCode]),
                hasArtworkField: !!logoUrl,
                validStreamUrl: validHttpUrl(streamUrl),
                validArtworkUrl: validHttpUrl(logoUrl)
            };
        }

        function importRadioMetaStreamCapturePaste(event) {
            var clipboard = event && (event.clipboardData || window.clipboardData);
            if (!clipboard || typeof clipboard.getData !== 'function') return;
            var pastedText = '';
            try { pastedText = clipboard.getData('text/plain') || clipboard.getData('text') || ''; }
            catch (clipboardError) { return; }

            var imported = parseRadioMetaStreamCapturePaste(pastedText);
            if (!imported.recognized) return; // Ordinary station-name pastes are unchanged.
            event.preventDefault();

            var status = radioMetaById('radioStationCreateStatus');
            var nameInput = radioMetaById('radioStationCreateName');
            var urlInput = radioMetaById('radioStationCreateUrl');
            var artworkInput = radioMetaById('radioStationCreateArtworkUrl');
            if (!nameInput || !urlInput || !artworkInput) {
                if (status) status.textContent = 'Stream Capture data was recognized, but the station form fields could not be found.';
                return;
            }
            if (imported.error) {
                if (status) status.textContent = imported.error;
                return;
            }

            // Replace all three fields together to avoid accidentally reusing a prior
            // station's stream or artwork when the capture does not contain that field.
            var warnings = [];
            var name = imported.stationName || '';
            if (name.length > 160) {
                name = name.slice(0, 160);
                warnings.push('station name was shortened to the 160-character field limit');
            }
            var streamUrl = imported.validStreamUrl ? imported.streamUrl : '';
            if (imported.streamUrl && !imported.validStreamUrl) {
                warnings.push('stream URL was not imported because it is not a valid HTTP/HTTPS URL or exceeds the 2048-character field limit');
            } else if (!imported.streamUrl) {
                warnings.push('capture did not contain a stream URL');
            }
            var artworkUrl = imported.validArtworkUrl ? imported.stationArtworkUrl : '';
            if (imported.stationArtworkUrl && !imported.validArtworkUrl) {
                warnings.push('artwork URL was not imported because it is not a valid HTTP/HTTPS URL or exceeds the 2048-character field limit');
            } else if (!imported.stationArtworkUrl) {
                warnings.push('this capture did not include a station artwork URL; the logo field was cleared');
            }
            if (!name) warnings.push('station name was not present in the capture');

            nameInput.value = name;
            urlInput.value = streamUrl;
            artworkInput.value = artworkUrl;

            setCurrentStreamTestResult('idle', 'Stream Capture imported · stream not tested.', 'Pasting capture data only fills the form. It does not run a metadata test or create station files.');
            if (status) {
                status.textContent = 'Imported Stream Capture data' +
                    (name ? ': station name' : '') +
                    (streamUrl ? (name ? ', ' : ': ') + 'stream URL' : '') +
                    (artworkUrl ? ', station artwork URL' : '') +
                    '. Review every field before clicking Create .strm. No files have been created.' +
                    (imported.streamType ? ' Detected stream type: ' + imported.streamType + '.' : '') +
                    (imported.icyStatus ? ' ICY check: ' + imported.icyStatus + (imported.icyReasonCode ? ' (' + imported.icyReasonCode + ')' : '') + '.' : '') +
                    (warnings.length ? ' Check: ' + warnings.join('; ') + '.' : '');
            }
            if (typeof nameInput.scrollIntoView === 'function') nameInput.scrollIntoView({ block: 'center', behavior: 'auto' });
            (name ? (streamUrl ? (artworkUrl ? nameInput : artworkInput) : urlInput) : nameInput).focus();
        }

        var stationCreateNamePasteInput = radioMetaById('radioStationCreateName');
        if (stationCreateNamePasteInput) {
            stationCreateNamePasteInput.addEventListener('paste', importRadioMetaStreamCapturePaste);
        }

        var stationAddCurrentButton = radioMetaById('radioStationAddCurrentButton');
        if (stationAddCurrentButton) stationAddCurrentButton.addEventListener('click', function () {
            openRadioMetaFormDialog('radioStationCreateForm');
            addCurrentlyPlayingStationToForm();
        });
        var stationNewButton = radioMetaById('radioStationNewButton');
        if (stationNewButton) stationNewButton.addEventListener('click', function () {
            openRadioMetaFormDialog('radioStationCreateForm');
            var nameInput = radioMetaById('radioStationCreateName');
            if (nameInput) focusRadioMetaWithoutScrolling(nameInput, false);
        });
        var stationModeNewButton = radioMetaById('radioStationModeNew');
        if (stationModeNewButton) stationModeNewButton.addEventListener('click', function () { openStationModeDialog(''); });
        var ignoreNewButton = radioMetaById('radioIgnoreNew');
        if (ignoreNewButton) ignoreNewButton.addEventListener('click', function () {
            openRadioMetaFormDialog('radioIgnoreForm');
            var phrase = radioMetaById('radioIgnorePhrase');
            if (phrase) focusRadioMetaWithoutScrolling(phrase, false);
        });
        ['#radioStationCreateName', '#radioStationCreateUrl', '#radioStationCreateArtworkUrl'].forEach(function (selector) {
            var input = view.querySelector(selector);
            if (input) input.addEventListener('keydown', function (event) {
                if (event.key === 'Enter') { event.preventDefault(); createStationFile(); }
            });
        });

        var stationModeAddButton = radioMetaById('radioStationModeAdd');
        if (stationModeAddButton) {
            stationModeAddButton.addEventListener('click', addStationModeRule);
        }
        var stationModeNameInput = radioMetaById('radioStationModeName');
        if (stationModeNameInput) {
            stationModeNameInput.addEventListener('input', function () {
                var name = stationModeNameInput.value.trim().toLowerCase();
                var existing = stationModeRules.find(function (rule) {
                    return getModeStation(rule).toLowerCase() === name;
                });
                if (!existing) return;
                var modeSelect = radioMetaById('radioStationModeValue');
                var delaySelect = radioMetaById('radioStationModeDelay');
                if (modeSelect) modeSelect.value = getStationMode(existing);
                if (delaySelect) delaySelect.value = String(getStationModeDelaySeconds(existing));
            });
            stationModeNameInput.addEventListener('keydown', function (event) {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    addStationModeRule();
                }
            });
        }

        var stationFolderChangeButton = radioMetaById('radioStationFolderChange');
        if (stationFolderChangeButton) {
            stationFolderChangeButton.addEventListener('click', focusStationFolderSetting);
        }

        var pathSettingsSaveButton = radioMetaById('radioPathSettingsSave');
        if (pathSettingsSaveButton) {
            pathSettingsSaveButton.addEventListener('click', savePathSettings);
        }
        ['#radioStationFolder', '#radioFfprobePath'].forEach(function (selector) {
            var input = view.querySelector(selector);
            if (input) {
                input.addEventListener('keydown', function (event) {
                    if (event.key === 'Enter') {
                        event.preventDefault();
                        savePathSettings();
                    }
                });
            }
        });

        var historyScanButton = radioMetaById('radioHistoryScan');
        if (historyScanButton) {
            historyScanButton.addEventListener('click', toggleHistoryVisibility);
        }

        var historyClearButton = radioMetaById('radioHistoryClear');
        if (historyClearButton) {
            historyClearButton.addEventListener('click', clearHistory);
        }

        updateHistoryVisibilityButton();

        var addButton = radioMetaById('radioIgnoreAdd');
        if (addButton) {
            addButton.addEventListener('click', addIgnorePhrase);
        }
        var phraseInput = radioMetaById('radioIgnorePhrase');
        if (phraseInput) {
            phraseInput.addEventListener('keydown', function (event) {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    addIgnorePhrase();
                }
            });
        }
        view.addEventListener('click', onViewClick);
        view.addEventListener('viewshow', onViewShow);
        view.addEventListener('viewhide', onViewHide);
    };
});
