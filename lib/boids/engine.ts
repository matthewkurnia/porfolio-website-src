import type { BoidsConfig, SpriteSheet } from "./config";
import { spiralFormation } from "./formation";
import { PointerInput } from "./input";
import { presentWGSL } from "./shaders/present.wgsl";
import { renderWGSL } from "./shaders/render.wgsl";
import { countWGSL, scanWGSL, scatterWGSL, simulateWGSL, WORKGROUP_SIZE } from "./shaders/sim.wgsl";

/** Floats per boid. Must match `struct Boid` in common.wgsl.ts. */
const BOID_STRIDE_FLOATS = 8;
const SIM_PARAMS_VEC4S = 13;
const VIEW_VEC4S = 6;
/** Offscreen scene format. Float, so post effects later have headroom. */
const SCENE_FORMAT: GPUTextureFormat = "rgba16float";
/** Largest timestep fed to the sim (avoids explosions after a tab switch). */
const MAX_DT = 1 / 30;

export interface BoidsStats {
    fps: number;
    frameMs: number;
    cells: number;
    worldWidth: number;
    worldHeight: number;
}

export interface BoidsEngine {
    /** Live config. Changes to sim/mouse/press/release/art values apply next frame. */
    readonly config: BoidsConfig;
    readonly stats: BoidsStats;
    start(): void;
    stop(): void;
    destroy(): void;
}

/**
 * Creates the WebGPU boids engine on `canvas`. Resolves to null when WebGPU
 * isn't available, so the caller can simply skip the background.
 */
export interface CreateBoidsEngineOptions {
    /**
     * Called if the GPU device is lost (driver reset, GPU removed, etc.).
     * The engine has already stopped by then; the caller should destroy it and
     * can try creating a new one.
     */
    onLost?: (message: string) => void;
}

export async function createBoidsEngine(
    canvas: HTMLCanvasElement,
    config: BoidsConfig,
    options: CreateBoidsEngineOptions = {},
): Promise<BoidsEngine | null> {
    if (typeof navigator === "undefined" || !navigator.gpu) {
        console.info("[boids] WebGPU not available; skipping background.");
        return null;
    }
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) {
        console.info("[boids] No WebGPU adapter; skipping background.");
        return null;
    }
    const device = await adapter.requestDevice();
    const context = canvas.getContext("webgpu");
    if (!context) {
        device.destroy();
        return null;
    }
    try {
        const sprite = await loadSpriteTexture(device, config.art.sprite);
        return new WebGPUBoidsEngine(canvas, device, context, sprite, config, options);
    } catch (err) {
        device.destroy();
        throw err;
    }
}

class WebGPUBoidsEngine implements BoidsEngine {
    readonly stats: BoidsStats = { fps: 0, frameMs: 0, cells: 0, worldWidth: 0, worldHeight: 0 };

    private readonly format: GPUTextureFormat;
    private readonly input = new PointerInput();
    private readonly count: number;

    // Buffers
    private readonly boidBuffer: GPUBuffer;
    private readonly sortedBuffer: GPUBuffer;
    private readonly boidCellBuffer: GPUBuffer;
    private cellCountBuffer!: GPUBuffer;
    private cellStartBuffer!: GPUBuffer;
    private cellCapacity = 0;
    private readonly simParamsBuffer: GPUBuffer;
    private readonly viewBuffer: GPUBuffer;
    private readonly postBuffer: GPUBuffer;

    // CPU staging for uniforms
    private readonly simParams = new ArrayBuffer(SIM_PARAMS_VEC4S * 16);
    private readonly simF32 = new Float32Array(this.simParams);
    private readonly simU32 = new Uint32Array(this.simParams);
    private readonly viewF32 = new Float32Array(VIEW_VEC4S * 4);
    private readonly postF32 = new Float32Array(4);

