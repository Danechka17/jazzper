'use strict';
const { ProcessingStatus, ValidationCode } = require('@smartspectra/node-sdk/renderer');

// Developer-only stand-in for the SDK (VOCAL_LAB_FAKE=1): emits a synthetic chest
// trace so the app flows can be tested without a camera or measurement credits.
class FakeSDK {
    constructor() { this.h = {}; this.timer = null; window.__vlFakeSdk = this; } // tests: __vlFakeSdk.emit('error', 5, 'network error')
    on(ev, cb) { this.h[ev] = cb; return this; }
    emit(ev, ...a) { if (this.h[ev]) this.h[ev](...a); }
    async start() {
        this.emit('processingStatus', ProcessingStatus.kStarting);
        // __vlFakeFast (the web demo): the breathing counts as found at once, as after a finished warm-up.
        const t0 = Date.now() - (window.__vlFakeFast ? 60000 : 0);
        this.timer = setInterval(() => {
            const now = Date.now(), pts = [], low = [];
            for (let t = now - 100; t < now; t += 33) {
                const s = (t - t0) / 1000;
                const v = typeof window.__vlFakeBreath === 'function' ? window.__vlFakeBreath(s, 0) : 0.5 * Math.sin(2 * Math.PI * s / 4) + (s < 3 ? 4 * Math.exp(-s) : 0) + 0.03 * Math.sin(s * 37);
                pts.push({ timestamp: t * 1000, value: v, stable: now - t0 > 5000 && window.__vlFakeStable !== false });
                if (window.__vlFakeNoWaist !== true) low.push({ timestamp: t * 1000, value: typeof window.__vlFakeBreath === 'function' ? window.__vlFakeBreath(s, 1) : 0.8 * Math.sin(2 * Math.PI * s / 4 + 0.6), stable: now - t0 > 5000 && window.__vlFakeStable !== false });
            }
            this.emit('metrics', { __decoded: true, breathing: { upperTrace: pts, lowerTrace: low, rate: [{ timestamp: now * 1000, value: 15, confidence: now - t0 > 5000 && window.__vlFakeStable !== false ? 50 : 20 }] },
                cardio: { pulseRate: [{ timestamp: now * 1000, value: window.__vlCalmPhase === 'after' ? 68 : 72, confidence: 60 }],
                    hrv: now - t0 > 8000 ? [{ timestamp: now * 1000, rmssd: window.__vlCalmPhase === 'after' ? 42 : 30, sdnn: 40, baevsky: window.__vlCalmPhase === 'after' ? 120 : 160, confidence: 70, stable: true }] : [] },
                eda: now - t0 > 8000 ? { trace: [{ timestamp: now * 1000, value: window.__vlCalmPhase === 'after' ? 0.8 : 1.0, stable: true }] } : {} });
        }, 100);
        setTimeout(() => { this.emit('processingStatus', ProcessingStatus.kRunning); this.emit('validationStatus', ValidationCode.kOk); }, 300);
    }
    async stop() { clearInterval(this.timer); this.emit('processingStatus', ProcessingStatus.kIdle); }
    destroy() { clearInterval(this.timer); }
}

module.exports = { FakeSDK };
