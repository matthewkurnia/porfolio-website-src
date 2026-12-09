import { commonWGSL } from "./common.wgsl";

/**
 * Simulation passes. They run in order every frame (see engine.ts):
 *
 *   clearBuffer(cellCount)
 *   count    : each boid finds its cell and takes a slot with atomicAdd
 *   scan     : exclusive prefix sum over cellCount gives cellStart (n + 1 entries)
 *   scatter  : copy each boid into `sorted`, grouped by cell
 *   simulate : read `sorted`, look through the 3×3 cells around each boid,
 *              write the result back to `boids` (in sorted order)
 *
 * Each pass is its own module, so bind group layouts can be generated
 * automatically ("auto") without binding clashes.
 */

export const WORKGROUP_SIZE = 64;
export const SCAN_WORKGROUP_SIZE = 256;

export const countWGSL = /* wgsl */ `
${commonWGSL}

@group(0) @binding(0) var<uniform> params: SimParams;
@group(0) @binding(1) var<storage, read> boids: array<Boid>;
@group(0) @binding(2) var<storage, read_write> cellCount: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> boidCell: array<vec2u>; // x = cell, y = slot in cell

@compute @workgroup_size(${WORKGROUP_SIZE})
fn main(@builtin(global_invocation_id) gid: vec3u) {
    let i = gid.x;
    if (i >= params.grid.w) { return; }
    let cell = cellIndex(cellCoord(boids[i].pos, params), params);
    let slot = atomicAdd(&cellCount[cell], 1u);
    boidCell[i] = vec2u(cell, slot);
}
`;

export const scanWGSL = /* wgsl */ `
${commonWGSL}

const WG: u32 = ${SCAN_WORKGROUP_SIZE}u;

@group(0) @binding(0) var<uniform> params: SimParams;
@group(0) @binding(1) var<storage, read> cellCount: array<u32>;
@group(0) @binding(2) var<storage, read_write> cellStart: array<u32>; // cell count + 1 entries

var<workgroup> partial: array<u32, WG>;

// One workgroup handles any number of cells. Each thread serially sums a
// contiguous chunk, a Hillis-Steele scan runs over the WG partial sums, then
// each thread writes its chunk's exclusive prefix.
@compute @workgroup_size(${SCAN_WORKGROUP_SIZE})
fn main(@builtin(local_invocation_index) lid: u32) {
    let n = params.grid.z;
    let chunk = (n + WG - 1u) / WG;
    let start = min(lid * chunk, n);
    let end = min(start + chunk, n);

    var sum = 0u;
    for (var i = start; i < end; i++) {
        sum += cellCount[i];
    }
    partial[lid] = sum;
    workgroupBarrier();

    for (var offset = 1u; offset < WG; offset = offset << 1u) {
        var v = 0u;
        if (lid >= offset) {
            v = partial[lid - offset];
        }
        workgroupBarrier();
        partial[lid] += v;
        workgroupBarrier();
    }

    var running = partial[lid] - sum; // exclusive
    for (var i = start; i < end; i++) {
        cellStart[i] = running;
        running += cellCount[i];
    }
    if (lid == WG - 1u) {
        cellStart[n] = partial[lid];
    }
}
`;

export const scatterWGSL = /* wgsl */ `
${commonWGSL}

@group(0) @binding(0) var<uniform> params: SimParams;
@group(0) @binding(1) var<storage, read> boids: array<Boid>;
@group(0) @binding(2) var<storage, read> boidCell: array<vec2u>;
@group(0) @binding(3) var<storage, read> cellStart: array<u32>;
@group(0) @binding(4) var<storage, read_write> sorted: array<Boid>;

@compute @workgroup_size(${WORKGROUP_SIZE})
fn main(@builtin(global_invocation_id) gid: vec3u) {
    let i = gid.x;
    if (i >= params.grid.w) { return; }
    let cs = boidCell[i];
    sorted[cellStart[cs.x] + cs.y] = boids[i];
}
`;

