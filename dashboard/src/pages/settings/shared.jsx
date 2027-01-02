import { useQuery } from '@tanstack/react-query';
import client from '../../api/client';
import { LoadError, SkeletonRows } from '../../components/ui';

export function useAccount() {
  return useQuery({
    queryKey: ['account'],
    queryFn: async () => {
      const { data } = await client.get('/api/v1/settings/account');
      return { ...(data?.settings || data), team_role: data?.team_role ?? null };
    },
    staleTime: 60_000,
  });
}

/** Settings never show editable defaults in place of values that didn't load. */
export function Loaded({ query, title, rows = 3, children }) {
  if (query.data !== undefined) return children(query.data);
  return <div className="panel">{query.error ? <LoadError title={title} error={query.error} onRetry={query.refetch} retrying={query.isFetching} /> : <SkeletonRows rows={rows} />}</div>;
}
