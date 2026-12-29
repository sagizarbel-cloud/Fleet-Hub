import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Sheet } from '@/components/Sheet';
import { Button } from '@/components/ui/button';
import { ApiError } from '@/lib/api';
import { prefersReducedMotion } from '@/lib/motion';
import { errorProps, INPUT, Labeled } from '@/money/form';

const PASSWORD_ID = 'approve-password';

/** Asks a data owner for their password before a change to the whole fleet. */
export function ApproveSheet({
  title,
  submit,
  working,
  pending,
  error,
  onSubmit,
  onClose,
  children,
}: {
  title: string;
  submit: string;
  working: string;
  pending: boolean;
  error: Error | null;
  onSubmit: (password: string) => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [reduced] = useState(prefersReducedMotion);
  const [password, setPassword] = useState('');
  const [empty, setEmpty] = useState(false);

  const code = error instanceof ApiError ? error.code : null;
  const wrong = error instanceof ApiError && error.issues.some((i) => i.path === 'password');
  const fieldError = empty
    ? 'records.error.required'
    : wrong && !pending
      ? 'settings.password.wrong'
      : undefined;
  const failed =
    !error || wrong || pending
      ? null
      : code === 'backup_failed'
        ? 'settings.backups.approve.failed'
        : code === 'owner_only'
          ? 'settings.backups.ownerOnly'
          : code === 'rate_limited'
            ? 'login.rateLimited'
            : 'settings.backups.approve.error';

  const send = (e: FormEvent) => {
    e.preventDefault();
    setEmpty(!password);
    if (password) onSubmit(password);
  };

  return (
    <Sheet
      title={title}
      onClose={() => {
        if (!pending) onClose();
      }}
      reduced={reduced}
      footer={
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            className="ms-auto"
            type="button"
            disabled={pending}
            onClick={onClose}
          >
            {t('records.cancel')}
          </Button>
          <Button type="submit" form="approve-form" disabled={pending} data-testid="approve-submit">
            {pending ? working : submit}
          </Button>
        </div>
      }
    >
      <form id="approve-form" onSubmit={send} className="space-y-3 text-sm" noValidate>
        {children}
        <Labeled
          id={PASSWORD_ID}
          label={t('settings.backups.approve.password')}
          required
          error={fieldError}
        >
          <input
            {...errorProps(PASSWORD_ID, fieldError)}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setEmpty(false);
            }}
            className={INPUT}
          />
        </Labeled>
        {failed && (
          <p role="alert" className="text-bad">
            {t(failed as never)}
          </p>
        )}
      </form>
    </Sheet>
  );
}
