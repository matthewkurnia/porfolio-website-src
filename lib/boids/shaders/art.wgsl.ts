/**
 * ART DIRECTION HOOKS
 * ===================
 * This is the file to edit to change how a boid looks. The render shader
 * (render.wgsl.ts) calls these functions, and everything else (orientation,
 * placement, atlas lookup, blending) is handled there.
 *
 * Available inside the hooks:
 *   boid.pos / boid.vel  world position and velocity (px, px/s)
 *   boid.seed            fixed random value in [0, 1) for each boid
 *   boid.phase           animation clock (seconds at max speed; faster boids tick faster)
 *   view.camera.z        global time (s)
 *   view.camera.w        sim max speed (to normalise speed)
 *   view.sprite          x = columns, y = rows, z = frame count, w = fps
 *   view.colorA/colorB   palette from config.art
 *
 * Colours are sRGB values written directly to the screen, the same as CSS.
 */
export const artWGSL = /* wgsl */ `
// Vertex hook. 'local' is the quad corner in boid space, in px: +x is
// forward (along velocity), +y is to the boid's left. 'corner' is the same
// corner in unit quad space ([-0.5, 0.5]²). Return the moved corner. Use this
// for procedural deformation (bend into turns, squash/stretch, wobble...).
fn artVertex(local: vec2f, corner: vec2f, boid: Boid, view: View) -> vec2f {
    return local;
}

// Frame selection for frame-by-frame sprite animation. The default plays
// the sheet in a loop, offset per boid so they don't flap in sync.
fn artFrame(boid: Boid, view: View) -> u32 {
    let frameCount = u32(view.sprite.z);
    let f = floor(boid.phase * view.sprite.w + boid.seed * view.sprite.z);
    return u32(f) % frameCount;
}

// Fragment hook. 'texel' is the premultiplied sprite sample. Return
// premultiplied RGBA. The sheet is white, so it takes the tint.
fn artFragment(texel: vec4f, in: BoidVaryings, view: View) -> vec4f {
    let tint = mix(view.colorA, view.colorB, in.seed);
    return vec4f(texel.rgb * tint.rgb, texel.a) * tint.a;
}
`;
