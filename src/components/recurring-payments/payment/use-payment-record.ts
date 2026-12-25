'use client';

import { useEffect, useMemo, useState } from 'react';
import { collection, doc, getDocs, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { useAuth } from '@/components/auth/AuthProvider';
import { useAuthorization } from '@/hooks/useAuthorization';
import { db } from '@/lib/firebase';
import { RP_COLLECTIONS, visibleObligations, type PaymentObligation, type RecurringPaymentAuditLog } from '@/lib/recurring-payments';
import type { RpTransaction } from '@/lib/recurring-payments-action-rules';
import { vendorResolver, type RecurringVendor } from '../vendors/vendor-rules';

export interface PaymentComment {
  id: string;
  message: string;
  userId: string;
  userName: string;
  mentions?: string[];
  createdAt: unknown;
}

/** One automatic reminder, as the scheduler queued it. */
export interface QueuedReminder {
  id: string;
  title?: string;
  status?: string;
  channels?: string[];
  createdAt?: unknown;
}

const byNewest = orderBy('createdAt', 'desc');

/**
 * One payment with everything its page shows, live: transactions, trail, comments and automatic
 * reminders; for somebody with the module, also the other cycles of the same master and the vendor's
 * page. A person who is only named on the payment may read the payment and its own records, so the
 * rest is not asked for — the rules would refuse it.
 */
export function usePaymentRecord(paymentId: string) {
  const { user } = useAuth();
  const { canAccessModule } = useAuthorization();
  const moduleUser = canAccessModule('Recurring Payments');
  const organizationId = user?.organizationId || 'default';
  const [loaded, setLoaded] = useState<{ id: string; payment: PaymentObligation | null } | null>(null);
  const [transactions, setTransactions] = useState<RpTransaction[]>([]);
  const [audit, setAudit] = useState<RecurringPaymentAuditLog[]>([]);
  const [comments, setComments] = useState<PaymentComment[]>([]);
  const [reminders, setReminders] = useState<QueuedReminder[]>([]);
  const [cycles, setCycles] = useState<PaymentObligation[]>([]);
  const [vendors, setVendors] = useState<RecurringVendor[]>([]);

  useEffect(() => {
    const paymentRef = doc(db, RP_COLLECTIONS.payments, paymentId);
    const listen = <T,>(name: string, set: (rows: T[]) => void) =>
      onSnapshot(
        query(collection(paymentRef, name), byNewest),
        (snapshot) => set(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as T)),
        (error) => console.warn(`Payment ${name} could not be read`, error),
      );
    const stops = [
      onSnapshot(
        paymentRef,
        (snapshot) => {
          const data = snapshot.exists() ? ({ id: snapshot.id, ...snapshot.data() } as PaymentObligation) : null;
          // `deleted` is checked here as well as in the registers: this page is reachable by its
          // URL, and a deleted payment must not stay open, editable and payable there while every
          // list and total leaves it out. It is treated as not found.
          setLoaded({ id: paymentId, payment: data?.organizationId === organizationId && data.deleted !== true ? data : null });
        },
        () => setLoaded({ id: paymentId, payment: null }),
      ),
      listen<RpTransaction>(RP_COLLECTIONS.transactions, setTransactions),
      listen<RecurringPaymentAuditLog>(RP_COLLECTIONS.auditLogs, setAudit),
      listen<PaymentComment>(RP_COLLECTIONS.comments, setComments),
    ];
    return () => stops.forEach((stop) => stop());
  }, [organizationId, paymentId]);

  useEffect(() => {
    if (!moduleUser) return;
    return onSnapshot(
      query(collection(db, RP_COLLECTIONS.notificationQueue), where('paymentId', '==', paymentId)),
      (snapshot) => setReminders(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as QueuedReminder)),
      (error) => console.warn('Payment reminders could not be read', error),
    );
  }, [moduleUser, paymentId]);

  const payment = loaded?.id === paymentId ? loaded.payment : null;
  const masterId = payment?.masterId || '';
  const vendorName = payment?.vendorName;

  useEffect(() => {
    if (!moduleUser || !masterId) return;
    return onSnapshot(
      query(collection(db, RP_COLLECTIONS.payments), where('organizationId', '==', organizationId), where('masterId', '==', masterId)),
      (snapshot) => setCycles(visibleObligations(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as PaymentObligation))),
      (error) => console.warn('Other cycles could not be read', error),
    );
  }, [masterId, moduleUser, organizationId]);

  useEffect(() => {
    if (!moduleUser) return;
    let cancelled = false;
    getDocs(query(collection(db, RP_COLLECTIONS.vendors), where('organizationId', '==', organizationId)))
      .then((snapshot) => { if (!cancelled) setVendors(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as RecurringVendor)); })
      .catch((error) => console.warn('Vendors could not be read', error));
    return () => { cancelled = true; };
  }, [moduleUser, organizationId]);

  // A payment stores its vendor's name as it was then. The resolver knows earlier names too, so a
  // renamed vendor's older payments still open its page.
  const vendorId = useMemo(() => vendorResolver(vendors)(vendorName)?.id ?? null, [vendors, vendorName]);

  /** The cycles either side of this one, by billing period. */
  const neighbours = useMemo(() => {
    const order = (item: PaymentObligation) => `${item.billingPeriodStart || item.dueDate}|${item.dueDate}`;
    const sorted = cycles.filter((item) => item.masterId === masterId).sort((a, b) => order(a).localeCompare(order(b)));
    const at = sorted.findIndex((item) => item.id === paymentId);
    return { previous: at > 0 ? sorted[at - 1] : null, next: at >= 0 ? sorted[at + 1] ?? null : null, count: sorted.length };
  }, [cycles, masterId, paymentId]);

  return {
    loading: loaded?.id !== paymentId,
    payment, transactions, audit, comments, reminders, neighbours, moduleUser, vendorId,
  };
}

export type PaymentRecord = ReturnType<typeof usePaymentRecord>;
