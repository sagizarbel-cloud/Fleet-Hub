import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Combine, Download, Laptop, Server, Trash2, Upload } from 'lucide-react';
import {
  COPY_DATE_FIELDS,
  type CopyField,
  type CopyValue,
  type CopyVehicle,
  type LaptopComparison,
} from '@fleet-hub/shared';
import { Sheet } from '@/components/Sheet';
import { Button } from '@/components/ui/button';
import { ApiError } from '@/lib/api';
import { isolate } from '@/lib/bidi';
import { cn } from '@/lib/cn';
import { dateFormat, localeOf, numberFormat } from '@/lib/intl';
import { prefersReducedMotion } from '@/lib/motion';
import { errorProps, INPUT, Labeled } from '@/money/form';
import { ApproveSheet } from './ApproveSheet';
import {
  useApplyLaptopCopy,
  useDiscardLaptopCopy,
  useExportLaptopCopy,
  useLaptopCopy,
  useUploadLaptopCopy,
} from './api';
import { Panel } from './MySettings';
import { SettingsSkeleton } from './SettingsPage';

const CODES_ID = 'codes-password';
const CODES_MIN = 8;
const UPLOAD_ERRORS = ['not_a_copy', 'copy_damaged', 'other_version'] as const;

/**
 * Moving the Windows laptop's data to the server (Sagi, 2026-12-29): the laptop saves one file,
 * the server keeps it apart, shows what differs, and a data owner picks which data stays.
 */
export function LaptopCopy() {
  const { t } = useTranslation();
  const state = useLaptopCopy();
  if (state.isPending) return <SettingsSkeleton />;
  if (state.isError)
    return (
      <div className="glass grid gap-3 p-6 text-center">
        <p>{t('settings.loadFailed')}</p>
        <Button
          variant="outline"
          size="sm"
          className="mx-auto"
          onClick={() => void state.refetch()}
        >
          {t('dashboard.retry')}
        </Button>
      </div>
    );
  const { mode, startCodes, comparison, canApprove } = state.data;
  return (
    <div className="space-y-3" data-testid="laptop-copy">
      {mode === 'export' ? (
        <SaveCopy startCodes={startCodes} />
      ) : comparison ? (
        <Comparison data={comparison} canApprove={canApprove} />
      ) : (
        <UploadCopy />
      )}
    </div>
  );
}

function SaveCopy({ startCodes }: { startCodes: number }) {
  const { t } = useTranslation();
  const save = useExportLaptopCopy();
  const [password, setPassword] = useState('');
  const [tooShort, setTooShort] = useState(false);
  const error = tooShort ? 'settings.move.save.codesShort' : undefined;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const short = startCodes > 0 && password.length < CODES_MIN;
    setTooShort(short);
    if (!short) save.mutate(startCodes > 0 ? password : undefined);
  };
  return (
    <Panel title={t('settings.move.save.title')} hint={t('settings.move.save.hint')}>
      <form onSubmit={submit} className="space-y-3 text-sm" noValidate>
        {startCodes > 0 && (
          <Labeled
            id={CODES_ID}
            label={t('settings.move.save.codesPassword')}
            hint={t('settings.move.save.codesHint', { count: startCodes })}
            required
            error={error}
            className="max-w-sm"
          >
            <input
              {...errorProps(CODES_ID, error)}
              type="text"
              autoComplete="off"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setTooShort(false);
              }}
              className={INPUT}
            />
          </Labeled>
        )}
        <Button type="submit" disabled={save.isPending} data-testid="laptop-save">
          <Download aria-hidden />
          {t(save.isPending ? 'settings.move.save.working' : 'settings.move.save.submit')}
        </Button>
        {save.isError && (
          <p role="alert" className="text-bad">
            {t('settings.move.save.failed')}
          </p>
        )}
        {save.isSuccess && (
          <p role="status" className="text-ok">
            {t('settings.move.save.done')}
          </p>
        )}
      </form>
    </Panel>
  );
}

function UploadCopy() {
  const { t } = useTranslation();
  const [percent, setPercent] = useState(0);
  const upload = useUploadLaptopCopy(setPercent);
  const code = upload.error instanceof ApiError ? upload.error.code : null;
  const known = UPLOAD_ERRORS.find((c) => c === code) ?? 'other';
  return (
    <Panel title={t('settings.move.upload.title')} hint={t('settings.move.upload.hint')}>
      <Button asChild className={cn(upload.isPending && 'pointer-events-none opacity-50')}>
        <label className="cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--fh-accent)]">
          <Upload aria-hidden />
          {t('settings.move.upload.choose')}
          <input
            type="file"
            accept=".fleethub"
            className="sr-only"
            disabled={upload.isPending}
            data-testid="laptop-file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              setPercent(0);
              upload.mutate(file);
            }}
          />
        </label>
      </Button>
      {upload.isPending && (
        <p role="status" className="text-sm">
          {t(percent < 100 ? 'settings.move.upload.working' : 'settings.move.upload.checking', {
            percent,
          })}
        </p>
      )}
      {upload.isError && (
        <p role="alert" className="text-bad text-sm">
          {t(`settings.move.upload.error.${known}`)}
        </p>
      )}
    </Panel>
  );
}

