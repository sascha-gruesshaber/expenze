import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createRouter } from '@tanstack/react-router';
import { routeTree } from './routeTree.gen';
import { ToastProvider } from './components/layout/Toast';
import './styles/globals.css';

const queryClient = new QueryClient({
  // Keine Aktion scheitert still: Jeder Fehler einer Änderung wird gemeldet. Eine eigene Meldung der
  // Stelle, die die Aktion auslöst, kommt danach und ersetzt diese.
  mutationCache: new MutationCache({
    onError: (error, _vars, _ctx, mutation) => {
      if (mutation.meta?.silent) return;
      window.dispatchEvent(new CustomEvent('app:error', { detail: (error as Error)?.message || 'Das hat nicht geklappt' }));
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    },
  },
});

const router = createRouter({ routeTree });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
