import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.string().default('info'),
  DATABASE_URL: z.string().min(1),
  API_HOST: z.string().default('127.0.0.1'),
  API_PORT: z.coerce.number().int().default(3001),
  APP_ORIGIN: z.url(),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  FLEET_CODE_KEY: z.string().min(1, 'FLEET_CODE_KEY is required (run pnpm env:init)'),
  UPLOAD_DIR: z.string().default('./uploads'),
  UPLOAD_MAX_MB: z.coerce.number().default(20),
  /** Folder shared with the backup container; when set, bulk changes need a password and a snapshot. */
  BACKUP_BRIDGE_DIR: z.string().optional(),
  /** Emails that may approve bulk changes, comma separated. Empty: any admin. */
  DATA_OWNERS: z
    .string()
    .default('')
    .transform((s) =>
      s
        .split(',')
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean),
    ),
  /** The web build to serve when no Caddy is in front (the Windows laptop install). */
  WEB_DIR: z.string().optional(),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // Compose passes unset values as empty strings.
  const parsed = schema.safeParse({
    ...source,
    BACKUP_BRIDGE_DIR: source.BACKUP_BRIDGE_DIR || undefined,
  });
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment:\n${issues}`);
  }
  return parsed.data;
}
