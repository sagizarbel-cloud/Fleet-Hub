import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { itemRepairBody } from '@fleet-hub/shared';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { AttachmentList, FilePicker } from '@/vehicle/records/Attachments';
import { useOfferUndo } from '@/vehicle/records/Undo';
import { localDay, type FormatCtx } from '@/vehicle/records/kinds';
import {
  useDeleteRepair,
  useItemFiles,
  useSaveRepair,
  type ItemDetail,
  type ItemRepair,
} from './api';
import { errorProps, INPUT, issuesToErrors, Labeled, type Errors } from './form';

const K = {
  date: 'date',
  cost: 'cost',
  description: 'description',
  doneBy: 'doneBy',
  notes: 'notes',
} as const;

const blank = () => ({ date: localDay(), description: '', doneBy: '', cost: '', notes: '' });

function RepairForm({
  itemId,
  repair,
  onDone,
}: {
  itemId: string;
  repair?: ItemRepair;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const save = useSaveRepair(itemId);
  const [values, setValues] = useState(
    repair
      ? {
          date: repair.date.slice(0, 10),
          description: repair.description,
          doneBy: repair.doneBy ?? '',
          cost: repair.cost === null ? '' : String(repair.cost),
          notes: repair.notes ?? '',
        }
      : blank(),
  );
  const [files, setFiles] = useState<File[]>([]);
  const [errors, setErrors] = useState<Errors>({});
  const [failed, setFailed] = useState(false);
  const set = (k: keyof typeof values, v: string) => {
    setValues((s) => ({ ...s, [k]: v }));
    setErrors(({ [k]: _gone, ...rest }) => rest);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body = {
      date: values.date,
      description: values.description,
      doneBy: values.doneBy || null,
      cost: values.cost === '' ? null : Number(values.cost),
      notes: values.notes || null,
    };
    const parsed = itemRepairBody.safeParse(body);
    if (!parsed.success) {
      setErrors(
        issuesToErrors(parsed.error.issues, (f) => values[f as keyof typeof values] === ''),
      );
      return;
    }
    try {
      setFailed(false);
      await save.mutateAsync({ id: repair?.id, body, files });
      onDone();
    } catch {
      setFailed(true);
    }
  };
  const id = (k: string) => `repair-${repair?.id ?? 'new'}-${k}`;
  return (
    <form
      noValidate
      onSubmit={submit}
      className="border-border space-y-3 rounded-lg border border-dashed p-3"
      data-testid="repair-form"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Labeled id={id(K.date)} label={t('records.col.date')} required error={errors.date}>
          <input
            {...errorProps(id(K.date), errors.date)}
            type="date"
            className={cn(INPUT, 'num')}
            value={values.date}
            onChange={(e) => set('date', e.target.value)}
          />
        </Labeled>
        <Labeled id={id(K.cost)} label={t('records.col.cost')} error={errors.cost}>
          <input
            {...errorProps(id(K.cost), errors.cost)}
            type="number"
            min={0}
            step="0.01"
            className={cn(INPUT, 'num')}
            value={values.cost}
            onChange={(e) => set('cost', e.target.value)}
          />
        </Labeled>
      </div>
      <Labeled
        id={id(K.description)}
        label={t('equipment.repairWhat')}
        required
        error={errors.description}
      >
        <input
          {...errorProps(id(K.description), errors.description)}
          className={INPUT}
          maxLength={1000}
          value={values.description}
          onChange={(e) => set('description', e.target.value)}
          data-testid="repair-description"
        />
      </Labeled>
      <Labeled id={id(K.doneBy)} label={t('records.col.performedByName')}>
        <input
          id={id(K.doneBy)}
          className={INPUT}
          maxLength={120}
          value={values.doneBy}
          onChange={(e) => set('doneBy', e.target.value)}
        />
      </Labeled>
      <Labeled id={id(K.notes)} label={t('records.col.notes')}>
        <textarea
          id={id(K.notes)}
          className={cn(INPUT, 'min-h-16')}
          maxLength={1000}
          value={values.notes}
          onChange={(e) => set('notes', e.target.value)}
        />
      </Labeled>
      <FilePicker files={files} onChange={setFiles} busy={save.isPending} />
      <div className="flex items-center gap-2">
        {failed && (
          <p role="alert" className="text-bad me-auto text-xs">
            {t('records.error.save')}
          </p>
        )}
        <Button type="button" variant="ghost" size="sm" className="ms-auto" onClick={onDone}>
          {t('records.cancel')}
        </Button>
        <Button type="submit" size="sm" disabled={save.isPending} data-testid="repair-save">
          {save.isPending && <Loader2 aria-hidden className="animate-spin" />}
          {t('records.save')}
        </Button>
      </div>
    </form>
  );
}

/**
 * An item's own papers and repairs (2026-12-29, Tzahi's list): purchase documents on the item,
 * and a history of repairs, each with its invoices, apart from any vehicle.
 */
export function ItemRepairs({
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
  const [files, setFiles] = useState<File[]>([]);
  const upload = useItemFiles(item.id);
  const remove = useDeleteRepair(item.id);
  const offerUndo = useOfferUndo();
  const total = item.repairs.reduce((sum, r) => sum + (r.cost ?? 0), 0);

  return (
    <>
      <div data-testid="item-files">
        <h3 className="mb-1 text-sm font-medium">{t('equipment.papers')}</h3>
        {item.attachments.length === 0 && (
          <p className="text-muted mb-2 text-xs">{t('equipment.noPapers')}</p>
        )}
        <AttachmentList serial="" items={item.attachments} canEdit={canEdit} />
        {canEdit && (
          <div className="mt-2">
            <FilePicker
              files={files}
              busy={upload.isPending}
              onChange={(picked) => {
                setFiles(picked);
                if (picked.length)
                  upload.mutate(picked, {
                    onSettled: () => setFiles([]),
                  });
              }}
            />
            {upload.isError && (
              <p role="alert" className="text-bad mt-1 text-xs">
                {t('records.error.save')}
              </p>
            )}
          </div>
        )}
      </div>
      <div data-testid="item-repairs">
        <div className="mb-1 flex items-center gap-2">
          <h3 className="me-auto text-sm font-medium">{t('equipment.repairs')}</h3>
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
              data-testid="repair-add"
            >
              <Plus aria-hidden />
              {t('equipment.addRepair')}
            </Button>
          )}
        </div>
        {editing === 'new' && <RepairForm itemId={item.id} onDone={() => setEditing(null)} />}
        {item.repairs.length === 0 && editing !== 'new' ? (
          <p className="text-muted text-xs">{t('equipment.noRepairs')}</p>
        ) : (
          <ol className="divide-border mt-2 divide-y" data-testid="repair-list">
            {item.repairs.map((r) =>
              editing === r.id ? (
                <li key={r.id} className="py-2">
                  <RepairForm itemId={item.id} repair={r} onDone={() => setEditing(null)} />
                </li>
              ) : (
                <li key={r.id} className="space-y-1 py-2 text-sm">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="num text-muted text-xs">{ctx.date(r.date)}</span>
                    <span className="min-w-0 flex-1 font-medium">
                      <bdi>{r.description}</bdi>
                    </span>
                    {r.cost !== null && <span className="num text-xs">{ctx.money(r.cost)}</span>}
                    {canEdit && (
                      <span className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => setEditing(r.id)}
                          aria-label={t('records.edit')}
                          title={t('records.edit')}
                          className="text-muted hover:text-text grid size-7 place-items-center rounded"
                        >
                          <Pencil aria-hidden className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            remove.mutate(
                              { id: r.id, deleted: true },
                              {
                                onSuccess: () =>
                                  offerUndo(t('equipment.repairDeleted'), () =>
                                    remove.mutateAsync({ id: r.id, deleted: false }),
                                  ),
                              },
                            )
                          }
                          aria-label={t('records.delete')}
                          title={t('records.delete')}
                          className="text-muted hover:text-bad grid size-7 place-items-center rounded"
                        >
                          <Trash2 aria-hidden className="size-3.5" />
                        </button>
                      </span>
                    )}
                  </div>
                  {(r.doneBy || r.notes) && (
                    <p className="text-muted text-xs">
                      {r.doneBy && <bdi>{r.doneBy}</bdi>}
                      {r.doneBy && r.notes && ' · '}
                      {r.notes && <bdi>{r.notes}</bdi>}
                    </p>
                  )}
                  <AttachmentList serial="" items={r.attachments} canEdit={canEdit} compact />
                </li>
              ),
            )}
          </ol>
        )}
      </div>
    </>
  );
}
