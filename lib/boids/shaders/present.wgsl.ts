/**
 * Present pass: copies the offscreen scene texture to the canvas with a
 * fullscreen triangle.
 *
 * POST-PROCESSING GOES HERE. The scene texture holds the whole WebGL/WebGPU
 * frame (background + boids) in rgba16float. Any screen-space effect (grain,
 * dithering, chromatic aberration, palette mapping, feedback trails...) can be
 * added in `fs` below, or as more passes before this one. `post.x` is time
 * in seconds and `post.yz` is the canvas size in device pixels.
 */
export const presentWGSL = /* wgsl */ `
struct Post {
    params: vec4f, // x = time, y = width (px), z = height (px), w = unused
};

@group(0) @binding(0) var sceneTex: texture_2d<f32>;
@group(0) @binding(1) var sceneSampler: sampler;
@group(0) @binding(2) var<uniform> post: Post;

struct VsOut {
    @builtin(position) position: vec4f,
    @location(0) uv: vec2f,
};

@vertex
fn vs(@builtin(vertex_index) vi: u32) -> VsOut {
    var pos = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
    let p = pos[vi];
    var out: VsOut;
    out.position = vec4f(p, 0.0, 1.0);
    out.uv = vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
    return out;
}

@fragment
fn fs(in: VsOut) -> @location(0) vec4f {
    let scene = textureSample(sceneTex, sceneSampler, in.uv);
    // Passthrough for now.
    return vec4f(scene.rgb, 1.0);
}
`;
