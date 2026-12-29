import type { ExcavatorTool } from '@fleet-hub/shared';

type P = readonly [number, number];

/** A plate of a tool: a side profile (x forward, z up, metres) pushed across [y0, y1] from the arm's middle. */
export interface ToolPlate {
  profile: readonly P[];
  y: readonly [number, number];
}

/**
 * The tools added on 2026-12-29 (Tzahi's list), drawn in the 3D model's digging pose: the
 * tool hangs from the stick's pin at about (6.3, 1.5) and stands on the ground (z = 0). The
 * hand-drawn 2D views use the same shapes, scaled to their shorter arm.
 */
export type ExtraTool = Exclude<ExcavatorTool, 'bucket' | 'hammer'>;

const mirror = (pts: readonly P[], about: number): P[] =>
  pts.map(([x, z]) => [2 * about - x, z] as const).reverse();

/** The block every tool bolts to under the pin. */
const mount = (w = 0.3): ToolPlate => ({
  profile: [
    [6.05, 1.62],
    [6.58, 1.62],
    [6.52, 1.28],
    [6.1, 1.28],
  ],
  y: [-w, w],
});

const grappleJaw: P[] = [
  [6.38, 1.3],
  [6.58, 1.3],
  [7.08, 0.72],
  [7.0, 0.16],
  [6.78, 0.04],
  [6.84, 0.26],
  [6.86, 0.66],
  [6.46, 1.08],
];

export const TOOL_PLATES: Record<ExtraTool, ToolPlate[]> = {
  // Wide, shallow and toothless, for cleaning ditches and grading.
  ditchBucket: [
    {
      profile: [
        [5.95, 1.62],
        [6.72, 1.64],
        [6.98, 1.22],
        [6.92, 0.62],
        [6.62, 0.14],
        [6.3, 0.03],
        [5.2, 0.02],
        [5.24, 0.12],
        [5.9, 0.42],
      ],
      y: [-0.95, 0.95],
    },
  ],
  // One heavy curved tooth for breaking hard ground.
  ripper: [
    mount(0.28),
    {
      profile: [
        [6.12, 1.3],
        [6.52, 1.3],
        [6.48, 0.62],
        [6.28, 0.22],
        [5.95, 0.02],
        [5.82, 0.08],
        [6.04, 0.46],
        [6.14, 0.92],
      ],
      y: [-0.09, 0.09],
    },
  ],
  // Two jaws of three tines each, open over the ground.
  grapple: [
    mount(0.4),
    ...[-0.42, -0.03, 0.36].flatMap((y): ToolPlate[] => [
      { profile: grappleJaw, y: [y, y + 0.07] },
      { profile: mirror(grappleJaw, 6.3), y: [y + 0.02, y + 0.09] },
    ]),
  ],
  // A housing with a heavy jaw on each side, like a beak, for crushing concrete.
  crusher: [
    {
      profile: [
        [6.02, 1.62],
        [6.6, 1.62],
        [6.56, 0.92],
        [6.06, 0.92],
      ],
      y: [-0.34, 0.34],
    },
    {
      profile: [
        [6.06, 0.96],
        [6.3, 0.96],
        [6.18, 0.4],
        [5.86, 0.08],
        [5.76, 0.2],
        [5.92, 0.6],
      ],
      y: [-0.28, 0.28],
    },
    {
      profile: [
        [6.32, 0.96],
        [6.56, 0.96],
        [6.78, 0.58],
        [6.8, 0.1],
        [6.62, 0.18],
        [6.44, 0.6],
      ],
      y: [-0.28, 0.28],
    },
  ],
  // A vibrating motor housing on a flat plate.
  compactor: [
    {
      profile: [
        [6.04, 1.62],
        [6.58, 1.62],
        [6.62, 0.24],
        [6.0, 0.24],
      ],
      y: [-0.36, 0.36],
    },
    {
      profile: [
        [5.72, 0.24],
        [6.9, 0.24],
        [6.95, 0.12],
        [6.9, 0.0],
        [5.72, 0.0],
        [5.67, 0.12],
      ],
      y: [-0.48, 0.48],
    },
  ],
  // A drive head with the screw hanging below it (the 3D model turns these into round parts).
  auger: [
    {
      profile: [
        [6.08, 1.62],
        [6.52, 1.62],
        [6.52, 1.02],
        [6.08, 1.02],
      ],
      y: [-0.22, 0.22],
    },
    {
      profile: [
        [6.24, 1.02],
        [6.36, 1.02],
        [6.36, 0.12],
        [6.3, 0.0],
        [6.24, 0.12],
      ],
      y: [-0.06, 0.06],
    },
    ...[0.18, 0.38, 0.58, 0.78].map((z): ToolPlate => ({
      profile: [
        [6.02, z + 0.06],
        [6.58, z + 0.12],
        [6.58, z + 0.16],
        [6.02, z + 0.1],
      ],
      y: [-0.28, 0.28],
    })),
  ],
};
