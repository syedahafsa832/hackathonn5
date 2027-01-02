import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { getConnectionStatus, onConnectionRecovered } from './api/connection'
import { isUnavailable } from './api/client'
import './index.css'
import App from './App.jsx'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Short enough to stay fresh, long enough that several components
      // mounting together share one request.
      staleTime: 10_000,
      refetchOnWindowFocus: false,
      // Keep trying while the backend wakes up; don't hammer it over a real
      // 4xx answer, which will not change on a retry.
      retry: (count, err) => {
        if (isUnavailable(err) || err?.sessionUnconfirmed) return count < (getConnectionStatus() === 'ok' ? 2 : 3);
        return (err?.response?.status || 500) >= 500 && count < 1;
      },
      retryDelay: (attempt) => Math.min(1500 * 2 ** attempt, 8000),
    },
  },
})

// As soon as the backend answers again, refill whatever failed on screen.
onConnectionRecovered(() => {
  queryClient.refetchQueries({ type: 'active', predicate: (q) => q.state.status === 'error' || q.state.errorUpdatedAt > q.state.dataUpdatedAt })
})

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
)
