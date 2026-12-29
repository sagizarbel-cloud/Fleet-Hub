import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, History, Loader2, Search } from 'lucide-react';
import { ResizableSheet } from '@/components/ResizableSheet';
import { Button } from '@/components/ui/button';
import { ApiError, api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { numberFormat } from '@/lib/intl';
import { INPUT } from '@/money/form';
import { useCan } from '@/auth/can';
import { useFleetTable } from './table/data';
import { serviceLeft, serviceLeftTone, type FleetRow } from './table/model';
import { useDateFormat } from './FleetGrid';

interface Reading {
  id: string;
  at: string;
  value: number | null;
  previous: number | null;
  source: 'quick' | 'form' | 'record' | 'import';
  note: string | null;
  by: string | null;
}

const enc = encodeURIComponent;

/** Everything a reading changes: the table, the dashboard, the vehicle and its timeline. */
function useSaveReading(serial: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { value: number; correction: boolean; note: string | null }) =>
      api<{ value: number }>(`/vehicles/${enc(serial)}/usage`, { method: 'POST', json: body }),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['fleet', 'table'] }),
        qc.invalidateQueries({ queryKey: ['usage', serial] }),
        qc.invalidateQueries({ queryKey: ['vehicle', serial] }),
        qc.invalidateQueries({ queryKey: ['dashboard'] }),
        qc.invalidateQueries({ queryKey: ['events'] }),
      ]),
  });
}

