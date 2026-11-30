import { lazy } from "react";
import { createBrowserRouter } from "react-router-dom";
import { AppLayout } from "@/components/app-layout";

import { RouteError } from '@/components/route-error';

// Lazy per-route chunks: Recharts (heavy) loads only with the chart pages, and
// chart-free pages (Transactions, Settings, Import…) no longer carry it. Keeps
// the initial bundle small and navigation chunks focused.
const Overview = lazy(() => import("@/pages/MonthlyHome"));
const Trends = lazy(() => import("@/pages/Overview"));
const Plan = lazy(() => import("@/pages/Plan"));
const Security = lazy(() => import("@/pages/Security"));
const Sources = lazy(() => import("@/pages/Sources"));
const Transactions = lazy(() => import("@/pages/TransactionsCalm"));
const Analysis = lazy(() => import("@/pages/Analysis"));
const Budgets = lazy(() => import("@/pages/Budgets"));
const Recurring = lazy(() => import("@/pages/Recurring"));
const Goals = lazy(() => import("@/pages/Goals"));
const NetWorth = lazy(() => import("@/pages/NetWorth"));
const Settings = lazy(() => import("@/pages/SettingsCalm"));
const Insights = lazy(() => import("@/pages/Insights"));
const Import = lazy(() => import("@/pages/ImportBatch"));
const Events = lazy(() => import("@/pages/Events"));
const Studio = lazy(() => import("@/pages/Studio"));
const Guide = lazy(() => import("@/pages/Guide"));

export const router = createBrowserRouter([
  {
    path: "/",
    element: <AppLayout />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <Overview /> },
      { path: "trends", element: <Trends /> },
      { path: "plan", element: <Plan /> },
      { path: "security", element: <Security /> },
      { path: "sources", element: <Sources /> },
      { path: "transactions", element: <Transactions /> },
      { path: "analysis", element: <Analysis /> },
      { path: "budgets", element: <Budgets /> },
      { path: "recurring", element: <Recurring /> },
      { path: "goals", element: <Goals /> },
      { path: "networth", element: <NetWorth /> },
      { path: "events", element: <Events /> },
      { path: "studio", element: <Studio /> },
      { path: "import", element: <Import /> },
      { path: "insights", element: <Insights /> },
      { path: "settings", element: <Settings /> },
      { path: "guide", element: <Guide /> },
    ],
  },
]);
