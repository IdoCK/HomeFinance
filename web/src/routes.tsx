import type { ComponentType } from "react";
import { createBrowserRouter, createHashRouter, Navigate, type RouteObject } from "react-router-dom";
import { AppLayout } from "@/components/app-layout";
import { browserDemoRoutes, isBrowserDemo } from "@/lib/browser-demo";

import { RouteError } from '@/components/route-error';

// Resolve the next page chunk before replacing the current outlet.
function page(load: () => Promise<{ default: ComponentType }>) {
  return async () => ({ Component: (await load()).default });
}

const children: RouteObject[] = [
      { index: true, lazy: page(() => import("@/pages/MonthlyHome")) },
      { path: "trends", lazy: page(() => import("@/pages/Overview")) },
      { path: "plan", lazy: page(() => import("@/pages/Plan")) },
      { path: "security", lazy: page(() => import("@/pages/Security")) },
      { path: "sources", lazy: page(() => import("@/pages/Sources")) },
      { path: "transactions", lazy: page(() => import("@/pages/TransactionsCalm")) },
      { path: "analysis", lazy: page(() => import("@/pages/Analysis")) },
      { path: "budgets", lazy: page(() => import("@/pages/Budgets")) },
      { path: "recurring", lazy: page(() => import("@/pages/Recurring")) },
      { path: "goals", lazy: page(() => import("@/pages/Goals")) },
      { path: "networth", lazy: page(() => import("@/pages/NetWorth")) },
      { path: "events", lazy: page(() => import("@/pages/Events")) },
      { path: "studio", lazy: page(() => import("@/pages/Studio")) },
      { path: "import", lazy: page(() => import("@/pages/ImportBatch")) },
      { path: "insights", lazy: page(() => import("@/pages/Insights")) },
      { path: "settings", lazy: page(() => import("@/pages/SettingsCalm")) },
      { path: "guide", lazy: page(() => import("@/pages/Guide")) },
];

const createRouter = isBrowserDemo ? createHashRouter : createBrowserRouter;
export const router = createRouter([{
  path: '/',
  element: <AppLayout />,
  errorElement: <RouteError />,
  children: isBrowserDemo
    ? [...children.filter(route => browserDemoRoutes.has(`/${route.path ?? ''}`)), { path: '*', element: <Navigate replace to="/" /> }]
    : children,
}]);
