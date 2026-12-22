import { QueryClient } from '@tanstack/react-query'

/** One query cache for the app; cleared whenever the signed-in person or studio changes. */
export const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } })
