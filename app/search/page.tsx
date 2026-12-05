import { Suspense } from 'react';
import { SearchPage } from '../../components/Pages';

export default function Page() {
  return (
    <Suspense fallback={<div className="page" />}>
      <SearchPage />
    </Suspense>
  );
}
