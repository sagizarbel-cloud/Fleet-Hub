// After the server is updated, a tab that was already open still points at the old build's
// file names. Opening a page that loads lazily (fleet table, receipts…) then fails to fetch a
// file that no longer exists. Reloading picks up the new build; the guard stops a reload loop
// when the failure has another cause (offline, server down).

const KEY = 'fleethub:new-version-reload';
const GUARD_MS = 10_000;

const CHUNK_ERROR =
  /dynamically imported module|Importing a module script failed|module script|MIME type|Unable to preload CSS|Loading (CSS )?chunk/i;

export function isNewVersionError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return CHUNK_ERROR.test(message);
}

/** Reloads the page once; returns false if it already reloaded moments ago. */
export function reloadForNewVersion(): boolean {
  let last = 0;
  try {
    last = Number(sessionStorage.getItem(KEY) ?? 0);
    if (Date.now() - last < GUARD_MS) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    // Storage blocked (private mode on old Safari): reload anyway, the guard is best effort.
  }
  window.location.reload();
  return true;
}

/** Vite fires this when a lazily loaded file can't be fetched. */
export function watchForNewVersion() {
  window.addEventListener('vite:preloadError', () => {
    reloadForNewVersion();
  });
}
