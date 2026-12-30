import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DatabaseBackup, History } from 'lucide-react';
import type { BackupInfo } from '@fleet-hub/shared';
import { Button } from '@/components/ui/button';
import { isolate } from '@/lib/bidi';
import { dateFormat, localeOf } from '@/lib/intl';
import { useBackups, useCreateBackup, useRestoreBackup } from './api';
import { ApproveSheet } from './ApproveSheet';
import { SettingsSkeleton } from './SettingsPage';

const REASONS = [
  'daily',
  'manual',
  'before-import',
  'before-laptop',
  'before-merge',
  'before-restore',
] as const;
const reasonOf = (r: string) => REASONS.find((k) => k === r) ?? 'other';
const STALE_MS = 48 * 3_600_000;

/** Backups of the whole site, and rolling back to one (Sagi, 2026-12-29). */
export function BackupsAdmin() {
  const { t, i18n } = useTranslation();
  const backups = useBackups();
  const create = useCreateBackup();
  const restore = useRestoreBackup();
  const [target, setTarget] = useState<BackupInfo | null>(null);
  const [now] = useState(Date.now);
  const when = (iso: string) =>
    dateFormat(localeOf(i18n.language), {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));

  if (backups.isPending) return <SettingsSkeleton />;
  if (backups.isError)
    return (
      <div className="glass grid gap-3 p-6 text-center">
        <p>{t('settings.loadFailed')}</p>
        <Button
          variant="outline"
          size="sm"
          className="mx-auto"
          onClick={() => void backups.refetch()}
        >
          {t('dashboard.retry')}
        </Button>
      </div>
    );
  const { enabled, canApprove, items } = backups.data;
  if (!enabled)
    return (
      <p className="glass text-muted p-4 text-sm" data-testid="backups">
        {t('settings.backups.off')}
      </p>
    );

  const nightly = items.find((b) => b.kind === 'nightly');
  const stale = items.length > 0 && (!nightly || now - Date.parse(nightly.at) > STALE_MS);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-muted me-auto max-w-prose text-sm">{t('settings.backups.hint')}</p>
        <Button size="sm" onClick={() => create.mutate()} disabled={create.isPending}>
          <DatabaseBackup aria-hidden />
          {t(create.isPending ? 'settings.backups.working' : 'settings.backups.now')}
        </Button>
      </div>
      {create.isError && (
        <p role="alert" className="text-bad text-sm">
          {t('settings.backups.nowFailed')}
        </p>
      )}
      {stale && (
        <p role="alert" className="text-warn text-sm">
          {t('settings.backups.stale')}
        </p>
      )}
      {!canApprove && <p className="text-muted text-sm">{t('settings.backups.ownerOnly')}</p>}
      {items.length === 0 ? (
        <p className="glass text-muted p-4 text-sm">{t('settings.backups.none')}</p>
      ) : (
        <ul className="grid gap-2" data-testid="backups">
          {items.map((b) => (
            <li key={b.name} className="glass flex flex-wrap items-center gap-x-4 gap-y-2 p-3">
              <div className="min-w-0 flex-1 basis-56">
                <div className="font-medium">
                  <bdi className="num">{when(b.at)}</bdi>
                </div>
                <div className="text-muted text-xs">
                  {t(`settings.backups.reason.${reasonOf(b.reason)}`)}
                  {b.by && <> · {t('settings.backups.by', { name: isolate(b.by) })}</>}
                  {' · '}
                  {t('settings.backups.files', { count: b.files })}
                </div>
              </div>
              {canApprove && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    restore.reset();
                    setTarget(b);
                  }}
                >
                  <History aria-hidden />
                  {t('settings.backups.rollBack')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {target && (
        <ApproveSheet
          title={t('settings.backups.restore.title')}
          submit={t('settings.backups.restore.submit')}
          working={t('settings.backups.restore.working')}
          pending={restore.isPending || restore.isSuccess}
          error={restore.error}
          onClose={() => setTarget(null)}
          // Every page shows other data now, and this sign-in may be newer than the backup.
          onSubmit={(password) =>
            restore.mutate(
              { name: target.name, password },
              { onSuccess: () => window.location.assign('/') },
            )
          }
        >
          <p>{t('settings.backups.restore.warning', { date: isolate(when(target.at)) })}</p>
          <p className="text-muted">{t('settings.backups.restore.undo')}</p>
        </ApproveSheet>
      )}
    </div>
  );
}
