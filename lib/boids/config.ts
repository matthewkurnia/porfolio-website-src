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
    /** Global time multiplier. */
    timeScale: number;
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
  };

  art: {
    sprite: SpriteSheet;
    /** Boid width in px. */
    size: number;
    /** Random size spread per boid (0 = all the same). */
    sizeJitter: number;
    /** Length/width ratio of the quad. */
    aspect: number;
    /** Stretch along the heading per unit of speed above maxSpeed, e.g. after a scatter (0 = none). */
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
    count: 5000,
    world: {
      areaPerBoid: 1100,
      minViewportScale: 1.3,
    },
    sim: {
      visionRadius: 34,
      separationRadius: 13,
      alignWeight: 1.0,
      cohesionWeight: 0.7,
      separationWeight: 1.7,
      maxSteer: 240,
      minSpeed: 55,
      maxSpeed: 130,
      speedRecovery: 2.2,
      maxNeighbors: 32,
      wander: 40,
      timeScale: 1,
    },
    mouse: {
      influenceRadius: 160,
      maxCursorSpeed: 1600,
      maxWeight: 48,
      forceBoost: 2.0,
      velocitySmoothing: 10,
    },
    press: {
      radius: 200,
      attractSpeed: 90,
      attractRate: 2.5,
    },
    release: {
      radius: 240,
      scatterSpeed: 620,
      edgeFactor: 0.35,
      jitter: 0.35,
    },
    art: {
      sprite: chevronSpriteSheet(),
      size: 9,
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
