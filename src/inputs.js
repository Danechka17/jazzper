// Camera and microphone preferences are independent and local to this profile.
'use strict';
const kinds = { camera: 'videoinput', mic: 'audioinput' };
const names = { camera: 'Camera', mic: 'Microphone' };
const preference = (id) => localStorage.getItem('vocal-lab.' + id) || '';

function devicesFor(list, id) {
    return list.filter(d => d.kind === kinds[id] && d.deviceId && !['default', 'communications'].includes(d.deviceId));
}

// Keep the existing preference for the laptop mic in automatic mode.
function automaticMic(devices) {
    return devices.find(d => /macbook|built-in|internal/i.test(d.label)) || devices[0];
}

function micConstraints(deviceId) {
    const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    if (deviceId) audio.deviceId = { exact: deviceId };
    return { audio };
}

// Match the SmartSpectra renderer defaults, but explicitly request this camera.
function cameraConstraints(deviceId) {
    return { video: { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } };
}

// USB ids like "(1bcf:2281)" mean nothing to a singer.
const niceLabel = (label) => String(label || '').replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '');

// The same choice can sit in several places (Settings, and the card under the camera while
// you get ready): every select with data-device="camera|mic" shows and changes it.
function setupInputs({ state, change }) {
    const hints = () => [...document.querySelectorAll('[data-device-hint]')];
    const selects = (id) => [...document.querySelectorAll(`select[data-device="${id}"]`)];
    let serial = 0, pending = false, warning = '', missing = [];

    function sync() {
        const { busy, active, on } = state();
        const disabled = pending || busy || active;
        for (const id of Object.keys(kinds)) for (const select of selects(id)) select.disabled = disabled;
        const message = warning || (missing.length ? `Unavailable: ${missing.join(', ')}. Reconnect or choose another input.`
            : active ? 'Pause or finish the exercise to change devices.'
            : pending || busy ? 'Connecting devices…'
            : on ? 'Changing cameras restarts the breathing check. You can switch microphones separately.'
            : 'Your choices apply next time you start the camera. Connect a webcam or headset to see it here.');
        for (const hint of hints()) {
            hint.classList.toggle('issue', !!(warning || missing.length));
            const text = hint.dataset.deviceHint === 'short' ? shortHint(message, { busy, active, pending }) : message;
            if (hint.textContent !== text) hint.textContent = text;
        }
    }
    // The card under the camera says less: only what you need right now.
    function shortHint(message, { busy, active, pending }) {
        if (warning || missing.length) return message;
        if (active) return 'Locked while you sing or breathe.';
        if (pending || busy) return 'Connecting…';
        return '';
    }

    // Enumerating devices never turns them on. After the first permission
    // grant or a hot-plug, replace the list without changing the saved choice.
    async function refresh(message = '') {
        const request = ++serial;
        let list;
        try { list = await navigator.mediaDevices.enumerateDevices(); }
        catch {
            if (request === serial) { warning = 'Could not list devices. Reopen Settings to try again.'; sync(); }
            return;
        }
        if (request !== serial) return;
        warning = message;
        missing = [];
        for (const id of Object.keys(kinds)) {
            const devices = devicesFor(list, id), saved = preference(id);
            const current = state()[id];
            const auto = (current && !saved) ? current : id === 'mic' ? automaticMic(devices)?.label : '';
            if (saved && !devices.some(d => d.deviceId === saved)) missing.push(names[id]);
            for (const select of selects(id)) {
                const options = [new Option(auto ? 'Automatic · ' + niceLabel(auto) : 'Automatic', '')];
                devices.forEach((d, i) => options.push(new Option(niceLabel(d.label) || names[id] + ' ' + (i + 1), d.deviceId)));
                if (saved && !devices.some(d => d.deviceId === saved)) options.push(new Option(names[id] + ' (unavailable)', saved));
                select.replaceChildren(...options);
                select.value = saved;
            }
        }
        sync();
    }

    for (const id of Object.keys(kinds)) for (const select of selects(id)) {
        select.onchange = async () => {
            const { busy, active } = state();
            if (pending || busy || active) { select.value = preference(id); return; }
            const previous = preference(id);
            let error = '';
            pending = true;
            warning = '';
            for (const other of selects(id)) other.value = select.value;
            sync();
            try {
                if (select.value) localStorage.setItem('vocal-lab.' + id, select.value);
                else localStorage.removeItem('vocal-lab.' + id);
                error = await change(id) || '';
                if (error && id === 'mic') {
                    if (previous) localStorage.setItem('vocal-lab.mic', previous);
                    else localStorage.removeItem('vocal-lab.mic');
                }
            } catch {
                error = 'Could not change the device. Check the connection and try again.';
            } finally {
                pending = false;
                await refresh(error);
            }
        };
    }
    navigator.mediaDevices.addEventListener('devicechange', () => refresh());
    return { sync, refresh };
}
module.exports = { setupInputs, niceLabel, preference, devicesFor, automaticMic, micConstraints, cameraConstraints };
