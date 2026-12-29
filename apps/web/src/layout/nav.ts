import {
  Gauge,
  Receipt,
  FileText,
  Settings,
  Table2,
  Truck,
  Wrench,
  type LucideIcon,
} from 'lucide-react';

export const AREAS = [
  'dashboard',
  'fleetTable',
  'receipts',
  'quotes',
  'equipment',
  'transports',
  'settings',
] as const;
export type Area = (typeof AREAS)[number];

export const AREA_ROUTES: Record<Area, { path: string; icon: LucideIcon }> = {
  dashboard: { path: '/', icon: Gauge },
  fleetTable: { path: '/fleet', icon: Table2 },
  receipts: { path: '/receipts', icon: Receipt },
  quotes: { path: '/quotes', icon: FileText },
  equipment: { path: '/equipment', icon: Wrench },
  transports: { path: '/transports', icon: Truck },
  settings: { path: '/settings', icon: Settings },
};
