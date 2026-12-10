import { QueryClient } from '@tanstack/react-query'

// Shared TanStack Query client (KDP pattern): GETs retry twice, mutations
// never auto-retry, and a 401 never retries (AuthContext handles it).
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60 * 1000,
      retry: (failureCount, error) => error?.status !== 401 && failureCount < 2,
      refetchOnWindowFocus: false,
    },
    mutations: {
      retry: false,
    },
  },
})

export default queryClient