function HistoryList({ serial, km }: { serial: string; km: boolean }) {
  const { t, i18n } = useTranslation();
  const formatDate = useDateFormat();
  const fmt = numberFormat(i18n.language === 'he' ? 'he-IL' : 'en-IL');
  const list = useQuery({
    queryKey: ['usage', serial],
    queryFn: () => api<{ readings: Reading[] }>(`/vehicles/${enc(serial)}/usage`),
  });
  const unit = (v: number) =>
    t(km ? 'vehicle.units.km' : 'vehicle.units.hours', { value: fmt.format(v) });
  if (list.isPending)
    return <Loader2 aria-hidden className="text-muted mx-auto my-3 size-4 animate-spin" />;
  if (list.isError)
    return (
      <p role="alert" className="text-bad py-2 text-xs">
        {t('records.error.load')}
      </p>
    );
  const rows = list.data.readings;
  if (!rows.length) return <p className="text-muted py-2 text-xs">{t('usage.historyNone')}</p>;
  return (
    <ol className="divide-border divide-y text-xs" data-testid="usage-history">
      {rows.map((r) => (
        <li key={r.id} className="flex flex-wrap items-baseline gap-x-2 py-1.5">
          <span className="num text-muted shrink-0 whitespace-nowrap">{formatDate(r.at)}</span>
          <span className="num font-medium">
            {r.previous !== null && r.value !== null
              ? t('usage.fromTo', { from: unit(r.previous), to: unit(r.value) })
              : r.value !== null
                ? unit(r.value)
                : ''}
          </span>
          <span className="text-muted">
            {t(`usage.source.${r.source}`)}
            {r.by && (
              <>
                {' · '}
                <bdi>{r.by}</bdi>
              </>
            )}
          </span>
          {r.note && (
            <span className="text-muted w-full">
              <bdi>{r.note}</bdi>
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

function Row({ row, canEdit }: { row: FleetRow; canEdit: boolean }) {
  const { t, i18n } = useTranslation();
  const km = row.usageUnit === 'KM';
  const current = km ? row.odometerKm : row.engineHours;
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  const [open, setOpen] = useState(false);
  const [lower, setLower] = useState(false);
  const [saved, setSaved] = useState(false);
  const save = useSaveReading(row.serial);
  const fmt = numberFormat(i18n.language === 'he' ? 'he-IL' : 'en-IL');
  const unit = (v: number) =>
    t(km ? 'vehicle.units.km' : 'vehicle.units.hours', { value: fmt.format(v) });
  const left = serviceLeft(row);
  const tone = serviceLeftTone(row);
  const n = value.trim() === '' ? null : Number(value);
  const bad = n !== null && (!Number.isInteger(n) || n < 0);
  const isLower = n !== null && current !== null && n < current;
  const error =
    save.error instanceof ApiError && save.error.issues.some((i) => i.code === 'below_current')
      ? t('usage.belowCurrent')
      : save.isError
        ? t('usage.failed')
        : null;

  const submit = () => {
    if (n === null || bad) return;
    if (isLower && !lower) {
      setLower(true);
      return;
    }
    setSaved(false);
    save.mutate(
      { value: n, correction: isLower, note: note.trim() || null },
      {
        onSuccess: () => {
          setValue('');
          setNote('');
          setLower(false);
          setSaved(true);
        },
      },
    );
  };

  return (
    <li className="border-border bg-surface rounded-lg border p-2.5" data-testid="usage-row">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">
            <bdi dir="ltr">{row.serial}</bdi>
          </span>
          <span className="text-muted block truncate text-xs">
            <bdi>
              {row.make} {row.model}
            </bdi>
          </span>
        </span>
        <span className="text-end text-xs">
          <span className="text-muted block">{t(km ? 'usage.currentKm' : 'usage.current')}</span>
          <span className="num font-medium">{current === null ? '—' : unit(current)}</span>
        </span>
        {left !== null && (
          <span
            className={cn(
              'num rounded px-1.5 py-0.5 text-xs font-medium',
              tone === 'bad' && 'bg-bad/15 text-bad',
              tone === 'warn' && 'bg-warn/15 text-warn',
              !tone && 'text-muted',
            )}
            data-tone={tone ?? 'ok'}
          >
            {left < 0
              ? t('fleet.serviceLeft.over', { value: unit(-left) })
              : t('usage.left', { value: unit(left) })}
          </span>
        )}
      </div>
      {canEdit && (
        <form
          className="mt-2 flex flex-wrap items-start gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <label className="min-w-28 flex-1">
            <span className="sr-only">
              {t(km ? 'usage.newKm' : 'usage.new', { serial: row.serial })}
            </span>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                setLower(false);
                setSaved(false);
                save.reset();
              }}
              placeholder={t(km ? 'usage.placeholderKm' : 'usage.placeholder')}
              className={cn(INPUT, 'num w-full', bad && 'border-bad')}
              data-testid="usage-input"
            />
          </label>
          <label className="min-w-36 flex-[2]">
            <span className="sr-only">{t('usage.note')}</span>
            <input
              type="text"
              maxLength={200}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t('usage.note')}
              className={cn(INPUT, 'w-full')}
            />
          </label>
          <Button
            type="submit"
            size="sm"
            disabled={n === null || bad || save.isPending}
            data-testid="usage-save"
          >
            {save.isPending ? (
              <Loader2 aria-hidden className="size-4 animate-spin" />
            ) : lower ? (
              t('usage.confirmLower')
            ) : (
              t('usage.save')
            )}
          </Button>
        </form>
      )}
      {lower && !save.isPending && (
        <p className="text-warn mt-1 text-xs" role="status">
          {t('usage.lowerHint')}
        </p>
      )}
      {error && (
        <p role="alert" className="text-bad mt-1 text-xs">
          {error}
        </p>
      )}
      {saved && (
        <p role="status" className="text-ok mt-1 flex items-center gap-1 text-xs">
          <Check aria-hidden className="size-3.5" />
          {t('usage.saved')}
        </p>
      )}
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="text-muted hover:text-text mt-1 flex items-center gap-1 text-xs"
        data-testid="usage-history-toggle"
      >
        <History aria-hidden className="size-3.5" />
        {t('usage.history')}
        <ChevronDown
          aria-hidden
          className={cn('size-3.5 transition-transform', open && 'rotate-180')}
        />
      </button>
      {open && <HistoryList serial={row.serial} km={km} />}
    </li>
  );
}

/**
 * Engine hours (and odometers) typed in from the dashboard, without opening each vehicle's form
 * (2026-12-29, Tzahi's list). Machines on hours come first; each row keeps its history of
 * readings with when and who.
 */
export default function UsageSheet({
  onClose,
  reduced,
}: {
  onClose: () => void;
  reduced: boolean;
}) {
  const { t } = useTranslation();
  const can = useCan();
  const table = useFleetTable();
  const [q, setQ] = useState('');
  const rows = useMemo(() => {
    const all = (table.data ?? []).slice().sort((a, b) => {
      if (a.usageUnit !== b.usageUnit) return a.usageUnit === 'HOURS' ? -1 : 1;
      return a.serial.localeCompare(b.serial, undefined, { numeric: true });
    });
    const s = q.trim().toLocaleLowerCase();
    return s
      ? all.filter((r) =>
          [r.serial, r.make, r.model, r.licenseNo ?? ''].some((v) =>
            v.toLocaleLowerCase().includes(s),
          ),
        )
      : all;
  }, [table.data, q]);

  return (
    <ResizableSheet
      title={t('usage.title')}
      onClose={onClose}
      reduced={reduced}
      testId="usage-sheet"
    >
      <label className="relative mb-3 block">
        <span className="sr-only">{t('usage.search')}</span>
        <Search
          aria-hidden
          className="text-muted pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2"
        />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t('usage.search')}
          className={cn(INPUT, 'w-full ps-8')}
        />
      </label>
      {table.isPending ? (
        <Loader2 aria-hidden className="text-muted mx-auto my-8 size-5 animate-spin" />
      ) : table.isError ? (
        <p role="alert" className="text-bad py-6 text-center text-sm">
          {t('records.error.load')}
        </p>
      ) : (
        <ul className="space-y-2" data-testid="usage-list">
          {rows.map((r) => (
            <Row
              key={r.serial}
              row={r}
              canEdit={can.field(r.usageUnit === 'KM' ? 'odometerKm' : 'engineHours')}
            />
          ))}
        </ul>
      )}
    </ResizableSheet>
  );
}
