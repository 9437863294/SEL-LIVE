import { Suspense } from 'react';
import ExpenseRequestsPage from '@/components/recurring-payments/expenses/expense-requests-page';

export default function Page() {
  // The page reads its view from the address, which a prerendered page needs a boundary for.
  return (
    <Suspense>
      <ExpenseRequestsPage />
    </Suspense>
  );
}
