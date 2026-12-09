/**
 * WGSL shared by the simulation and render shaders.
 *
 * Keep `Boid` in step with BOID_STRIDE_FLOATS in engine.ts, and `SimParams`
 * in step with SIM_PARAMS_VEC4S and the packing in frame() in engine.ts
 * (the "Input → sim params" block).
 */
export const commonWGSL = /* wgsl */ `
struct Boid {
    pos: vec2f,
    vel: vec2f,
    // Random value in [0, 1), fixed for the boid's lifetime. Use it for
    // per-boid variation (colour, size, sprite variant, ...).
    seed: f32,
    // Animation clock. It advances faster when the boid flies faster.
    phase: f32,
    _pad0: f32,
    _pad1: f32,
};

struct SimParams {
    world: vec4f,    // xy = world size, zw = cell size
    grid: vec4u,     // x = cols, y = rows, z = cell count, w = boid count
    timing: vec4f,   // x = dt, y = time, z = max neighbours, w = unused
    speeds: vec4f,   // x = vision radius, y = separation radius, z = min speed, w = max speed
    weights: vec4f,  // x = align, y = cohesion, z = separation, w = max steer
    misc: vec4f,     // x = wander, y = speed recovery, z = speed variance,
                     // w = mouse falloff exponent
    mouse: vec4f,    // xy = synthetic boid pos, zw = synthetic boid vel
    mouseP: vec4f,   // x = strength 0..1, y = influence radius, z = max weight, w = force boost
    press: vec4f,    // xy = pointer pos, z = holding (0/1), w = scatter this frame (0/1)
    pressP: vec4f,   // x = press radius, y = attract speed, z = attract rate, w = unused
    releaseP: vec4f, // x = release radius, y = scatter speed, z = edge factor, w = angle jitter
    releaseQ: vec4f, // x = speed jitter, y = override (0..1), zw = unused
    center: vec4f,   // xy = viewport half size (px), z = centre weight, w = inner zone
};

fn hash11(x: u32) -> f32 {
    // PCG-style integer hash, mapped to [0, 1).
    var v = x * 747796405u + 2891336453u;
    v = ((v >> ((v >> 28u) + 4u)) ^ v) * 277803737u;
    v = (v >> 22u) ^ v;
    return f32(v) / 4294967296.0;
}

// Shortest offset from a to b in a wrapping world.
fn wrapDelta(a: vec2f, b: vec2f, worldSize: vec2f) -> vec2f {
    let d = b - a;
    return d - worldSize * round(d / worldSize);
}

// Wrap a position into [-worldSize/2, worldSize/2).
fn wrapPos(p: vec2f, worldSize: vec2f) -> vec2f {
    return p - worldSize * floor((p + 0.5 * worldSize) / worldSize);
}

fn cellCoord(p: vec2f, params: SimParams) -> vec2i {
    let gridSize = vec2i(params.grid.xy);
    let c = vec2i(floor((p + 0.5 * params.world.xy) / params.world.zw));
    return clamp(c, vec2i(0), gridSize - 1);
}

fn cellIndex(c: vec2i, params: SimParams) -> u32 {
    return u32(c.y) * params.grid.x + u32(c.x);
}
`;
