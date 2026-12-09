"use client";

import { useEffect, useRef } from "react";
import { createDefaultConfig } from "@/lib/boids/config";
import { createBoidsEngine, type BoidsEngine } from "@/lib/boids/engine";

/** How many times to rebuild the engine after the GPU device is lost. */
const MAX_RECOVERIES = 3;
const RECOVERY_DELAY_MS = 1000;

/**
 * Fullscreen WebGPU boids canvas, fixed behind the page.
 *
 * The canvas has `pointer-events: none`, so the page gets every input as
 * usual. The engine listens on `window` to see the same events (see
 * lib/boids/input.ts). Without WebGPU, or if the GPU keeps failing, the
 * canvas is hidden and the page's CSS background shows through.
 */
export default function BoidsBackground() {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        let cancelled = false;
        let engine: BoidsEngine | null = null;
        let detachDebug: (() => void) | undefined;
        let recoveries = 0;
        let retryTimer: ReturnType<typeof setTimeout> | undefined;
        const wantDebug = new URLSearchParams(window.location.search).has("debug");

        const teardown = () => {
            detachDebug?.();
            detachDebug = undefined;
            engine?.destroy();
            engine = null;
        };

        const showCanvas = (visible: boolean) => {
            canvas.style.visibility = visible ? "" : "hidden";
            if (visible) canvas.dataset.ready = "true";
            else delete canvas.dataset.ready;
        };

        const onLost = () => {
            if (cancelled) return;
            // Fall back to the CSS background straight away, then try to rebuild.
            teardown();
            showCanvas(false);
            if (recoveries >= MAX_RECOVERIES) {
                console.warn("[boids] GPU lost too many times; staying on the CSS background.");
                return;
            }
            recoveries++;
            retryTimer = setTimeout(boot, RECOVERY_DELAY_MS);
        };

        async function boot() {
            try {
                const e = await createBoidsEngine(canvas!, createDefaultConfig(), { onLost });
                if (!e) {
                    showCanvas(false);
                    return;
                }
                if (cancelled) {
                    e.destroy();
                    return;
                }
                engine = e;
                e.start();
                showCanvas(true);

                if (wantDebug) {
                    const { attachDebugPanel } = await import("@/lib/boids/debug");
                    const detach = await attachDebugPanel(e);
                    // Unmounted (or engine replaced) while lil-gui was loading:
                    // remove the panel instead of leaving it on the page.
                    if (cancelled || engine !== e) detach();
                    else detachDebug = detach;
                }
            } catch (err) {
                console.error("[boids] failed to start:", err);
                showCanvas(false);
            }
        }

        boot();

        return () => {
            cancelled = true;
            clearTimeout(retryTimer);
            teardown();
        };
    }, []);

    return <canvas ref={canvasRef} className="boids-canvas" aria-hidden="true" />;
}