export const simulateWGSL = /* wgsl */ `
${commonWGSL}

@group(0) @binding(0) var<uniform> params: SimParams;
@group(0) @binding(1) var<storage, read> sorted: array<Boid>;
@group(0) @binding(2) var<storage, read> cellStart: array<u32>;
@group(0) @binding(3) var<storage, read_write> boids: array<Boid>;

const TAU: f32 = 6.2831853;

fn limitLength(v: vec2f, maxLen: f32) -> vec2f {
    let l = length(v);
    if (l > maxLen) { return v * (maxLen / l); }
    return v;
}

// Reynolds/Lague steering: turn the current velocity toward
// direction(v) * maxSpeed, but by no more than maxSteer.
fn steer(v: vec2f, vel: vec2f, maxSpeed: f32, maxSteer: f32) -> vec2f {
    let l = length(v);
    if (l < 1e-5) { return vec2f(0.0); }
    return limitLength(v / l * maxSpeed - vel, maxSteer);
}

fn rotate(v: vec2f, a: f32) -> vec2f {
    let c = cos(a);
    let s = sin(a);
    return vec2f(c * v.x - s * v.y, s * v.x + c * v.y);
}

@compute @workgroup_size(${WORKGROUP_SIZE})
fn main(@builtin(global_invocation_id) gid: vec3u) {
    let i = gid.x;
    if (i >= params.grid.w) { return; }

    var me = sorted[i];
    let worldSize = params.world.xy;
    let gridSize = vec2i(params.grid.xy);
    let myCell = cellCoord(me.pos, params);

    let dt = params.timing.x;
    let time = params.timing.y;
    let maxNeighbors = u32(params.timing.z);
    let vision2 = params.speeds.x * params.speeds.x;
    let sep2 = params.speeds.y * params.speeds.y;
    // Per-boid speed range, so not every boid cruises at the same speed.
    let speedScale = 1.0 + (fract(me.seed * 91.7) - 0.5) * 2.0 * params.misc.z;
    let minSpeed = params.speeds.z * speedScale;
    let maxSpeed = params.speeds.w * speedScale;
    let maxSteer = params.weights.w;

    // ---- Neighbour gather (3×3 cells, toroidal) ----
    var alignSum = vec2f(0.0);
    var cohSum = vec2f(0.0); // sum of offsets to neighbours
    var sepSum = vec2f(0.0);
    var weight = 0.0;
    var seen = 0u;

    for (var dy = -1; dy <= 1; dy++) {
        for (var dx = -1; dx <= 1; dx++) {
            let c = (myCell + vec2i(dx, dy) + gridSize) % gridSize;
            let ci = cellIndex(c, params);
            let end = cellStart[ci + 1u];
            for (var j = cellStart[ci]; j < end && seen < maxNeighbors; j++) {
                if (j == i) { continue; }
                let other = sorted[j];
                let d = wrapDelta(me.pos, other.pos, worldSize);
                let d2 = dot(d, d);
                if (d2 < vision2 && d2 > 1e-6) {
                    seen++;
                    weight += 1.0;
                    alignSum += other.vel;
                    cohSum += d;
                    if (d2 < sep2) {
                        sepSum -= d / d2; // inverse-square push
                    }
                }
            }
        }
    }

    // ---- Synthetic mouse boid ----
    // It joins the alignment and cohesion averages as one heavily weighted
    // neighbour. Its weight grows with cursor speed (mouseP.x) and fades with
    // distance: (1 - dist/radius)^exponent.
    var boost = 1.0;
    let strength = params.mouseP.x;
    if (strength > 0.001) {
        let d = wrapDelta(me.pos, params.mouse.xy, worldSize);
        let dist = length(d);
        let r = params.mouseP.y;
        if (dist < r) {
            let falloff = pow(1.0 - dist / r, params.misc.w);
            let w = strength * falloff * params.mouseP.z;
            alignSum += params.mouse.zw * w;
            cohSum += d * w;
            weight += w;
            boost = 1.0 + (params.mouseP.w - 1.0) * strength * falloff;
        }
    }

    // ---- Steering ----
    var accel = vec2f(0.0);
    if (weight > 0.0) {
        accel += steer(alignSum / weight, me.vel, maxSpeed, maxSteer) * params.weights.x * boost;
        accel += steer(cohSum / weight, me.vel, maxSpeed, maxSteer) * params.weights.y * boost;
    }
    accel += steer(sepSum, me.vel, maxSpeed, maxSteer) * params.weights.z;

    // Centre bias: none near the middle of the screen, ramping up toward the
    // viewport edge and full beyond it. World origin is the screen centre.
    let e = length(me.pos / max(params.center.xy, vec2f(1.0)));
    let centerT = smoothstep(params.center.w, 1.0, e);
    accel += steer(-me.pos, me.vel, maxSpeed, maxSteer) * params.center.z * centerT;

    // Smooth wander, so the flock never settles into one uniform stream.
    let wa = me.seed * TAU * 13.0
                  + 2.5 * sin(time * (0.3 + 0.5 * fract(me.seed * 7.31)) + me.seed * 31.0);
    accel += vec2f(cos(wa), sin(wa)) * params.misc.x;

    me.vel += accel * dt;

    // ---- Press: soft pull toward the pointer while held ----
    if (params.press.z > 0.5) {
        let d = wrapDelta(me.pos, params.press.xy, worldSize);
        let dist = length(d);
        let r = params.pressP.x;
        if (dist < r && dist > 1e-3) {
            let falloff = 1.0 - smoothstep(0.4 * r, r, dist);
            let pull = d / dist * params.pressP.y;
            me.vel = mix(me.vel, pull, 1.0 - exp(-params.pressP.z * falloff * dt));
        }
    }

    // ---- Release: instant, randomised push away from the pointer ----
    if (params.press.w > 0.5) {
        let d = wrapDelta(params.press.xy, me.pos, worldSize);
        let dist = length(d);
        let r = params.releaseP.x;
        if (dist < r) {
            let h = bitcast<u32>(me.seed) ^ bitcast<u32>(time);
            let rndAngle = hash11(h);
            let rndSpeed = hash11(h ^ 0x9e3779b9u);
            var dir = vec2f(cos(me.seed * TAU), sin(me.seed * TAU));
            if (dist > 1e-3) { dir = d / dist; }
            dir = rotate(dir, (rndAngle - 0.5) * 2.0 * params.releaseP.w);
            let speed = params.releaseP.y
                                * mix(1.0, params.releaseP.z, dist / r)
                                * (1.0 - params.releaseQ.x * rndSpeed);
            let push = dir * speed;
            // Blend between replacing the velocity and adding to it.
            me.vel = mix(me.vel + push, push, params.releaseQ.y);
        }
    }

    // ---- Speed limits ----
    // Above maxSpeed the speed eases back down (so scatters stay visible)
    // instead of being cut off hard.
    var speed = length(me.vel);
    var dir = vec2f(1.0, 0.0);
    if (speed > 1e-5) { dir = me.vel / speed; }
    if (speed > maxSpeed) {
        speed = maxSpeed + (speed - maxSpeed) * exp(-params.misc.y * dt);
    }
    speed = max(speed, minSpeed);
    me.vel = dir * speed;

    me.pos = wrapPos(me.pos + me.vel * dt, worldSize);
    // The animation clock runs faster when the boid flies faster
    // (1 per second at max speed).
    me.phase = fract((me.phase + dt * clamp(speed / maxSpeed, 0.3, 3.0)) / 4096.0) * 4096.0;

    boids[i] = me;
}
`;
