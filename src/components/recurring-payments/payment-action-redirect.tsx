'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { doc, getDoc } from 'firebase/firestore';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { db } from '@/lib/firebase';
import { RP_COLLECTIONS, type PaymentObligation } from '@/lib/recurring-payments';
import { loadRecurringWorkflow } from '@/lib/recurring-payments-e-approval-service';

/**
 * Where older links and notices point.
 *
 * `/payments/<id>/record-payment` opens the payment: it is paid through Expenses now, and its own page
 * says how far that has got. `/payments/<id>/approve` opens the workflow step it is waiting at. Only
 * the people on that step can complete it there, so anybody else is told who has it rather than left
 * in front of an empty task list.
 */
export default function PaymentActionRedirect({ paymentId, action }: { paymentId: string; action: 'approve' | 'record-payment' }) {
  const router = useRouter();
  const { user, users } = useAuth();
  const userId = user?.id;
  const [found, setFound] = useState<PaymentObligation | null>(null);
  const [message, setMessage] = useState('');
  const paymentHref = `/recurring-payments/payments/${paymentId}`;

  useEffect(() => {
    if (action === 'record-payment') {
      router.replace(paymentHref);
      return;
    }
    if (!userId) return;
    let cancelled = false;
    Promise.all([getDoc(doc(db, RP_COLLECTIONS.payments, paymentId)), loadRecurringWorkflow()])
      .then(([snapshot, steps]) => {
        if (cancelled) return;
        const payment = snapshot.exists() ? ({ id: snapshot.id, ...snapshot.data() } as PaymentObligation) : null;
        if (!payment || payment.deleted) return setMessage('Payment not found.');
        // A step that paid or closed by hand is gone: the payment's own page says what is next.
        if (payment.currentStepId && !steps.some((step) => step.id === payment.currentStepId)) return router.replace(paymentHref);
        if (payment.currentStepId && (payment.assignees || []).includes(userId)) return router.replace(`/recurring-payments/stage/${payment.currentStepId}?payment=${payment.id}`);
        setFound(payment);
        if (!payment.currentStepId) setMessage('This payment is not waiting for an approval.');
      })
      .catch(() => { if (!cancelled) setMessage('The payment could not be opened. Check your connection and try again.'); });
    return () => { cancelled = true; };
  }, [action, paymentHref, paymentId, router, userId]);

  const holders = found?.currentStepId ? (found.assignees || []).map((id) => users.find((person) => person.id === id)?.name).filter(Boolean).join(', ') : '';
  const text = message || (found ? `This payment is at ${found.stage || 'a step'} with ${holders || 'somebody else'}, who has to complete it.` : '');

  return (
    <Card>
      <CardContent className="flex min-h-[45vh] flex-col items-center justify-center gap-4 text-center" role="status">
        {text ? (
          <>
            <p className="max-w-md text-sm">{text}</p>
            <Button asChild variant="outline">
              <Link href={found ? paymentHref : '/recurring-payments/payments'}>{found ? 'Open payment' : 'All payments'}</Link>
            </Button>
          </>
        ) : (
          <>
            <Loader2 className="h-7 w-7 animate-spin text-primary" aria-hidden="true" />
            <p className="text-sm text-muted-foreground">{action === 'approve' ? 'Opening the task…' : 'Opening the payment…'}</p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
