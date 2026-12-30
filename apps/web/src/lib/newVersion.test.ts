import { describe, expect, it } from 'vitest';
import { isNewVersionError } from './newVersion';

describe('isNewVersionError', () => {
  it('spots a missing lazy file in each browser', () => {
    // Safari, when the server answered index.html instead of the old file
    expect(
      isNewVersionError(new TypeError("'text/html' is not a valid JavaScript MIME type.")),
    ).toBe(true);
    expect(isNewVersionError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(
      isNewVersionError(
        new TypeError('Failed to fetch dynamically imported module: https://x/assets/a.js'),
      ),
    ).toBe(true);
    expect(isNewVersionError(new Error('error loading dynamically imported module'))).toBe(true);
  });
  it('leaves other errors alone', () => {
    expect(isNewVersionError(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isNewVersionError({ status: 404 })).toBe(false);
  });
});
