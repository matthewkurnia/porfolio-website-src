/**
 * All boid tunables in one place.
 *
 * Units: world units are CSS pixels, time is seconds.
 * Speeds are px/s, accelerations px/s².
 *
 * Everything under `sim`, `mouse`, `press`, `release` and `art` (except the
 * sprite) is read every frame, so it can be tweaked live (see `?debug`).
 * `count` and `art.sprite` are read once at start-up.
 */

import { chevronSpriteSheet } from "./art/chevron";

export type RGBA = [number, number, number, number];

export interface SpriteSheet {
    /** Image source: a URL to a sprite sheet, or a function that draws one. */
    source: string | (() => HTMLCanvasElement | OffscreenCanvas);
    /** Size of one frame in pixels. Keep it a power of two so mipmaps line up. */
    frameSize: number;
    /** Number of frames, laid out left-to-right, top-to-bottom. */
    frameCount: number;
    /** Columns in the sheet. */
    columns: number;
}

export interface BoidsConfig {
    /** Number of boids. Read once at start-up. */
    count: number;

    world: {
        /**
         * Area each boid gets, in px². With the boid count, this sets the world's
         * area, so density looks the same on any screen.
         */
        areaPerBoid: number;
        /**
         * The world is always at least this many times the viewport on each axis,
         * so the wrap seam stays off-screen.
         */
        minViewportScale: number;
    };

    sim: {
        visionRadius: number;
        separationRadius: number;
        alignWeight: number;
        cohesionWeight: number;
        separationWeight: number;
        /** Maximum steering acceleration per rule. */
        maxSteer: number;
        minSpeed: number;
        maxSpeed: number;
        /**
         * How fast boids above `maxSpeed` (after a scatter) slow back down, in 1/s.
         * Higher means a snappier recovery.
         */
        speedRecovery: number;
        /** Neighbour cap per boid. Bounds the cost when boids crowd together. */
        maxNeighbors: number;
        /** Random wander acceleration. */
        wander: number;
        /**
         * Per-boid spread of min/max speed (0 = all identical, 0.2 = ±20%).
         * Gives the flock some natural unevenness.
         */
        speedVariance: number;
        /** Global time multiplier. */
        timeScale: number;
        /**
         * Gentle steer toward the screen centre, so most boids stay on-screen
         * rather than drifting in the off-screen buffer. 0 = off.
         */
        centerWeight: number;
        /**
         * Where the centre pull starts, as a fraction of the way from the screen
         * centre to its edge (elliptical). The pull ramps from 0 there to full
         * strength at the viewport edge and stays full beyond it.
         */
        centerInner: number;
    };

    /** The "synthetic boid" that follows the cursor. */
    mouse: {
        /** How far away boids can sense the synthetic boid. */
        influenceRadius: number;
        /** Cursor speed (px/s) at which the synthetic boid has full effect. */
        maxCursorSpeed: number;
        /**
         * At full effect, the synthetic boid counts as this many neighbours in the
         * alignment and cohesion averages.
         */
        maxWeight: number;
        /** Extra gain on alignment and cohesion at full effect (1 = none). */
        forceBoost: number;
        /**
         * How fast the effect fades with distance: falloff = (1 - dist/radius)^exponent.
         * 1 = linear, 2 = quadratic (strong near the cursor, weak at the edge).
         */
        falloffExponent: number;
        /** Smoothing rate for the cursor velocity, in 1/s. Higher reacts faster. */
        velocitySmoothing: number;
    };

    /** While the pointer is held down, nearby boids drift softly toward it. */
    press: {
        radius: number;
        /** The speed boids are pulled toward. */
        attractSpeed: number;
        /** How fast velocity blends toward the pull, in 1/s. */
        attractRate: number;
    };

    /** On release, nearby boids are flung away from the pointer at once. */
    release: {
        radius: number;
        /** Speed given to a boid at the release point. */
        scatterSpeed: number;
        /** Speed at the edge of the radius, as a fraction of `scatterSpeed`. */
        edgeFactor: number;
        /** Random angle added to each boid's direction, in radians. */
        jitter: number;
        /** Random reduction of each boid's push speed (0 = none, 1 = anywhere from 0 to full). */
        speedJitter: number;
        /**
         * 1 = the push replaces the boid's velocity outright; 0 = the push is
         * added on top of its current velocity (keeps some momentum, looks more random).
         */
        override: number;
    };

    art: {
        sprite: SpriteSheet;
        /** Boid width in px. */
        size: number;
        /** Random size spread per boid (0 = all the same). */
        sizeJitter: number;
        /** Length/width ratio of the quad. */
        aspect: number;
        /**
         * Stretch along the heading per unit of speed above maxSpeed, e.g. after
         * a scatter (0 = none).
         */
        speedStretch: number;
        /** Animation frames per second at cruising speed. */
        fps: number;
        /** Each boid gets a random colour between these two (sRGB, 0–1). */
        colorA: RGBA;
        colorB: RGBA;
        background: RGBA;
    };

    render: {
        /** Upper limit on devicePixelRatio, to cap fill cost on high-DPI phones. */
        maxDpr: number;
    };
}

export function createDefaultConfig(): BoidsConfig {
    return {
        count: 6000,
        world: {
            areaPerBoid: 800,
            minViewportScale: 1.3,
        },
        sim: {
            visionRadius: 48,
            separationRadius: 26,
            alignWeight: 1.0,
            cohesionWeight: 0.7,
            separationWeight: 2.0,
            maxSteer: 360,
            minSpeed: 83,
            maxSpeed: 195,
            speedRecovery: 2.2,
            maxNeighbors: 32,
            wander: 110,
            speedVariance: 0.18,
            timeScale: 1,
            centerWeight: 0.15,
            centerInner: 0.5,
        },
        mouse: {
            influenceRadius: 320,
            maxCursorSpeed: 1600,
            maxWeight: 144,
            forceBoost: 4.0,
            falloffExponent: 2,
            velocitySmoothing: 10,
        },
        press: {
            radius: 200,
            attractSpeed: 135,
            attractRate: 2.5,
        },
        release: {
            radius: 240,
            scatterSpeed: 380,
            edgeFactor: 0.3,
            jitter: 1.0,
            speedJitter: 0.7,
            override: 0.4,
        },
        art: {
            sprite: chevronSpriteSheet(),
            size: 16,
            sizeJitter: 0.35,
            aspect: 1.0,
            speedStretch: 0.25,
            fps: 7,
            colorA: [0.93, 0.92, 0.88, 1],
            colorB: [0.55, 0.62, 0.72, 1],
            background: [0.055, 0.06, 0.07, 1],
        },
        render: {
            maxDpr: 2,
        },
    };
}
