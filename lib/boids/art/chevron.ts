import type { SpriteSheet } from "../config";

/**
 * The placeholder boid sprite: a chevron pointing along +x, drawn as a small
 * frame-by-frame "wing flap" sprite sheet.
 *
 * The sheet is white with alpha, and the shader tints it (see
 * `shaders/art.wgsl.ts`). To use a hand-drawn sheet instead, point
 * `art.sprite.source` at a PNG URL with the same layout: frames of
 * `frameSize`×`frameSize` laid out left-to-right, top-to-bottom, with the
 * boid facing right.
 */
export function chevronSpriteSheet(): SpriteSheet {
    const frameSize = 64;
    // Half-span of the wings for each frame: a gentle flap cycle.
    const spans = [0.36, 0.3, 0.2, 0.3];
    const columns = spans.length;

    return {
        frameSize,
        frameCount: spans.length,
        columns,
        source: () => {
            const canvas = document.createElement("canvas");
            canvas.width = frameSize * columns;
            canvas.height = frameSize;
            const ctx = canvas.getContext("2d");
            if (!ctx) throw new Error("2D canvas unavailable");

            ctx.fillStyle = "#fff";
            spans.forEach((span, i) => {
                const ox = i * frameSize;
                const s = frameSize;
                const cy = s * 0.5;
                ctx.beginPath();
                ctx.moveTo(ox + s * 0.92, cy); // nose
                ctx.lineTo(ox + s * 0.1, cy - s * span); // left wing tip
                ctx.lineTo(ox + s * 0.32, cy); // tail notch
                ctx.lineTo(ox + s * 0.1, cy + s * span); // right wing tip
                ctx.closePath();
                ctx.fill();
            });
            return canvas;
        },
    };
}
