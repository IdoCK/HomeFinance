import { RouterProvider } from "react-router-dom";
import { PersonaProvider } from "@/lib/persona";
import { ThemeProvider } from "@/lib/theme";
import { CurrencyProvider } from "@/lib/currency";
import { router } from "@/routes";
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FinancialCacheSync } from '@/components/financial-cache-sync';

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1 } } });

export default function App() {
  return (
    <QueryClientProvider client={queryClient}><FinancialCacheSync /><ThemeProvider>
      <PersonaProvider>
        <CurrencyProvider>
          <RouterProvider router={router} />
        </CurrencyProvider>
      </PersonaProvider>
    </ThemeProvider></QueryClientProvider>
  );
}
