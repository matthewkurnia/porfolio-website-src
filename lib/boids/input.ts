/**
 * Pointer input for the boids canvas.
 *
 * The canvas has `pointer-events: none` and sits under the page, so the HTML
 * receives every event as usual. This class listens on `window` (passive,
 * never calling preventDefault), so the boids see the same events alongside
 * the page.
 *
 * To keep a press on an element from disturbing the boids, give the element
 * (or an ancestor) a `data-boids-ignore` attribute.
 */

export interface PointerFrame {
    /** True when a pointer is over the page (mouse hovering, or touch down). */
    present: boolean;
    /** Pointer position in CSS px (client coordinates). */
    x: number;
    y: number;
    /** Smoothed pointer velocity in CSS px/s. */
    vx: number;
    vy: number;
    /** True while the primary button / finger is held down. */
    down: boolean;
    /** True on exactly one frame after a release. */
    released: boolean;
    releaseX: number;
    releaseY: number;
}

const IGNORE_SELECTOR = "[data-boids-ignore]";

export class PointerInput {
    private present = false;
    private down = false;
    private x = 0;
    private y = 0;
    private lastX = 0;
    private lastY = 0;
    private vx = 0;
    private vy = 0;
    private released = false;
    private releaseX = 0;
    private releaseY = 0;
    /** Set when the pointer (re)appears, so the jump isn't read as velocity. */
    private resetVelocityBase = true;
    private readonly abort = new AbortController();

    constructor(target: Window = window) {
        const opts: AddEventListenerOptions = { passive: true, signal: this.abort.signal };
        target.addEventListener("pointermove", this.onMove, opts);
        target.addEventListener("pointerdown", this.onDown, opts);
        target.addEventListener("pointerup", this.onUp, opts);
        target.addEventListener("pointercancel", this.onCancel, opts);
        target.addEventListener("blur", this.onCancel, opts);
        target.document.addEventListener("mouseout", this.onMouseOut, opts);
    }

    destroy() {
        this.abort.abort();
    }

    private setPos(e: PointerEvent) {
        this.x = e.clientX;
        this.y = e.clientY;
        if (!this.present || this.resetVelocityBase) {
            this.lastX = this.x;
            this.lastY = this.y;
            this.resetVelocityBase = false;
        }
        this.present = true;
    }

    private onMove = (e: PointerEvent) => {
        if (!e.isPrimary) return;
        // A touch pointer only counts while the finger is down.
        if (e.pointerType === "touch" && !this.down) return;
        this.setPos(e);
    };

    private onDown = (e: PointerEvent) => {
        if (!e.isPrimary || e.button !== 0) return;
        if (e.pointerType === "touch") this.resetVelocityBase = true;
        this.setPos(e);
        const el = e.target instanceof Element ? e.target : null;
        if (el?.closest(IGNORE_SELECTOR)) return;
        this.down = true;
    };

    private onUp = (e: PointerEvent) => {
        if (!e.isPrimary) return;
        if (this.down) {
            this.down = false;
            this.released = true;
            this.releaseX = e.clientX;
            this.releaseY = e.clientY;
        }
        if (e.pointerType === "touch") this.present = false;
    };

    /** Cancel (e.g. the touch turned into a scroll, or the window lost focus): no scatter. */
    private onCancel = () => {
        this.down = false;
        this.present = false;
    };

    private onMouseOut = (e: MouseEvent) => {
        if (e.relatedTarget === null) this.present = false;
    };

    /**
     * Call once per frame. Updates the smoothed velocity and returns a snapshot.
     * Consumes the one-frame `released` flag.
     */
    sample(dt: number, smoothing: number): PointerFrame {
        if (dt > 0) {
            const rawVx = this.present ? (this.x - this.lastX) / dt : 0;
            const rawVy = this.present ? (this.y - this.lastY) / dt : 0;
            const k = 1 - Math.exp(-smoothing * dt);
            this.vx += (rawVx - this.vx) * k;
            this.vy += (rawVy - this.vy) * k;
        }
        this.lastX = this.x;
        this.lastY = this.y;

        const frame: PointerFrame = {
            present: this.present,
            x: this.x,
            y: this.y,
            vx: this.vx,
            vy: this.vy,
            down: this.down,
            released: this.released,
            releaseX: this.releaseX,
            releaseY: this.releaseY,
        };
        this.released = false;
        return frame;
    }
}
