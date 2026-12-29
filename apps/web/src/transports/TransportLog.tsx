import { useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ArrowRight, Loader2, Package, Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { lookupName, useDashboard, useLookups } from '@/fleet/data';
import { prefersReducedMotion } from '@/lib/motion';
import { AttachmentList } from '@/vehicle/records/Attachments';
import { useFormatCtx } from '@/vehicle/records/format';
import { UndoProvider, useOfferUndo } from '@/vehicle/records/Undo';
import type { FormatCtx } from '@/vehicle/records/kinds';
import {
  useDeleteTransport,
  useTransportLog,
  type ItemDetail,
  type Transport,
  type TransportFilters,
  type TransportLogRow,
  type TransportTarget,
} from '@/money/api';
import { CONTROL, FilterSelect, PageHeader, SearchBox, useFilters } from '@/money/ui';
import { VehicleTagChip } from '@/money/VehiclePicker';
import { TransportForm } from './TransportForm';

const FILTER_KEYS = ['q', 'target', 'vehicle', 'item', 'location', 'from', 'to'] as const;

function usePlace() {
  const { i18n } = useTranslation();
  const { data: lookups } = useLookups();
  return (code: string | null) =>
    code
      ? (lookupName(
          lookups?.locations.find((l) => l.code === code),
          i18n.language,
        ) ?? code)
      : null;
}

const targetOf = (r: TransportLogRow): TransportTarget =>
  r.vehicle ? { vehicle: r.vehicle.serial } : { item: r.item!.id };

/** One transport's line: date, what moved, from → to, and the details under it. */
function TransportEntry({
  row,
  what,
  canChange,
  ctx,
  onEdit,
  onDelete,
}: {
  row: Transport;
  what?: React.ReactNode;
  canChange: boolean;
  ctx: FormatCtx;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { t, i18n } = useTranslation();
  const place = usePlace();
  const Arrow = i18n.dir() === 'rtl' ? ArrowLeft : ArrowRight;
  const details = [
    row.contractor,
    row.distanceKm !== null ? t('vehicle.units.km', { value: ctx.number(row.distanceKm) }) : null,
    row.durationHours !== null
      ? t('vehicle.units.hours', { value: ctx.number(row.durationHours, 1) })
      : null,
  ].filter(Boolean) as string[];
  return (
    <div className="space-y-1 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="num text-muted text-xs">{ctx.date(row.date)}</span>
        {what}
        <span className="order-last flex min-w-0 basis-full flex-wrap items-center gap-1.5 font-medium sm:order-none sm:flex-1 sm:basis-auto">
          {row.fromLocation && (
            <>
              <bdi>{place(row.fromLocation)}</bdi>
              <Arrow aria-label={t('records.col.to')} className="text-muted size-3.5 shrink-0" />
            </>
          )}
          <bdi>{place(row.toLocation)}</bdi>
        </span>
        {row.cost !== null && (
          <span className="num ms-auto text-xs sm:ms-0">{ctx.money(row.cost)}</span>
        )}
        {canChange && (
          <span className={cn('flex gap-1', row.cost === null && 'ms-auto sm:ms-0')}>
            <button
              type="button"
              onClick={onEdit}
              aria-label={t('records.edit')}
              title={t('records.edit')}
              className="text-muted hover:text-text grid size-7 place-items-center rounded"
              data-testid="transport-edit"
            >
              <Pencil aria-hidden className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={onDelete}
              aria-label={t('records.delete')}
              title={t('records.delete')}
              className="text-muted hover:text-bad grid size-7 place-items-center rounded"
              data-testid="transport-delete"
            >
              <Trash2 aria-hidden className="size-3.5" />
            </button>
          </span>
        )}
      </div>
      {(details.length > 0 || row.notes) && (
        <p className="text-muted text-xs">
          {details.map((d, n) => (
            <span key={n}>
              {n > 0 && ' · '}
              <bdi>{d}</bdi>
            </span>
          ))}
          {details.length > 0 && row.notes && ' · '}
          {row.notes && <bdi>{row.notes}</bdi>}
        </p>
      )}
      <AttachmentList serial="" items={row.attachments} canEdit={canChange} compact />
    </div>
  );
}

/** The chip that says what moved: the vehicle (links to its page) or the item. */
function WhatChip({ row }: { row: TransportLogRow }) {
  if (row.vehicle)
    return (
      <Link to={`/vehicles/${encodeURIComponent(row.vehicle.serial)}`} className="hover:opacity-80">
        <VehicleTagChip serial={row.vehicle.serial} type={row.vehicle.type} />
      </Link>
    );
  const item = row.item!;
  return (
    <Link
      to={`/equipment?q=${encodeURIComponent(item.serial ?? item.name)}`}
      className="border-border bg-surface hover:text-text inline-flex h-8 items-center gap-1.5 rounded-full border ps-2 pe-2.5 text-xs"
    >
      <Package aria-hidden className="text-muted size-3.5" />
      <bdi>{item.name}</bdi>
      {item.serial && (
        <bdi dir="ltr" className="num text-muted">
          {item.serial}
        </bdi>
      )}
    </Link>
  );
}

/**
 * The transport log (2026-12-29, Sagi): its own tab listing every transport of every vehicle and
 * item. Each entry is also in that vehicle's history (its Transports card and timeline) or in the
 * item's own history on the equipment page.
 */
export function TransportLogPage() {
  const { t } = useTranslation();
  const [reduced] = useState(prefersReducedMotion);
  return (
    <UndoProvider reduced={reduced}>
      <TransportLogBody title={t('nav.transports')} />
    </UndoProvider>
  );
}

function TransportLogBody({ title }: { title: string }) {
  const { t, i18n } = useTranslation();
  const ctx = useFormatCtx('KM');
  const { data: lookups } = useLookups();
  const { data: dash } = useDashboard();
  const [filters, setFilters] = useFilters<TransportFilters>(FILTER_KEYS, true);
  const log = useTransportLog(filters);
  const remove = useDeleteTransport();
  const offerUndo = useOfferUndo();
  const [editing, setEditing] = useState<string | null>(null);
  const data = log.data;
  const canAdd = data ? data.canAdd.vehicle || data.canAdd.item : false;
  const rows = data?.transports ?? [];

  return (
    <section aria-labelledby="area-title" className="glass space-y-4 p-3 sm:p-5">
      <PageHeader title={title}>
        {canAdd && editing !== 'new' && (
          <Button size="sm" onClick={() => setEditing('new')} data-testid="transport-add">
            <Plus aria-hidden />
            {t('transports.add')}
          </Button>
        )}
      </PageHeader>
      <p className="text-muted text-sm">{t('transports.hint')}</p>
      {editing === 'new' && data && (
        <TransportForm allowed={data.canAdd} onDone={() => setEditing(null)} />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox
          label={t('transports.search')}
          value={filters.q ?? ''}
          onChange={(q) => setFilters({ q })}
          testId="transport-search"
        />
        <FilterSelect
          label={t('transports.what')}
          value={filters.target ?? ''}
          onChange={(v) => setFilters({ target: v, vehicle: '' })}
          options={[
            { value: 'vehicle', label: t('transports.target.vehicles') },
            { value: 'item', label: t('transports.target.items') },
          ]}
          testId="transport-filter-target"
        />
        {filters.target !== 'item' && (
          <FilterSelect
            label={t('equipment.vehicle')}
            value={filters.vehicle ?? ''}
            onChange={(v) => setFilters({ vehicle: v })}
            options={[...(dash?.tiles ?? [])]
              .sort((a, b) => a.serial.localeCompare(b.serial))
              .map((v) => ({ value: v.serial, label: v.serial }))}
          />
        )}
        <FilterSelect
          label={t('transports.place')}
          value={filters.location ?? ''}
          onChange={(v) => setFilters({ location: v })}
          options={(lookups?.locations ?? []).map((l) => ({
            value: l.code,
            label: lookupName(l, i18n.language) ?? l.code,
          }))}
        />
        <label className="flex items-center gap-1 text-xs">
          <span className="text-muted">{t('records.from')}</span>
          <input
            type="date"
            className={`${CONTROL} num`}
            value={filters.from ?? ''}
            onChange={(e) => setFilters({ from: e.target.value })}
          />
        </label>
        <label className="flex items-center gap-1 text-xs">
          <span className="text-muted">{t('records.to')}</span>
          <input
            type="date"
            className={`${CONTROL} num`}
            value={filters.to ?? ''}
            onChange={(e) => setFilters({ to: e.target.value })}
          />
        </label>
      </div>
      {data && data.total > 0 && (
        <p className="text-muted num text-xs" data-testid="transport-totals">
          {t('transports.totals', {
            count: data.total,
            cost: ctx.money(data.totalCost),
            km: ctx.number(data.totalKm),
          })}
        </p>
      )}
      {log.isPending ? (
        <Loader2 aria-hidden className="text-muted mx-auto my-8 size-5 animate-spin" />
      ) : rows.length === 0 ? (
        <p className="text-muted py-10 text-center text-sm">{t('transports.empty')}</p>
      ) : (
        <ol className="divide-border divide-y" data-testid="transport-list">
          {rows.map((r) => (
            <li key={r.id} className="py-2" data-testid="transport-row">
              {editing === r.id ? (
                <TransportForm target={targetOf(r)} transport={r} onDone={() => setEditing(null)} />
              ) : (
                <TransportEntry
                  row={r}
                  what={<WhatChip row={r} />}
                  canChange={r.canChange}
                  ctx={ctx}
                  onEdit={() => setEditing(r.id)}
                  onDelete={() =>
                    remove.mutate(
                      { target: targetOf(r), id: r.id, deleted: true },
                      {
                        onSuccess: () =>
                          offerUndo(t('transports.deleted'), () =>
                            remove.mutateAsync({ target: targetOf(r), id: r.id, deleted: false }),
                          ),
                      },
                    )
                  }
                />
              )}
            </li>
          ))}
        </ol>
      )}
      {data && data.total > rows.length && (
        <p className="text-muted text-center text-xs">
          {t('records.showing', { shown: rows.length, total: data.total })}
        </p>
      )}
    </section>
  );
}

/** An item's transports, in its sheet on the equipment page (its own history). */
export function ItemTransports({
  item,
  canEdit,
  ctx,
}: {
  item: ItemDetail;
  canEdit: boolean;
  ctx: FormatCtx;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<string | null>(null);
  const remove = useDeleteTransport();
  const offerUndo = useOfferUndo();
  const target = { item: item.id };
  const total = item.transports.reduce((sum, r) => sum + (r.cost ?? 0), 0);
  return (
    <div data-testid="item-transports">
      <div className="mb-1 flex items-center gap-2">
        <h3 className="me-auto text-sm font-medium">{t('transports.title')}</h3>
        {total > 0 && (
          <span className="text-muted num text-xs">
            {t('equipment.repairsTotal', { total: ctx.money(total) })}
          </span>
        )}
        {canEdit && editing === null && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setEditing('new')}
            data-testid="item-transport-add"
          >
            <Plus aria-hidden />
            {t('transports.add')}
          </Button>
        )}
      </div>
      {editing === 'new' && (
        <TransportForm target={target} fromDefault={item.at} onDone={() => setEditing(null)} />
      )}
      {item.transports.length === 0 && editing !== 'new' ? (
        <p className="text-muted text-xs">{t('transports.none')}</p>
      ) : (
        <ol className="divide-border mt-2 divide-y">
          {item.transports.map((r) => (
            <li key={r.id} className="py-2">
              {editing === r.id ? (
                <TransportForm target={target} transport={r} onDone={() => setEditing(null)} />
              ) : (
                <TransportEntry
                  row={r}
                  canChange={canEdit}
                  ctx={ctx}
                  onEdit={() => setEditing(r.id)}
                  onDelete={() =>
                    remove.mutate(
                      { target, id: r.id, deleted: true },
                      {
                        onSuccess: () =>
                          offerUndo(t('transports.deleted'), () =>
                            remove.mutateAsync({ target, id: r.id, deleted: false }),
                          ),
                      },
                    )
                  }
                />
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
