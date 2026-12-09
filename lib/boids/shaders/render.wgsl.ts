import { artWGSL } from "./art.wgsl";
import { commonWGSL } from "./common.wgsl";

/**
 * Boid rendering: one instanced quad per boid (6 vertices, no vertex
 * buffers). It reads straight from the simulation storage buffer, so nothing
 * goes back to the CPU. It draws into the offscreen scene texture, never
 * the canvas, which leaves room for post-processing later (present.wgsl.ts).
 *
 * The look is set in art.wgsl.ts.
 */
export const renderWGSL = /* wgsl */ `
${commonWGSL}

struct View {
    viewport: vec4f, // xy = viewport size (CSS px), zw = unused
    camera: vec4f,   // xy = camera centre (world), z = time, w = max speed
    art: vec4f,      // x = size, y = size jitter, z = aspect, w = speed stretch
    sprite: vec4f,   // x = columns, y = rows, z = frame count, w = fps
    colorA: vec4f,
    colorB: vec4f,
};

struct BoidVaryings {
    @builtin(position) position: vec4f,
    @location(0) atlasUv: vec2f,
    // Unit quad UV, 0..1 (x = tail to nose, y = left to right).
    @location(1) quadUv: vec2f,
    @location(2) @interpolate(flat) seed: f32,
    // Speed / max speed.
    @location(3) @interpolate(flat) speed: f32,
    @location(4) @interpolate(flat) phase: f32,
};

${artWGSL}

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> boids: array<Boid>;
@group(0) @binding(2) var spriteTex: texture_2d<f32>;
@group(0) @binding(3) var spriteSampler: sampler;

@vertex
fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> BoidVaryings {
    var corners = array<vec2f, 6>(
        vec2f(-0.5, -0.5), vec2f(0.5, -0.5), vec2f(0.5, 0.5),
        vec2f(-0.5, -0.5), vec2f(0.5, 0.5), vec2f(-0.5, 0.5),
    );
    let corner = corners[vi];
    let boid = boids[ii];

    let speed = length(boid.vel);
    let speedN = speed / view.camera.w;
    var fwd = vec2f(1.0, 0.0);
    if (speed > 1e-5) { fwd = boid.vel / speed; }

    let size = view.art.x * (1.0 + (boid.seed - 0.5) * view.art.y);
    // Stretch along the heading only when going faster than max speed (scatter).
    let stretch = 1.0 + view.art.w * max(speedN - 1.0, 0.0);
    var local = corner * vec2f(size * view.art.z * stretch, size);
    local = artVertex(local, corner, boid, view);

    let rotated = fwd * local.x + vec2f(-fwd.y, fwd.x) * local.y;
    let rel = boid.pos + rotated - view.camera.xy;

    let frame = artFrame(boid, view);
    let cols = max(u32(view.sprite.x), 1u);
    let cell = vec2f(f32(frame % cols), f32(frame / cols));
    let quadUv = vec2f(corner.x + 0.5, 0.5 - corner.y);

    var out: BoidVaryings;
    out.position = vec4f(rel / (0.5 * view.viewport.xy), 0.0, 1.0);
    out.atlasUv = (cell + quadUv) / view.sprite.xy;
    out.quadUv = quadUv;
    out.seed = boid.seed;
    out.speed = speedN;
    out.phase = boid.phase;
    return out;
}

@fragment
fn fs(in: BoidVaryings) -> @location(0) vec4f {
    let texel = textureSample(spriteTex, spriteSampler, in.atlasUv);
    return artFragment(texel, in, view);
}
`;
