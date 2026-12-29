// Preload, bundled by esbuild into dist/preload.bundle.js (sandboxed preloads
// can only require 'electron', so the SDK's own preload bridge is inlined here).
'use strict';

require('@smartspectra/node-sdk/preload');

const { contextBridge, ipcRenderer, webFrame } = require('electron');

contextBridge.exposeInMainWorld('vocalLab', {
    // Text size from Settings: the whole window's zoom, as Cmd + does.
    setZoom: (f) => webFrame.setZoomFactor(Math.max(0.8, Math.min(1.5, Number(f) || 1))),
    getApiKey: () => ipcRenderer.invoke('vocal-lab:api-key'),
    saveApiKey: (k) => ipcRenderer.invoke('vocal-lab:api-key-save', k),
    getConfig: () => ipcRenderer.invoke('vocal-lab:config'),
    onClose: (fn) => ipcRenderer.on('vocal-lab:close', () => fn()),
    closeReady: () => ipcRenderer.send('vocal-lab:close-ready'),
    voiceList: () => ipcRenderer.invoke('vocal-lab:voice-list'),
    voiceSave: (midi, bytes, info) => ipcRenderer.invoke('vocal-lab:voice-save', midi, bytes, info),
    takeSave: (take) => ipcRenderer.invoke('vocal-lab:take-save', take),
    takesOpen: (file) => ipcRenderer.invoke('vocal-lab:takes-open', file),
    voiceRead: (midi) => ipcRenderer.invoke('vocal-lab:voice-read', midi),
    voiceDelete: (midi) => ipcRenderer.invoke('vocal-lab:voice-delete', midi),
    coachStatus: () => ipcRenderer.invoke('vocal-lab:coach-status'),
    coachAsk: (digest, numbers, opts) => ipcRenderer.invoke('vocal-lab:coach-ask', digest, numbers, opts),
    onCoachProgress: (fn) => ipcRenderer.on('vocal-lab:coach-progress', (e, m) => fn(String(m).slice(0, 80))),
});
