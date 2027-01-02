import { useQuery, useQueryClient } from '@tanstack/react-query';
import client from '../api/client';

// tResolv is single-store-per-account, so this exposes the tenant's one brand.
// Backed by one shared query: every page reads the same cached row instead of
// each fetching /api/brands again.
export function useBrand() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['brands'],
    queryFn: async () => {
      const { data } = await client.get('/api/brands');
      return Array.isArray(data) ? data : data?.brands || data?.data || [];
    },
    enabled: !!localStorage.getItem('resolv_token'),
    staleTime: 60_000,
  });

  return {
    brand: query.data?.[0] || null,
    brands: query.data,
    loading: query.isPending && !query.isError,
    error: query.data ? null : query.error,
    refetch: query.refetch,
    invalidate: () => queryClient.invalidateQueries({ queryKey: ['brands'] }),
  };
}
