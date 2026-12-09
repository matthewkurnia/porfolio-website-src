/**
 * Starting formation for the boids: a randomised, deliberately lopsided
 * spiral "galaxy" swirling around an off-centre core. The flocking rules
 * then pull it apart into flocks over the first few seconds.
 *
 * Asymmetry is the point. Instead of copies of one arm rotated around the
 * centre, every arm rolls its own angle, winding, length, thickness,
 * density falloff and share of the boids. On top of that the core sits off
 * centre, a few random clumps are dropped along the arms, and the whole
 * shape is bent and warped, so each load gives an uneven distribution.
 *
 * A small share of boids is scattered across the whole world as "dust", so
 * the off-screen buffer isn't empty.
 */

export interface BoidSpawn {
    x: number;
    y: number;
    vx: number;
    vy: number;
}

export interface FormationOptions {
    count: number;
    /** Viewport size in CSS px. The spiral is sized to fill it. */
    viewportWidth: number;
    viewportHeight: number;
    /** World size; dust boids are scattered across all of it. */
    worldWidth: number;
    worldHeight: number;
    minSpeed: number;
    maxSpeed: number;
    random?: () => number;
}

interface Arm {
    angle: number;
    twist: number;
    /** How far out the arm reaches (unit-disc radius). */
    length: number;
    /** Angular thickness (radians). */
    width: number;
    /** Density falloff along the arm: t = rand^power (<1 = fuller rim, >1 = dense core). */
    power: number;
    /** Relative share of boids. */
    weight: number;
}

interface Clump {
    x: number;
    y: number;
    radius: number;
}

const TAU = Math.PI * 2;

/** Wraps v into [-half, half). */
function wrap(v: number, half: number) {
    return ((((v + half) % (2 * half)) + 2 * half) % (2 * half)) - half;
}

export function spiralFormation(opts: FormationOptions): BoidSpawn[] {
    const rand = opts.random ?? Math.random;
    const gauss = () => {
        // Box-Muller
        const u = Math.max(rand(), 1e-9);
        return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * rand());
    };
    const range = (a: number, b: number) => a + rand() * (b - a);

    // ---- Rolled once per load ----
    const spin = rand() < 0.5 ? 1 : -1;
    const baseTwist = range(3.2, 6.0);
    const rotation = rand() * TAU;

    // Each arm is its own thing. The angles start evenly spaced but get pushed
    // around a lot, so arms bunch up on one side.
    const armCount = 2 + Math.floor(rand() * 3); // 2..4
    const arms: Arm[] = [];
    for (let a = 0; a < armCount; a++) {
        arms.push({
            angle: rotation + (a / armCount) * TAU + gauss() * 0.6,
            twist: baseTwist * range(0.65, 1.35),
            length: range(0.5, 1.1),
            width: range(0.07, 0.3),
            power: range(0.35, 1.2),
            weight: range(0.15, 1) ** 1.5, // skewed: often one or two dominant arms
        });
    }
    const totalWeight = arms.reduce((s, a) => s + a.weight, 0);
    const pickArm = () => {
        let r = rand() * totalWeight;
        for (const arm of arms) {
            r -= arm.weight;
            if (r <= 0) return arm;
        }
        return arms[arms.length - 1];
    };

    // Off-centre core, in unit-disc units.
    const coreX = gauss() * 0.15;
    const coreY = gauss() * 0.15;
    const coreR = 0.04;

    // Lopsided bend: a quadratic shear that curves the whole galaxy one way.
    const bendX = gauss() * 0.25;
    const bendY = gauss() * 0.25;

    // Two octaves of sine warp, so arms kink organically.
    const warp = [
        {
            amp: range(0.04, 0.09),
            k1: TAU * range(0.5, 1.2),
            k2: TAU * range(0.5, 1.2),
            p1: rand() * TAU,
            p2: rand() * TAU,
        },
        {
            amp: range(0.01, 0.035),
            k1: TAU * range(2, 4),
            k2: TAU * range(2, 4),
            p1: rand() * TAU,
            p2: rand() * TAU,
        },
    ];

    const dustShare = 0.1;
    const clumpShare = range(0.06, 0.16);
    const clumpCount = 2 + Math.floor(rand() * 5); // 2..6

    // Unit disc → viewport-filling ellipse (slightly overshooting the edges).
    const sx = 0.55 * opts.viewportWidth;
    const sy = 0.55 * opts.viewportHeight;

    /** A point on an arm (unit units, before warping) and its swirl direction. */
    const armPoint = (arm: Arm, t: number, spreadScale = 1) => {
        const spread = arm.width * (1.25 - 0.6 * t) * spreadScale;
        const angle = arm.angle + spin * arm.twist * t + gauss() * spread;
        const r = coreR + t * arm.length + gauss() * 0.025;
        return { x: coreX + Math.cos(angle) * r, y: coreY + Math.sin(angle) * r, angle };
    };

    const shape = (ux: number, uy: number) => {
        let x = ux + bendX * uy * uy;
        let y = uy + bendY * ux * ux;
        for (const w of warp) {
            x += w.amp * Math.sin(y * w.k1 + w.p1);
            y += w.amp * Math.sin(x * w.k2 + w.p2);
        }
        return { x: x * sx, y: y * sy };
    };

    // Clumps sit on random arms, so they read as knots in the spiral.
    const clumps: Clump[] = [];
    for (let c = 0; c < clumpCount; c++) {
        const p = armPoint(pickArm(), range(0.2, 0.95), 0.3);
        clumps.push({ x: p.x, y: p.y, radius: range(0.02, 0.07) });
    }

    const halfW = opts.worldWidth / 2;
    const halfH = opts.worldHeight / 2;

    const out: BoidSpawn[] = [];
    for (let i = 0; i < opts.count; i++) {
        const speed = range(opts.minSpeed, opts.maxSpeed);
        const roll = rand();

        if (roll < dustShare) {
            const a = rand() * TAU;
            out.push({
                x: (rand() - 0.5) * opts.worldWidth,
                y: (rand() - 0.5) * opts.worldHeight,
                vx: Math.cos(a) * speed,
                vy: Math.sin(a) * speed,
            });
            continue;
        }

        let ux: number;
        let uy: number;
        if (roll < dustShare + clumpShare) {
            const c = clumps[Math.floor(rand() * clumps.length)];
            ux = c.x + gauss() * c.radius;
            uy = c.y + gauss() * c.radius;
        } else {
            const arm = pickArm();
            const p = armPoint(arm, rand() ** arm.power);
            ux = p.x;
            uy = p.y;
        }

        const pos = shape(ux, uy);

        // Swirl: orbit the (off-centre) core in the spin direction, measured in
        // screen space so the stretched ellipse is respected, plus some random
        // in/out drift.
        const core = shape(coreX, coreY);
        const rx = pos.x - core.x;
        const ry = pos.y - core.y;
        const rl = Math.hypot(rx, ry) || 1;
        const drift = gauss() * 0.3;
        let vx = (-ry / rl) * spin + (rx / rl) * drift;
        let vy = (rx / rl) * spin + (ry / rl) * drift;
        const len = Math.hypot(vx, vy) || 1;
        vx = (vx / len) * speed;
        vy = (vy / len) * speed;

        out.push({ x: wrap(pos.x, halfW), y: wrap(pos.y, halfH), vx, vy });
    }
    return out;
}
