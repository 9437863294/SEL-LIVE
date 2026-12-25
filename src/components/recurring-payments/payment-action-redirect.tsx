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

/**
 * `/payments/<id>/approve` and `/record-payment`: opens the workflow step the payment is waiting at.
 * Only the people on that step can complete it there, so anybody else is told who has it rather than
 * left in front of an empty task list.
 */
export default function PaymentActionRedirect({ paymentId, action }: { paymentId: string; action: 'approve' | 'record-payment' }) {
  const router = useRouter();
  const { user, users } = useAuth();
  const userId = user?.id;
  const [found, setFound] = useState<PaymentObligation | null>(null);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    getDoc(doc(db, RP_COLLECTIONS.payments, paymentId))
      .then((snapshot) => {
        if (cancelled) return;
        const payment = snapshot.exists() ? ({ id: snapshot.id, ...snapshot.data() } as PaymentObligation) : null;
        if (!payment || payment.deleted) return setMessage('Payment not found.');
        if (payment.currentStepId && (payment.assignees || []).includes(userId)) return router.replace(`/recurring-payments/stage/${payment.currentStepId}?payment=${payment.id}`);
        setFound(payment);
        if (!payment.currentStepId) setMessage(action === 'approve' ? 'This payment is not waiting for an approval.' : 'This payment is not at a step that records payments.');
      })
      .catch(() => { if (!cancelled) setMessage('The payment could not be opened. Check your connection and try again.'); });
    return () => { cancelled = true; };
  }, [action, paymentId, router, userId]);

  const holders = found?.currentStepId ? (found.assignees || []).map((id) => users.find((person) => person.id === id)?.name).filter(Boolean).join(', ') : '';
  const text = message || (found ? `This payment is at ${found.stage || 'a step'} with ${holders || 'somebody else'}, who has to complete it.` : '');

  return (
    <Card>
      <CardContent className="flex min-h-[45vh] flex-col items-center justify-center gap-4 text-center" role="status">
        {text ? (
          <>
            <p className="max-w-md text-sm">{text}</p>
            <Button asChild variant="outline">
              <Link href={found ? `/recurring-payments/payments/${paymentId}` : '/recurring-payments/payments'}>{found ? 'Open payment' : 'All payments'}</Link>
            </Button>
          </>
        ) : (
          <>
            <Loader2 className="h-7 w-7 animate-spin text-primary" aria-hidden="true" />
            <p className="text-sm text-muted-foreground">Opening the task…</p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
