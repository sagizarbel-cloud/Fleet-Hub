import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import { transportBody, type TransportBody } from '@fleet-hub/shared';
import { Button } from '@/components/ui/button';
import { useDashboard } from '@/fleet/data';
import { cn } from '@/lib/cn';
import { LocationField } from '@/vehicle/LocationField';
import { FilePicker } from '@/vehicle/records/Attachments';
import { localDay } from '@/vehicle/records/kinds';
import { useItems, useSaveTransport, type Transport, type TransportTarget } from '@/money/api';
import { errorProps, INPUT, issuesToErrors, Labeled, type Errors } from '@/money/form';

type Kind = 'vehicle' | 'item';
const K = {
  which: 'which',
  date: 'date',
  fromLocation: 'fromLocation',
  toLocation: 'toLocation',
  contractor: 'contractor',
  cost: 'cost',
  distanceKm: 'distanceKm',
  durationHours: 'durationHours',
  notes: 'notes',
} as const;
const KINDS = { vehicle: 'vehicle', item: 'item' } as const;
type Values = Record<Exclude<keyof typeof K, 'which'>, string>;

const toValues = (t?: Transport): Values => ({
  date: t ? t.date.slice(0, 10) : localDay(),
  fromLocation: t?.fromLocation ?? '',
  toLocation: t?.toLocation ?? '',
  contractor: t?.contractor ?? '',
  cost: t?.cost === null || t?.cost === undefined ? '' : String(t.cost),
  distanceKm: t?.distanceKm === null || t?.distanceKm === undefined ? '' : String(t.distanceKm),
  durationHours:
    t?.durationHours === null || t?.durationHours === undefined ? '' : String(t.durationHours),
  notes: t?.notes ?? '',
});
const numOrNull = (v: string) => (v.trim() === '' ? null : Number(v));

/**
 * One transport (2026-12-29: the transport log): of a vehicle or of an item, with where from and
 * to, who hauled it, cost, distance and time. With `target` set the form is for that one; else it
 * starts by choosing which vehicle or item was moved.
 */
