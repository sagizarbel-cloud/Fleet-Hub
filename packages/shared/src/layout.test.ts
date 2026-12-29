import { describe, expect, it } from 'vitest';
import { DASHBOARD_SCREEN, VEHICLE_SCREEN, layoutsSchema } from './layout';

describe('panel layouts', () => {
  const base = DASHBOARD_SCREEN.defaults;

  it('keeps a saved layout from before sections could be removed', () => {
    expect(DASHBOARD_SCREEN.of(base)).toEqual(base);
  });

  it('keeps removed dashboard sections in their places', () => {
    const saved = { ...base, hidden: ['fuel'] };
    expect(DASHBOARD_SCREEN.of(saved)).toEqual(saved);
    expect(layoutsSchema.safeParse({ dashboard: saved }).success).toBe(true);
  });

  it('refuses unknown panels and panels a page does not let go', () => {
    expect(DASHBOARD_SCREEN.schema.safeParse({ ...base, hidden: ['nope'] }).success).toBe(false);
    const vehicle = { ...VEHICLE_SCREEN.defaults, hidden: ['records'] };
    expect(VEHICLE_SCREEN.schema.safeParse(vehicle).success).toBe(false);
    expect(VEHICLE_SCREEN.of(vehicle)).toEqual(VEHICLE_SCREEN.defaults);
  });
});