    // Pipelines
    private readonly countPipeline: GPUComputePipeline;
    private readonly scanPipeline: GPUComputePipeline;
    private readonly scatterPipeline: GPUComputePipeline;
    private readonly simulatePipeline: GPUComputePipeline;
    private readonly renderPipeline: GPURenderPipeline;
    private readonly presentPipeline: GPURenderPipeline;
    private readonly presentLayout: GPUBindGroupLayout;

    // Bind groups (rebuilt when the buffers/textures they point at change)
    private countBG!: GPUBindGroup;
    private scanBG!: GPUBindGroup;
    private scatterBG!: GPUBindGroup;
    private simulateBG!: GPUBindGroup;
    private readonly renderBG: GPUBindGroup;
    private presentBG: GPUBindGroup | null = null;

    private readonly linearSampler: GPUSampler;
    private sceneTexture: GPUTexture | null = null;
    private sceneView: GPUTextureView | null = null;

    private rafId = 0;
    private running = false;
    private destroyed = false;
    private lastNow = 0;
    private time = 0;
    private fpsAccum = 0;
    private fpsFrames = 0;

    constructor(
        private readonly canvas: HTMLCanvasElement,
        private readonly device: GPUDevice,
        private readonly context: GPUCanvasContext,
        private readonly spriteTexture: GPUTexture,
        readonly config: BoidsConfig,
        private readonly options: CreateBoidsEngineOptions,
    ) {
        this.count = config.count;
        this.format = navigator.gpu.getPreferredCanvasFormat();
        device.lost.then((info) => {
            if (info.reason === "destroyed" || this.destroyed) return;
            console.warn("[boids] GPU device lost:", info.message);
            // Stop submitting work to the dead device, and let the owner recover.
            this.stop();
            this.options.onLost?.(info.message);
        });
        device.addEventListener("uncapturederror", (e) => {
            console.error("[boids] WebGPU error:", (e as GPUUncapturedErrorEvent).error.message);
        });

        const boidBytes = this.count * BOID_STRIDE_FLOATS * 4;
        this.boidBuffer = device.createBuffer({
            label: "boids",
            size: boidBytes,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
        this.sortedBuffer = device.createBuffer({
            label: "boids-sorted",
            size: boidBytes,
            usage: GPUBufferUsage.STORAGE,
        });
        this.boidCellBuffer = device.createBuffer({
            label: "boid-cell",
            size: this.count * 8,
            usage: GPUBufferUsage.STORAGE,
        });
        this.simParamsBuffer = device.createBuffer({
            label: "sim-params",
            size: this.simParams.byteLength,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
        this.viewBuffer = device.createBuffer({
            label: "view",
            size: this.viewF32.byteLength,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
        this.postBuffer = device.createBuffer({
            label: "post",
            size: this.postF32.byteLength,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });

        const compute = (label: string, code: string) =>
            device.createComputePipeline({
                label,
                layout: "auto",
                compute: { module: device.createShaderModule({ label, code }), entryPoint: "main" },
            });
        this.countPipeline = compute("boids-count", countWGSL);
        this.scanPipeline = compute("boids-scan", scanWGSL);
        this.scatterPipeline = compute("boids-scatter", scatterWGSL);
        this.simulatePipeline = compute("boids-simulate", simulateWGSL);

        const renderModule = device.createShaderModule({ label: "boids-render", code: renderWGSL });
        this.renderPipeline = device.createRenderPipeline({
            label: "boids-render",
            layout: "auto",
            vertex: { module: renderModule, entryPoint: "vs" },
            fragment: {
                module: renderModule,
                entryPoint: "fs",
                targets: [
                    {
                        format: SCENE_FORMAT,
                        blend: {
                            // Premultiplied alpha "over"
                            color: {
                                srcFactor: "one",
                                dstFactor: "one-minus-src-alpha",
                                operation: "add",
                            },
                            alpha: {
                                srcFactor: "one",
                                dstFactor: "one-minus-src-alpha",
                                operation: "add",
                            },
                        },
                    },
                ],
            },
            primitive: { topology: "triangle-list" },
        });

        // Explicit layout (not "auto"): "auto" drops bindings the shader doesn't
        // use, and the post-processing shader may or may not read every input
        // at any given time.
        this.presentLayout = device.createBindGroupLayout({
            label: "present",
            entries: [
                {
                    binding: 0,
                    visibility: GPUShaderStage.FRAGMENT,
                    texture: { sampleType: "float" },
                },
                { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
                { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
            ],
        });
        const presentModule = device.createShaderModule({ label: "present", code: presentWGSL });
        this.presentPipeline = device.createRenderPipeline({
            label: "present",
            layout: device.createPipelineLayout({ bindGroupLayouts: [this.presentLayout] }),
            vertex: { module: presentModule, entryPoint: "vs" },
            fragment: {
                module: presentModule,
                entryPoint: "fs",
                targets: [{ format: this.format }],
            },
            primitive: { topology: "triangle-list" },
        });

        this.linearSampler = device.createSampler({
            magFilter: "linear",
            minFilter: "linear",
            mipmapFilter: "linear",
        });

        this.renderBG = device.createBindGroup({
            label: "render",
            layout: this.renderPipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: this.viewBuffer } },
                { binding: 1, resource: { buffer: this.boidBuffer } },
                { binding: 2, resource: this.spriteTexture.createView() },
                { binding: 3, resource: this.linearSampler },
            ],
        });

        this.ensureCellCapacity(1024);
        this.seedBoids();
    }

    start() {
        if (this.running || this.destroyed) return;
        // Configure here rather than in the constructor: in React Strict Mode
        // two engines can be created for the same canvas, and the one that
        // starts last must own it.
        this.context.configure({ device: this.device, format: this.format, alphaMode: "opaque" });
        this.running = true;
        this.lastNow = performance.now();
        this.rafId = requestAnimationFrame(this.frame);
    }

    stop() {
        this.running = false;
        cancelAnimationFrame(this.rafId);
    }

    destroy() {
        if (this.destroyed) return;
        this.stop();
        this.destroyed = true;
        this.input.destroy();
        // No context.unconfigure(): the canvas may already belong to a newer
        // engine (Strict Mode), and unconfiguring would blank it.
        this.device.destroy();
    }

    // ---------------------------------------------------------------------------

    private seedBoids() {
        // Same size source as every frame (syncCanvasSize), so the spiral fits
        // what's actually drawn, e.g. with the mobile URL bar showing.
        const vw = this.canvas.clientWidth || window.innerWidth;
        const vh = this.canvas.clientHeight || window.innerHeight;
        const world = this.computeWorld(vw, vh);
        const spawns = spiralFormation({
            count: this.count,
            viewportWidth: vw,
            viewportHeight: vh,
            worldWidth: world.width,
            worldHeight: world.height,
            minSpeed: this.config.sim.minSpeed,
            maxSpeed: this.config.sim.maxSpeed,
        });
        const data = new Float32Array(this.count * BOID_STRIDE_FLOATS);
        for (let i = 0; i < this.count; i++) {
            const o = i * BOID_STRIDE_FLOATS;
            const b = spawns[i];
            data[o + 0] = b.x;
            data[o + 1] = b.y;
            data[o + 2] = b.vx;
            data[o + 3] = b.vy;
            data[o + 4] = Math.random(); // seed
            data[o + 5] = Math.random() * 10; // phase
        }
        this.device.queue.writeBuffer(this.boidBuffer, 0, data);
    }

    /** World size for a viewport: constant density, always larger than the viewport. */
    private computeWorld(vw: number, vh: number) {
        const { areaPerBoid, minViewportScale: s } = this.config.world;
        const area = Math.max(this.count * areaPerBoid, vw * s * vh * s);
        let width = Math.sqrt((area * vw) / Math.max(vh, 1));
        let height = area / width;
        width = Math.max(width, vw * s);
        height = Math.max(height, vh * s);
        return { width, height };
    }

    private ensureCellCapacity(cells: number) {
        if (cells <= this.cellCapacity) return;
        const capacity = Math.ceil((cells * 1.25) / 256) * 256;
        this.cellCountBuffer?.destroy();
        this.cellStartBuffer?.destroy();
        this.cellCountBuffer = this.device.createBuffer({
            label: "cell-count",
            size: capacity * 4,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
        this.cellStartBuffer = this.device.createBuffer({
            label: "cell-start",
            size: (capacity + 1) * 4,
            usage: GPUBufferUsage.STORAGE,
        });
        this.cellCapacity = capacity;

        const bg = (pipeline: GPUComputePipeline, buffers: GPUBuffer[]) =>
            this.device.createBindGroup({
                layout: pipeline.getBindGroupLayout(0),
                entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })),
            });
        this.countBG = bg(this.countPipeline, [
            this.simParamsBuffer,
            this.boidBuffer,
            this.cellCountBuffer,
            this.boidCellBuffer,
        ]);
        this.scanBG = bg(this.scanPipeline, [
            this.simParamsBuffer,
            this.cellCountBuffer,
            this.cellStartBuffer,
        ]);
        this.scatterBG = bg(this.scatterPipeline, [
            this.simParamsBuffer,
            this.boidBuffer,
            this.boidCellBuffer,
            this.cellStartBuffer,
            this.sortedBuffer,
        ]);
        this.simulateBG = bg(this.simulatePipeline, [
            this.simParamsBuffer,
            this.sortedBuffer,
            this.cellStartBuffer,
            this.boidBuffer,
        ]);
    }

    /** Matches the canvas backing store to its CSS size × DPR. Returns the CSS size. */
    private syncCanvasSize() {
        const cssW = Math.max(1, this.canvas.clientWidth);
        const cssH = Math.max(1, this.canvas.clientHeight);
        const dpr = Math.min(window.devicePixelRatio || 1, this.config.render.maxDpr);
        const maxDim = this.device.limits.maxTextureDimension2D;
        const w = Math.min(maxDim, Math.max(1, Math.round(cssW * dpr)));
        const h = Math.min(maxDim, Math.max(1, Math.round(cssH * dpr)));

        if (!this.sceneTexture || this.canvas.width !== w || this.canvas.height !== h) {
            this.canvas.width = w;
            this.canvas.height = h;
            this.sceneTexture?.destroy();
            this.sceneTexture = this.device.createTexture({
                label: "scene",
                size: [w, h],
                format: SCENE_FORMAT,
                usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
            });
            this.sceneView = this.sceneTexture.createView();
            this.presentBG = this.device.createBindGroup({
                label: "present",
                layout: this.presentLayout,
                entries: [
                    { binding: 0, resource: this.sceneView },
                    { binding: 1, resource: this.linearSampler },
                    { binding: 2, resource: { buffer: this.postBuffer } },
                ],
            });
        }
        return { cssW, cssH, pxW: w, pxH: h };
    }

    private frame = (now: number) => {
        if (!this.running) return;
        this.rafId = requestAnimationFrame(this.frame);

        const realDt = Math.max(0, (now - this.lastNow) / 1000);
        this.lastNow = now;
        this.updateFps(realDt);

        const cfg = this.config;
        const dt = Math.min(realDt, MAX_DT) * cfg.sim.timeScale;
        this.time += dt;

        const { cssW, cssH, pxW, pxH } = this.syncCanvasSize();
        const world = this.computeWorld(cssW, cssH);
        this.stats.worldWidth = world.width;
        this.stats.worldHeight = world.height;

        // Grid: cells at least `vision` wide, and at least 3 per axis so the 3×3
        // search never visits the same cell twice across the wrap. With 3 cells
        // a cell is world/3 wide, so vision is capped there: a radius larger
        // than a cell would miss neighbours outside the 3×3 block.
        const vision = Math.max(
            1,
            Math.min(cfg.sim.visionRadius, world.width / 3, world.height / 3),
        );
        const cols = Math.max(3, Math.floor(world.width / vision));
        const rows = Math.max(3, Math.floor(world.height / vision));
        const numCells = cols * rows;
        this.ensureCellCapacity(numCells);
        this.stats.cells = numCells;

        // ---- Input → sim params ----
        const p = this.input.sample(realDt, cfg.mouse.velocitySmoothing);
        // Client px (y down, origin top-left) → world (y up, origin centre).
        const toWorldX = (x: number) => x - cssW * 0.5;
        const toWorldY = (y: number) => cssH * 0.5 - y;
        const cursorSpeed = Math.hypot(p.vx, p.vy);
        const strength = p.present
            ? Math.min(1, cursorSpeed / Math.max(1, cfg.mouse.maxCursorSpeed))
            : 0;

        const f = this.simF32;
        const u = this.simU32;
        f.set([world.width, world.height, world.width / cols, world.height / rows], 0);
        u.set([cols, rows, numCells, this.count], 4);
        f.set([dt, this.time, cfg.sim.maxNeighbors, 0], 8);
        f.set(
            [
                vision,
                Math.min(cfg.sim.separationRadius, vision),
                cfg.sim.minSpeed,
                cfg.sim.maxSpeed,
            ],
            12,
        );
        f.set(
            [
                cfg.sim.alignWeight,
                cfg.sim.cohesionWeight,
                cfg.sim.separationWeight,
                cfg.sim.maxSteer,
            ],
            16,
        );
        f.set(
            [
                cfg.sim.wander,
                cfg.sim.speedRecovery,
                cfg.sim.speedVariance,
                cfg.mouse.falloffExponent,
            ],
            20,
        );
        f.set([toWorldX(p.x), toWorldY(p.y), p.vx, -p.vy], 24);
        f.set([strength, cfg.mouse.influenceRadius, cfg.mouse.maxWeight, cfg.mouse.forceBoost], 28);
        const pressX = p.released ? p.releaseX : p.x;
        const pressY = p.released ? p.releaseY : p.y;
        f.set([toWorldX(pressX), toWorldY(pressY), p.down ? 1 : 0, p.released ? 1 : 0], 32);
        f.set([cfg.press.radius, cfg.press.attractSpeed, cfg.press.attractRate, 0], 36);
        f.set(
            [
                cfg.release.radius,
                cfg.release.scatterSpeed,
                cfg.release.edgeFactor,
                cfg.release.jitter,
            ],
            40,
        );
        f.set([cfg.release.speedJitter, cfg.release.override, 0, 0], 44);
        f.set(
            [cssW * 0.5, cssH * 0.5, cfg.sim.centerWeight, Math.min(cfg.sim.centerInner, 0.99)],
            48,
        );
        this.device.queue.writeBuffer(this.simParamsBuffer, 0, this.simParams);

        // ---- View params ----
        const art = cfg.art;
        const sheet = art.sprite;
        const sheetRows = Math.ceil(sheet.frameCount / sheet.columns);
        const v = this.viewF32;
        v.set([cssW, cssH, 0, 0], 0);
        v.set([0, 0, this.time, cfg.sim.maxSpeed], 4);
        v.set([art.size, art.sizeJitter, art.aspect, art.speedStretch], 8);
        v.set([sheet.columns, sheetRows, sheet.frameCount, art.fps], 12);
        v.set(art.colorA, 16);
        v.set(art.colorB, 20);
        this.device.queue.writeBuffer(this.viewBuffer, 0, v);

        this.postF32.set([this.time, pxW, pxH, 0]);
        this.device.queue.writeBuffer(this.postBuffer, 0, this.postF32);

        // ---- Encode ----
        const encoder = this.device.createCommandEncoder({ label: "boids-frame" });
        encoder.clearBuffer(this.cellCountBuffer, 0, numCells * 4);

        const groups = Math.ceil(this.count / WORKGROUP_SIZE);
        const cp = encoder.beginComputePass({ label: "boids-sim" });
        cp.setPipeline(this.countPipeline);
        cp.setBindGroup(0, this.countBG);
        cp.dispatchWorkgroups(groups);
        cp.setPipeline(this.scanPipeline);
        cp.setBindGroup(0, this.scanBG);
        cp.dispatchWorkgroups(1);
        cp.setPipeline(this.scatterPipeline);
        cp.setBindGroup(0, this.scatterBG);
        cp.dispatchWorkgroups(groups);
        cp.setPipeline(this.simulatePipeline);
        cp.setBindGroup(0, this.simulateBG);
        cp.dispatchWorkgroups(groups);
        cp.end();

        const bg = art.background;
        const scenePass = encoder.beginRenderPass({
            label: "boids-scene",
            colorAttachments: [
                {
                    view: this.sceneView!,
                    clearValue: { r: bg[0], g: bg[1], b: bg[2], a: bg[3] },
                    loadOp: "clear",
                    storeOp: "store",
                },
            ],
        });
        scenePass.setPipeline(this.renderPipeline);
        scenePass.setBindGroup(0, this.renderBG);
        scenePass.draw(6, this.count);
        scenePass.end();

        const presentPass = encoder.beginRenderPass({
            label: "present",
            colorAttachments: [
                {
                    view: this.context.getCurrentTexture().createView(),
                    loadOp: "clear",
                    clearValue: { r: 0, g: 0, b: 0, a: 1 },
                    storeOp: "store",
                },
            ],
        });
        presentPass.setPipeline(this.presentPipeline);
        presentPass.setBindGroup(0, this.presentBG!);
        presentPass.draw(3);
        presentPass.end();

        this.device.queue.submit([encoder.finish()]);
    };

    private updateFps(dt: number) {
        this.fpsAccum += dt;
        this.fpsFrames++;
        if (this.fpsAccum >= 0.5) {
            this.stats.fps = this.fpsFrames / this.fpsAccum;
            this.stats.frameMs = (this.fpsAccum / this.fpsFrames) * 1000;
            this.fpsAccum = 0;
            this.fpsFrames = 0;
        }
    }
}

// -----------------------------------------------------------------------------
// Sprite loading

/**
 * Uploads a sprite sheet with a full mip chain, built by repeatedly halving
 * on a 2D canvas. Boids are drawn far smaller than the source frames, so
 * without mips they shimmer. Frame sizes are powers of two, so frames stay
 * aligned at every mip level.
 */
async function loadSpriteTexture(device: GPUDevice, sheet: SpriteSheet): Promise<GPUTexture> {
    let base: CanvasImageSource & { width: number; height: number };
    if (typeof sheet.source === "string") {
        const res = await fetch(sheet.source);
        if (!res.ok) {
            throw new Error(`Sprite sheet ${sheet.source}: HTTP ${res.status}`);
        }
        const blob = await res.blob();
        base = await createImageBitmap(blob, { premultiplyAlpha: "none" });
    } else {
        base = sheet.source();
    }

    const width = base.width;
    const height = base.height;
    // Stop once a frame is 4px.
    const levels = Math.max(1, Math.floor(Math.log2(sheet.frameSize)) - 1);
    const texture = device.createTexture({
        label: "boid-sprite",
        size: [width, height],
        format: "rgba8unorm",
        mipLevelCount: levels,
        usage:
            GPUTextureUsage.TEXTURE_BINDING |
            GPUTextureUsage.COPY_DST |
            GPUTextureUsage.RENDER_ATTACHMENT,
    });

    let src: CanvasImageSource = base;
    for (let level = 0; level < levels; level++) {
        const w = Math.max(1, width >> level);
        const h = Math.max(1, height >> level);
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("2D canvas unavailable");
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(src, 0, 0, w, h);
        device.queue.copyExternalImageToTexture(
            { source: canvas },
            { texture, mipLevel: level, premultipliedAlpha: true },
            [w, h],
        );
        src = canvas;
    }
    return texture;
}