const differs = (v: CopyVehicle) => v.on !== 'both' || v.fields.length > 0 || v.records.length > 0;

function Comparison({ data, canApprove }: { data: LaptopComparison; canApprove: boolean }) {
  const { t, i18n } = useTranslation();
  const [all, setAll] = useState(false);
  const locale = localeOf(i18n.language);
  const when = (iso: string | null) =>
    iso
      ? dateFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso))
      : t('settings.move.compare.never');
  const n = (v: number) => numberFormat(locale).format(v);
  const changed = data.vehicles.filter(differs);
  const shown = all ? data.vehicles : changed;

  return (
    <>
      <Panel
        title={t('settings.move.compare.title')}
        hint={t('settings.move.compare.from', {
          date: isolate(when(data.exportedAt)),
          name: isolate(data.exportedBy),
        })}
      >
        {data.missingFiles > 0 && (
          <p className="text-warn text-sm">
            {t('settings.move.compare.missingFiles', { count: data.missingFiles })}
          </p>
        )}
        <table className="w-full max-w-xl text-sm" data-testid="laptop-totals">
          <thead className="text-muted text-xs">
            <tr>
              <th className="py-1 text-start font-medium">
                <span className="sr-only">{t('settings.move.compare.what')}</span>
              </th>
              <th className="px-2 py-1 text-end font-medium">{t('settings.move.server')}</th>
              <th className="py-1 text-end font-medium">{t('settings.move.laptop')}</th>
            </tr>
          </thead>
          <tbody>
            {data.totals.map((row) => (
              <tr
                key={row.key}
                className={cn(
                  'border-border border-t',
                  row.server !== row.laptop && 'font-semibold',
                )}
              >
                <td className="py-1.5">{t(`settings.move.total.${row.key}`)}</td>
                <td className="num px-2 py-1.5 text-end">{n(row.server)}</td>
                <td className="num py-1.5 text-end">{n(row.laptop)}</td>
              </tr>
            ))}
            <tr className="border-border border-t">
              <td className="py-1.5">{t('settings.move.compare.lastChange')}</td>
              <td className="px-2 py-1.5 text-end">
                <bdi>{when(data.lastChange.server)}</bdi>
              </td>
              <td className="py-1.5 text-end">
                <bdi>{when(data.lastChange.laptop)}</bdi>
              </td>
            </tr>
          </tbody>
        </table>
      </Panel>

      <Panel
        title={t('settings.move.compare.vehicles')}
        hint={t('settings.move.compare.vehiclesHint', {
          changed: changed.length,
          total: data.vehicles.length,
        })}
      >
        <label className="flex w-fit items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={all}
            onChange={() => setAll((v) => !v)}
            className="accent-[var(--fh-accent)]"
          />
          {t('settings.move.compare.showAll')}
        </label>
        {shown.length === 0 && (
          <p className="text-muted text-sm">{t('settings.move.compare.same')}</p>
        )}
        <ul className="divide-border divide-y" data-testid="laptop-vehicles">
          {shown.map((v) => (
            <VehicleDiff key={`${v.on}:${v.serial}`} v={v} />
          ))}
        </ul>
        {data.items.length > 0 && (
          <div className="text-sm">
            <h3 className="font-medium">{t('settings.move.compare.items')}</h3>
            <ul className="mt-1 space-y-1">
              {data.items.map((i, k) => (
                <li key={k} className="flex flex-wrap items-center gap-2">
                  <Side on={i.on} /> <bdi>{i.name}</bdi>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Panel>
      <Choice data={data} canApprove={canApprove} />
    </>
  );
}

function Side({ on }: { on: 'server' | 'laptop' }) {
  const { t } = useTranslation();
  const Icon = on === 'server' ? Server : Laptop;
  return (
    <span className="border-border-strong inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-px text-xs">
      <Icon aria-hidden className="size-3" />
      {t(`settings.move.only.${on}`)}
    </span>
  );
}

const LTR: readonly CopyField[] = ['serial', 'vin', 'licenseNo'];

function VehicleDiff({ v }: { v: CopyVehicle }) {
  const { t, i18n } = useTranslation();
  const locale = localeOf(i18n.language);
  const day = (iso: string) => dateFormat(locale, { timeZone: 'UTC' }).format(new Date(iso));
  const show = (key: CopyField, value: CopyValue) => {
    if (value === null)
      return <span className="text-muted">{t('settings.move.compare.blank')}</span>;
    if (typeof value === 'object') return <bdi>{i18n.language === 'he' ? value.he : value.en}</bdi>;
    if (typeof value === 'number')
      return (
        <bdi className="num">{key === 'year' ? value : numberFormat(locale).format(value)}</bdi>
      );
    if (COPY_DATE_FIELDS.includes(key)) return <bdi className="num">{day(value)}</bdi>;
    return LTR.includes(key) ? (
      <bdi dir="ltr" className="num">
        {value}
      </bdi>
    ) : (
      <bdi>{value}</bdi>
    );
  };
  const statusDiffers = v.on === 'both' && v.status.server !== v.status.laptop;
  const details = v.fields.length > 0 || v.records.length > 0 || statusDiffers;
  const head = (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <bdi dir="ltr" className="num font-semibold">
        {v.serial}
      </bdi>
      <bdi className="text-muted">{v.name}</bdi>
      {v.on !== 'both' && <Side on={v.on} />}
      {v.fields.length > 0 && (
        <span className="text-muted text-xs">
          {t('settings.move.compare.fields', { count: v.fields.length })}
        </span>
      )}
      {v.records.length > 0 && (
        <span className="text-muted text-xs">
          {t('settings.move.compare.records', { count: v.records.length })}
        </span>
      )}
    </span>
  );
  if (!details) return <li className="py-2 text-sm">{head}</li>;
  return (
    <li className="py-2 text-sm">
      <details className="group" data-testid={`laptop-vehicle-${v.serial}`}>
        <summary className="flex cursor-pointer list-none items-start gap-1.5 [&::-webkit-details-marker]:hidden">
          <ChevronDown
            aria-hidden
            className="text-muted mt-0.5 size-4 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none"
          />
          {head}
        </summary>
        <div className="mt-2 space-y-3 ps-5">
          {(v.fields.length > 0 || statusDiffers) && (
            <table className="w-full max-w-2xl table-fixed">
              <thead className="text-muted text-xs">
                <tr>
                  <th className="py-1 text-start font-medium">
                    {t('settings.move.compare.field')}
                  </th>
                  <th className="px-2 py-1 text-start font-medium">{t('settings.move.server')}</th>
                  <th className="py-1 text-start font-medium">{t('settings.move.laptop')}</th>
                </tr>
              </thead>
              <tbody>
                {v.fields.map((f) => (
                  <tr key={f.key} className="border-border border-t align-top">
                    <td className="py-1">{t(`vehicleForm.field.${f.key}`)}</td>
                    <td className="px-2 py-1 break-words">{show(f.key, f.server)}</td>
                    <td className="py-1 break-words">{show(f.key, f.laptop)}</td>
                  </tr>
                ))}
                {statusDiffers && (
                  <tr className="border-border border-t">
                    <td className="py-1">{t('settings.move.compare.status')}</td>
                    <td className="px-2 py-1">{t(`status.${v.status.server!}`)}</td>
                    <td className="py-1">{t(`status.${v.status.laptop!}`)}</td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
          {v.records.length > 0 && (
            <ul className="space-y-1.5">
              {v.records.map((r, i) => (
                <li key={i} className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <Side on={r.on} />
                  <span>{t(`vehicle.records.one.${r.kind}`)}</span>
                  {r.date && <bdi className="num text-muted">{day(r.date)}</bdi>}
                  <bdi className="min-w-0 break-words">{r.text}</bdi>
                  {r.clash && (
                    <span className="text-warn text-xs">{t('settings.move.compare.clash')}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>
    </li>
  );
}

/** What the merge adds from the server, and where the laptop's version stays. */
function MergePlan({ data: { merge } }: { data: LaptopComparison }) {
  const { t, i18n } = useTranslation();
  const n = (v: number) => numberFormat(localeOf(i18n.language)).format(v);
  return (
    <div className="space-y-1 text-sm" data-testid="merge-plan">
      <h3 className="font-medium">{t('settings.move.merge.plan')}</h3>
      <ul className="text-muted list-disc space-y-0.5 ps-5">
        <li>
          {t('settings.move.merge.adds', {
            vehicles: n(merge.vehicles),
            items: n(merge.items),
            records: n(merge.records),
            details: n(merge.details),
          })}
        </li>
        <li>
          {t('settings.move.merge.keeps', {
            details: n(merge.keptDetails),
            records: n(merge.keptRecords),
          })}
        </li>
      </ul>
    </div>
  );
}

function Choice({ data, canApprove }: { data: LaptopComparison; canApprove: boolean }) {
  const { t } = useTranslation();
  const [reduced] = useState(prefersReducedMotion);
  const [asking, setAsking] = useState<'merge' | 'laptop' | 'server' | null>(null);
  const [codes, setCodes] = useState('');
  const apply = useApplyLaptopCopy();
  const discard = useDiscardLaptopCopy();
  const issue =
    apply.error instanceof ApiError && !apply.isPending
      ? apply.error.issues.find((i) => i.path === 'codesPassword')
      : undefined;
  const codesError = issue
    ? issue.code === 'required'
      ? 'records.error.required'
      : 'settings.move.apply.codesWrong'
    : undefined;
  const changed = apply.error instanceof ApiError && apply.error.code === 'copy_changed';

  if (!canApprove)
    return <p className="glass text-muted p-4 text-sm">{t('settings.move.ownerOnly')}</p>;
  return (
    <Panel title={t('settings.move.choose.title')} hint={t('settings.move.choose.hint')}>
      <MergePlan data={data} />
      <div className="flex flex-wrap gap-2">
        <Button
          onClick={() => {
            apply.reset();
            setAsking('merge');
          }}
          data-testid="merge-laptop"
        >
          <Combine aria-hidden />
          {t('settings.move.choose.merge')}
        </Button>
        <Button variant="outline" onClick={() => setAsking('server')} data-testid="keep-server">
          <Server aria-hidden />
          {t('settings.move.choose.server')}
        </Button>
        <Button
          variant="outline"
          onClick={() => {
            apply.reset();
            setAsking('laptop');
          }}
          data-testid="use-laptop"
        >
          <Laptop aria-hidden />
          {t('settings.move.choose.laptop')}
        </Button>
      </div>
      {(asking === 'laptop' || asking === 'merge') && (
        <ApproveSheet
          title={t(`settings.move.${asking === 'merge' ? 'merge' : 'apply'}.title`)}
          submit={t(`settings.move.${asking === 'merge' ? 'merge' : 'apply'}.submit`)}
          working={t('settings.move.apply.working')}
          pending={apply.isPending || apply.isSuccess}
          error={issue || changed ? null : apply.error}
          onClose={() => setAsking(null)}
          onSubmit={(password) =>
            apply.mutate(
              {
                how: asking,
                password,
                codesPassword: codes || undefined,
                copyId: data.copyId,
              },
              // Every page shows other data now.
              { onSuccess: () => window.location.assign('/') },
            )
          }
        >
          <p>{t(`settings.move.${asking === 'merge' ? 'merge' : 'apply'}.warning`)}</p>
          <p className="text-muted">{t('settings.move.apply.undo')}</p>
          {changed && (
            <p role="alert" className="text-bad">
              {t('settings.move.apply.changed')}
            </p>
          )}
          {data.startCodes > 0 && (
            <Labeled
              id={CODES_ID}
              label={t('settings.move.apply.codesPassword')}
              hint={t('settings.move.apply.codesHint')}
              required
              error={codesError}
            >
              <input
                {...errorProps(CODES_ID, codesError)}
                type="text"
                autoComplete="off"
                value={codes}
                onChange={(e) => setCodes(e.target.value)}
                className={INPUT}
              />
            </Labeled>
          )}
        </ApproveSheet>
      )}
      {asking === 'server' && (
        <Sheet
          title={t('settings.move.discard.title')}
          onClose={() => setAsking(null)}
          reduced={reduced}
          footer={
            <div className="flex items-center gap-2">
              <Button variant="ghost" className="ms-auto" onClick={() => setAsking(null)}>
                {t('records.cancel')}
              </Button>
              <Button
                onClick={() => discard.mutate(undefined, { onSuccess: () => setAsking(null) })}
                disabled={discard.isPending}
                data-testid="discard-submit"
              >
                <Trash2 aria-hidden />
                {t('settings.move.discard.submit')}
              </Button>
            </div>
          }
        >
          <div className="space-y-3 text-sm">
            <p>{t('settings.move.discard.body')}</p>
            {discard.isError && (
              <p role="alert" className="text-bad">
                {t('settings.move.discard.failed')}
              </p>
            )}
          </div>
        </Sheet>
      )}
    </Panel>
  );
}
