import type { RGBA } from "./config";
import type { BoidsEngine } from "./engine";

/**
 * Live tuning panel, enabled with `?debug` in the URL. lil-gui is loaded
 * only in that case, so normal visitors never download it.
 * Returns a cleanup function.
 */
export async function attachDebugPanel(engine: BoidsEngine): Promise<() => void> {
    const { default: GUI } = await import("lil-gui");
    const gui = new GUI({ title: "boids" });
    // Keep the panel from scattering boids when clicked.
    gui.domElement.setAttribute("data-boids-ignore", "");
    const { config, stats } = engine;

    const statsFolder = gui.addFolder("stats");
    statsFolder.add(stats, "fps").decimals(0).listen().disable();
    statsFolder.add(stats, "frameMs").name("frame ms").decimals(2).listen().disable();
    statsFolder.add(stats, "cells").listen().disable();
    statsFolder.add(stats, "worldWidth").name("world w").decimals(0).listen().disable();
    statsFolder.add(stats, "worldHeight").name("world h").decimals(0).listen().disable();

    const sim = gui.addFolder("sim");
    sim.add(config.sim, "visionRadius", 8, 120, 1);
    sim.add(config.sim, "separationRadius", 2, 60, 1);
    sim.add(config.sim, "alignWeight", 0, 5, 0.05);
    sim.add(config.sim, "cohesionWeight", 0, 5, 0.05);
    sim.add(config.sim, "separationWeight", 0, 5, 0.05);
    sim.add(config.sim, "maxSteer", 10, 2000, 5);
    sim.add(config.sim, "minSpeed", 0, 400, 1);
    sim.add(config.sim, "maxSpeed", 10, 800, 1);
    sim.add(config.sim, "speedRecovery", 0.1, 20, 0.1);
    sim.add(config.sim, "maxNeighbors", 1, 128, 1);
    sim.add(config.sim, "wander", 0, 400, 1);
    sim.add(config.sim, "speedVariance", 0, 0.9, 0.01);
    sim.add(config.sim, "timeScale", 0, 3, 0.05);
    sim.add(config.sim, "centerWeight", 0, 3, 0.01);
    sim.add(config.sim, "centerInner", 0, 0.99, 0.01);

    const world = gui.addFolder("world");
    world.add(config.world, "areaPerBoid", 100, 6000, 10);
    world.add(config.world, "minViewportScale", 1.05, 3, 0.05);

    const mouse = gui.addFolder("mouse (synthetic boid)");
    mouse.add(config.mouse, "influenceRadius", 10, 1000, 1);
    mouse.add(config.mouse, "maxCursorSpeed", 100, 6000, 10);
    mouse.add(config.mouse, "maxWeight", 0, 300, 1);
    mouse.add(config.mouse, "forceBoost", 1, 10, 0.1);
    mouse.add(config.mouse, "falloffExponent", 0.25, 6, 0.05);
    mouse.add(config.mouse, "velocitySmoothing", 1, 60, 0.5);

    const press = gui.addFolder("press (hold)");
    press.add(config.press, "radius", 10, 800, 1);
    press.add(config.press, "attractSpeed", 0, 600, 1);
    press.add(config.press, "attractRate", 0, 20, 0.1);

    const release = gui.addFolder("release (scatter)");
    release.add(config.release, "radius", 10, 800, 1);
    release.add(config.release, "scatterSpeed", 0, 3000, 10);
    release.add(config.release, "edgeFactor", 0, 1, 0.01);
    release.add(config.release, "jitter", 0, Math.PI, 0.01);
    release.add(config.release, "speedJitter", 0, 1, 0.01);
    release.add(config.release, "override", 0, 1, 0.01);

    const art = gui.addFolder("art");
    art.add(config.art, "size", 1, 60, 0.5);
    art.add(config.art, "sizeJitter", 0, 1.5, 0.01);
    art.add(config.art, "aspect", 0.25, 4, 0.05);
    art.add(config.art, "speedStretch", 0, 2, 0.01);
    art.add(config.art, "fps", 0, 60, 0.5);
    addColor(art, config.art.colorA, "colorA");
    addColor(art, config.art.colorB, "colorB");
    addColor(art, config.art.background, "background");

    for (const folder of [world, mouse, press, release, art]) folder.close();

    return () => gui.destroy();
}

type Folder = ReturnType<InstanceType<typeof import("lil-gui").default>["addFolder"]>;

/** 0–1 channel → two-digit hex. */
function toHex(c: number) {
    return Math.round(Math.min(1, Math.max(0, c)) * 255)
        .toString(16)
        .padStart(2, "0");
}

/** Edits an RGBA array in place through a hex colour picker. */
function addColor(folder: Folder, rgba: RGBA, name: string) {
    const proxy = { [name]: `#${toHex(rgba[0])}${toHex(rgba[1])}${toHex(rgba[2])}` };
    folder.addColor(proxy, name).onChange((hex: string) => {
        rgba[0] = parseInt(hex.slice(1, 3), 16) / 255;
        rgba[1] = parseInt(hex.slice(3, 5), 16) / 255;
        rgba[2] = parseInt(hex.slice(5, 7), 16) / 255;
    });
}
