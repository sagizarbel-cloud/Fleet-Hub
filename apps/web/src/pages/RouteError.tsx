import { useState } from 'react';
import { useRouteError } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { isNewVersionError, reloadForNewVersion } from '@/lib/newVersion';

/** Shown in place of a page that failed to load or crashed. */
export function RouteError() {
  const error = useRouteError();
  const { t } = useTranslation();
  const stale = isNewVersionError(error);
  // A stale tab reloads at once (at most once every few seconds, see newVersion.ts).
  const [reloading] = useState(() => stale && reloadForNewVersion());

  return (
    <section
      role="alert"
      className="glass m-4 flex min-h-[50vh] flex-col items-center justify-center gap-4 p-8 text-center"
    >
      <h1 className="text-2xl font-semibold">
        {reloading ? t('routeError.updating') : t('routeError.title')}
      </h1>
      {!reloading && (
        <>
          <p className="text-muted max-w-md">
            {stale ? t('routeError.staleHint') : t('routeError.hint')}
          </p>
          <Button type="button" onClick={() => window.location.reload()}>
            {t('routeError.reload')}
          </Button>
        </>
      )}
    </section>
  );
}
