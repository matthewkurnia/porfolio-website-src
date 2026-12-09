"use client";

import { useEffect, useRef } from "react";
import { createDefaultConfig } from "@/lib/boids/config";
import { createBoidsEngine, type BoidsEngine } from "@/lib/boids/engine";

/**
 * Fullscreen WebGPU boids canvas, fixed behind the page.
 *
 * The canvas has `pointer-events: none`, so the page gets every input as
 * usual. The engine listens on `window` to see the same events (see
 * lib/boids/input.ts). Without WebGPU it renders nothing and the page
 * background shows through.
 */
export default function BoidsBackground() {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        let cancelled = false;
        let engine: BoidsEngine | null = null;
        let detachDebug: (() => void) | undefined;

        createBoidsEngine(canvas, createDefaultConfig())
            .then(async (e) => {
                if (!e) return;
                if (cancelled) {
                    e.destroy();
                    return;
                }
                engine = e;
                e.start();
                canvas.dataset.ready = "true";

                if (new URLSearchParams(window.location.search).has("debug")) {
                    const { attachDebugPanel } = await import("@/lib/boids/debug");
                    if (!cancelled) detachDebug = await attachDebugPanel(e);
                }
            })
            .catch((err) => console.error("[boids] failed to start:", err));

        return () => {
            cancelled = true;
            detachDebug?.();
            engine?.destroy();
        };
    }, []);

    return <canvas ref={canvasRef} className="boids-canvas" aria-hidden="true" />;
}
