'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { devicesFor, automaticMic, micConstraints, cameraConstraints } = require('../src/inputs');

test('inputs: keep hardware separate and prefer the built-in mic in automatic mode', () => {
    const devices = [
        { kind: 'audioinput', deviceId: 'default', label: 'Default headset' },
        { kind: 'videoinput', deviceId: 'cam', label: 'USB camera' },
        { kind: 'audioinput', deviceId: 'headset', label: 'Wireless microphone' },
        { kind: 'audioinput', deviceId: 'mic', label: 'MacBook Air Microphone' },
        { kind: 'audiooutput', deviceId: 'speaker', label: 'Built-in speakers' },
        { kind: 'videoinput', deviceId: '', label: '' },
    ];
    const mics = devicesFor(devices, 'mic');
    assert.deepEqual(devicesFor(devices, 'camera'), [devices[1]]);
    assert.deepEqual(mics, [devices[2], devices[3]]);
    assert.equal(automaticMic(mics).deviceId, 'mic');
    assert.equal(automaticMic(mics.slice(0, 1)).deviceId, 'headset');
    assert.equal(automaticMic([]), undefined);
});

test('inputs: selecting a webcam never requests its mic, and a headset gets unprocessed audio', () => {
    const video = cameraConstraints('cam');
    assert.deepEqual(video.video.deviceId, { exact: 'cam' });
    assert.equal(video.audio, undefined);
    assert.equal(video.video.frameRate.ideal, 30);
    assert.deepEqual(micConstraints('headset'), { audio: { deviceId: { exact: 'headset' },
        echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    assert.equal(micConstraints('').audio.deviceId, undefined);
});
