import { lazy, Suspense } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { FleetStage } from '@/fleet/FleetStage';
import { AppShell } from '@/layout/AppShell';
import { AREA_ROUTES } from '@/layout/nav';
import { LoginPage } from '@/pages/LoginPage';
import { ResetPage } from '@/pages/ResetPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { RouteError } from '@/pages/RouteError';

// Hidden review pages stay out of the main bundle.
const DrawingsPage = lazy(() =>
  import('@/pages/DrawingsPage').then((m) => ({ default: m.DrawingsPage })),
);
// Receipts, quotes and equipment load when first opened.
const ReceiptsPage = lazy(() =>
  import('@/money/Receipts').then((m) => ({ default: m.ReceiptsPage })),
);
const QuotesPage = lazy(() => import('@/money/Quotes').then((m) => ({ default: m.QuotesPage })));
const EquipmentPage = lazy(() =>
  import('@/money/Equipment').then((m) => ({ default: m.EquipmentPage })),
);
const TransportLogPage = lazy(() =>
  import('@/transports/TransportLog').then((m) => ({ default: m.TransportLogPage })),
);
const MONEY_PAGES = { receipts: ReceiptsPage, quotes: QuotesPage, equipment: EquipmentPage };
const SettingsPage = lazy(() =>
  import('@/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
const SETTINGS = [
  ['mine', '/settings'],
  ['lists', '/settings/lists'],
  ['required', '/settings/required'],
  ['report', '/settings/report'],
  ['users', '/settings/users'],
  ['import', '/settings/import'],
  ['backups', '/settings/backups'],
  ['move', '/settings/move'],
  ['live', '/settings/live'],
  ['permissions', '/settings/permissions'],
] as const;
// The printable vehicle report (Revisions 1).
const VehicleReportPage = lazy(() =>
  import('@/vehicle/report/VehicleReportPage').then((m) => ({ default: m.VehicleReportPage })),
);
const I18nCheckPage = lazy(() =>
  import('@/pages/I18nCheckPage').then((m) => ({ default: m.I18nCheckPage })),
);

const router = createBrowserRouter([
  { path: '/login', element: <LoginPage />, errorElement: <RouteError /> },
  { path: '/reset/:token', element: <ResetPage />, errorElement: <RouteError /> },
  {
    element: <AppShell />,
    errorElement: <RouteError />,
    children: [
      // Dashboard, fleet table and vehicle page share one persistent layout (SPEC 5.2).
      {
        element: <FleetStage />,
        children: [
          { index: true, element: null },
          { path: '/fleet', element: null },
          { path: '/vehicles/:serial', element: null },
        ],
      },
      {
        path: '/vehicles/:serial/report',
        element: (
          <Suspense>
            <VehicleReportPage />
          </Suspense>
        ),
      },
      ...(['receipts', 'quotes', 'equipment'] as const).map((area) => {
        const Page = MONEY_PAGES[area];
        return {
          path: AREA_ROUTES[area].path,
          element: (
            <Suspense>
              <Page />
            </Suspense>
          ),
        };
      }),
      {
        path: AREA_ROUTES.transports.path,
        element: (
          <Suspense>
            <TransportLogPage />
          </Suspense>
        ),
      },
      ...SETTINGS.map(([section, path]) => ({
        path,
        element: (
          <Suspense>
            <SettingsPage section={section} />
          </Suspense>
        ),
      })),
      {
        path: '/i18n-check',
        element: (
          <Suspense>
            <I18nCheckPage />
          </Suspense>
        ),
      },
      {
        path: '/drawings',
        element: (
          <Suspense>
            <DrawingsPage />
          </Suspense>
        ),
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);

export function App() {
  return <RouterProvider router={router} />;
}
