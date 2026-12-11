import { useNavigate, useSearch } from '@tanstack/react-router';
import { PreviewDashboard } from '../modules/previews';

export function Previews() {
  const search = useSearch({ from: '/previews' });
  const navigate = useNavigate({ from: '/previews' });
  return (
    <PreviewDashboard
      status={search.status}
      filter={search.q}
      onStatusChange={(status) =>
        void navigate({ search: (previous) => ({ ...previous, status }) })
      }
      onFilterChange={(q) =>
        void navigate({
          search: (previous) => ({ ...previous, q }),
          replace: true,
        })
      }
    />
  );
}