export function TransportForm({
  target,
  transport,
  allowed = { vehicle: true, item: true },
  fromDefault,
  onDone,
}: {
  target?: TransportTarget;
  transport?: Transport;
  allowed?: { vehicle: boolean; item: boolean };
  /** Where the fixed target is now, as the "from" of a new transport. */
  fromDefault?: string | null;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const save = useSaveTransport();
  const { data: dash } = useDashboard();
  const [kind, setKind] = useState<Kind>(allowed.vehicle ? 'vehicle' : 'item');
  const items = useItems(target ? {} : { retired: '' });
  const [which, setWhich] = useState('');
  const [values, setValues] = useState<Values>(() => ({
    ...toValues(transport),
    ...(!transport && fromDefault ? { fromLocation: fromDefault } : {}),
  }));
  const [files, setFiles] = useState<File[]>([]);
  const [errors, setErrors] = useState<Errors>({});
  const [failed, setFailed] = useState<string | null>(null);
  const set = (k: keyof Values, v: string) => {
    setValues((s) => ({ ...s, [k]: v }));
    setErrors(({ [k]: _gone, ...rest }) => rest);
  };
  const id = (k: string) => `${uid}-${k}`;

  // Choosing what moved also fills in where it is now as "from".
  const choose = (v: string) => {
    setWhich(v);
    setErrors(({ which: _gone, ...rest }) => rest);
    const at =
      kind === 'vehicle'
        ? dash?.tiles.find((x) => x.serial === v)?.location
        : items.data?.find((x) => x.id === v)?.at;
    if (at && !values.fromLocation) set('fromLocation', at);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const chosen: TransportTarget | null =
      target ?? (which ? (kind === 'vehicle' ? { vehicle: which } : { item: which }) : null);
    const body: TransportBody = {
      date: values.date,
      fromLocation: values.fromLocation || null,
      toLocation: values.toLocation,
      contractor: values.contractor || null,
      cost: numOrNull(values.cost),
      distanceKm: numOrNull(values.distanceKm),
      durationHours: numOrNull(values.durationHours),
      notes: values.notes || null,
    };
    const parsed = transportBody.safeParse(body);
    const next: Errors = parsed.success
      ? {}
      : issuesToErrors(parsed.error.issues, (f) => values[f as keyof Values] === '', {
          same: 'transports.error.same',
        });
    if (!chosen) next.which = 'records.error.required';
    setErrors(next);
    if (Object.keys(next).length || !chosen) return;
    try {
      setFailed(null);
      await save.mutateAsync({ target: chosen, id: transport?.id, body, files });
      onDone();
    } catch (err) {
      setFailed(
        (err as { status?: number }).status === 403
          ? 'records.error.forbidden'
          : 'records.error.save',
      );
    }
  };

  const vehicles = [...(dash?.tiles ?? [])].sort((a, b) => a.serial.localeCompare(b.serial));
  const itemList = items.data ?? [];
  const input = (k: keyof Values, extra: object = {}) => ({
    ...errorProps(id(k), errors[k]),
    value: values[k],
    onChange: (e: { target: { value: string } }) => set(k, e.target.value),
    ...extra,
  });

  return (
    <form
      noValidate
      onSubmit={submit}
      className="border-border space-y-3 rounded-lg border border-dashed p-3"
      data-testid="transport-form"
    >
      {!target && (
        <div className="space-y-2">
          {allowed.vehicle && allowed.item && (
            <div role="radiogroup" aria-label={t('transports.what')} className="flex gap-4 text-sm">
              {Object.values(KINDS).map((k) => (
                <label key={k} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name={id(`${K.which}-kind`)}
                    className="size-4 accent-[var(--fh-accent)]"
                    checked={kind === k}
                    onChange={() => {
                      setKind(k);
                      setWhich('');
                    }}
                    data-testid={`transport-kind-${k}`}
                  />
                  {t(`transports.target.${k}`)}
                </label>
              ))}
            </div>
          )}
          <Labeled
            id={id(K.which)}
            label={t(kind === 'vehicle' ? 'transports.pickVehicle' : 'transports.pickItem')}
            required
            error={errors.which}
          >
            <select
              {...errorProps(id(K.which), errors.which)}
              className={INPUT}
              value={which}
              onChange={(e) => choose(e.target.value)}
              data-testid="transport-which"
            >
              <option value="">{t('records.choose')}</option>
              {kind === 'vehicle'
                ? vehicles.map((v) => (
                    <option key={v.serial} value={v.serial}>
                      {v.serial} · {v.make} {v.model}
                    </option>
                  ))
                : itemList.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                      {i.serial ? ` · ${i.serial}` : ''}
                    </option>
                  ))}
            </select>
          </Labeled>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Labeled id={id(K.date)} label={t('records.col.date')} required error={errors.date}>
          <input {...input(K.date)} type="date" className={cn(INPUT, 'num')} />
        </Labeled>
        <Labeled
          id={id(K.contractor)}
          label={t('records.col.contractor')}
          hint={t('records.field.contractorHint')}
          error={errors.contractor}
        >
          <input {...input(K.contractor)} className={INPUT} maxLength={200} />
        </Labeled>
        <LocationField
          id={id(K.fromLocation)}
          label={t('records.col.from')}
          value={values.fromLocation}
          error={errors.fromLocation}
          onChange={(v) => set('fromLocation', v)}
          testId="transport-from"
        />
        <LocationField
          id={id(K.toLocation)}
          label={t('records.col.to')}
          required
          value={values.toLocation}
          error={errors.toLocation}
          onChange={(v) => set('toLocation', v)}
          testId="transport-to"
        />
        <Labeled id={id(K.cost)} label={t('records.col.cost')} error={errors.cost}>
          <input
            {...input(K.cost)}
            type="number"
            min={0}
            step="0.01"
            inputMode="decimal"
            className={cn(INPUT, 'num')}
            data-testid="transport-cost"
          />
        </Labeled>
        <Labeled id={id(K.distanceKm)} label={t('transports.distanceKm')} error={errors.distanceKm}>
          <input
            {...input(K.distanceKm)}
            type="number"
            min={0}
            step={1}
            inputMode="numeric"
            className={cn(INPUT, 'num')}
          />
        </Labeled>
        <Labeled
          id={id(K.durationHours)}
          label={t('records.col.duration')}
          error={errors.durationHours}
        >
          <input
            {...input(K.durationHours)}
            type="number"
            min={0}
            step="0.5"
            inputMode="decimal"
            className={cn(INPUT, 'num')}
          />
        </Labeled>
      </div>
      <Labeled id={id(K.notes)} label={t('records.col.notes')} error={errors.notes}>
        <textarea {...input(K.notes)} className={cn(INPUT, 'min-h-16 py-2')} maxLength={1000} />
      </Labeled>
      <FilePicker files={files} onChange={setFiles} busy={save.isPending} />
      <div className="flex items-center gap-2">
        {failed && (
          <p role="alert" className="text-bad me-auto text-xs">
            {t(failed as never)}
          </p>
        )}
        <Button type="button" variant="ghost" size="sm" className="ms-auto" onClick={onDone}>
          {t('records.cancel')}
        </Button>
        <Button type="submit" size="sm" disabled={save.isPending} data-testid="transport-save">
          {save.isPending && <Loader2 aria-hidden className="animate-spin" />}
          {t('records.save')}
        </Button>
      </div>
    </form>
  );
}
