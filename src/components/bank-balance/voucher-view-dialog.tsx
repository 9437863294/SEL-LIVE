'use client';

/**
 * One payment voucher, read only: what it is, where it stands, whether it was issued again, and each
 * payee with the requisition, department, project and account it was for.
 */

import type { ReactNode } from 'react';
import Link from 'next/link';
import { FileText, Hash, Printer, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ClampedText } from '@/components/shared/clamped-text';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { PayToText } from '@/components/bank-balance/payee-details';
import { formatDay, formatInr } from '@/lib/bank-balance-ledger';
import { CHEQUE_VALIDITY_MONTHS, displayStatus, modeConfig, type BankPaymentVoucher, type VoucherDisplayStatus, type VoucherLine } from '@/lib/bank-payments';
import { instrumentNoun, missingUtrs, namedOr } from '@/lib/bank-voucher';
import { requisitionHref } from '@/lib/requisition-progress';

const STATUS_TONE: Record<VoucherDisplayStatus, StatusTone> = {
  'Post-dated': 'info',
  Issued: 'progress',
  Stale: 'warning',
  Cleared: 'success',
  Cancelled: 'neutral',
  Bounced: 'danger',
};

export function VoucherStatusBadge({ voucher, today }: { voucher: BankPaymentVoucher; today: string }) {
  const status = displayStatus(voucher, today);
  return (
    <StatusBadge tone={STATUS_TONE[status]} dot>
      {status}
    </StatusBadge>
  );
}

/** The printable A4 voucher. */
export const printHref = (voucherId: string) => `/bank-balance/cheques/${encodeURIComponent(voucherId)}/print`;
/** The covering letter to the bank, with its payment sheet. */
export const letterHref = (voucherId: string) => `${printHref(voucherId)}/letter`;
export const reissueHref = (voucherId: string) => `/bank-balance/expenses/new?reissue=${encodeURIComponent(voucherId)}`;

/** Projects are shown by the name stored on the voucher. */
const NO_NAMES: ReadonlyMap<string, string> = new Map();

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function RequisitionRef({ line }: { line: VoucherLine }) {
  if (!line.requisitionId || !line.receptionNo) return <>{line.receptionNo || '—'}</>;
  return (
    <Link href={requisitionHref(line.receptionNo)} prefetch={false} className="text-primary underline-offset-2 hover:underline" title="Open in Daily Requisition">
      {line.receptionNo}
    </Link>
  );
}

function OpenFile({ url, label }: { url: string | undefined; label: string }) {
  if (!url) return <>—</>;
  return (
    <a href={url} target="_blank" rel="noreferrer" className="text-primary underline-offset-2 hover:underline" aria-label={label}>
      Open
    </a>
  );
}

function VoucherLinkButton({ voucherNo, onClick }: { voucherNo: string; onClick: () => void }) {
  return (
    <button type="button" className="hr-inline-action font-mono text-primary underline-offset-2 hover:underline" onClick={onClick}>
      {voucherNo}
    </button>
  );
}

export function VoucherViewDialog({
  voucher,
  account,
  today,
  departments,
  reissuedAs,
  canReissue,
  canEnterUtrs,
  onOpenVoucher,
  onEnterUtrs,
  onClose,
}: {
  voucher: BankPaymentVoucher | null;
  account: string;
  /** yyyy-MM-dd */
  today: string;
  departments: ReadonlyMap<string, string>;
  /** The voucher that replaced this cancelled or bounced one, if any. */
  reissuedAs: { id: string; voucherNo: string } | null;
  canReissue: boolean;
  canEnterUtrs: boolean;
  onOpenVoucher: (voucherId: string) => void;
  onEnterUtrs: (voucher: BankPaymentVoucher) => void;
  onClose: () => void;
}) {
  const lines = voucher?.lines || [];
  const closed = voucher?.status === 'Cancelled' || voucher?.status === 'Bounced';
  const withUtr = voucher ? modeConfig(voucher.mode).utrPerLine : false;
  const waiting = voucher ? missingUtrs(voucher) : 0;
  const reissueOf = voucher?.reissueOfId ? { id: voucher.reissueOfId, voucherNo: voucher.reissueOfNo || 'an earlier voucher' } : null;

  return (
    <Dialog open={!!voucher} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="hr-mobile-dialog gap-4 sm:max-h-[90dvh] sm:max-w-7xl">
        <DialogHeader className="hr-dialog-header pr-8">
          <DialogTitle>{voucher?.voucherNo}</DialogTitle>
          <DialogDescription>
            {voucher ? `${voucher.mode}${voucher.instrumentNo ? ` ${voucher.instrumentNo}` : ''} · ${account} · dated ${formatDay(voucher.instrumentDate)}` : ''}
          </DialogDescription>
        </DialogHeader>
        {voucher && (
          <div className="hr-dialog-body min-h-0 flex-1 space-y-4 overflow-y-auto">
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <Fact label="Status">
                <VoucherStatusBadge voucher={voucher} today={today} />
              </Fact>
              <Fact label="Total">
                <span className="font-semibold tabular-nums">{formatInr(voucher.total)}</span>
              </Fact>
              <Fact label="Issued">{formatDay(voucher.issueDate)}</Fact>
              <Fact label="Issued by">{voucher.createdByName || '—'}</Fact>
              {voucher.status === 'Cleared' && (
                <>
                  <Fact label="Cleared">{formatDay(voucher.clearedDate)}</Fact>
                  <Fact label="Cleared by">{voucher.clearedByName || '—'}</Fact>
                </>
              )}
              <Fact label={withUtr ? 'Transfer copy' : 'Copy'}>
                <OpenFile url={voucher.transferCopyUrl} label="Open the voucher's copy" />
              </Fact>
              {reissueOf && (
                <Fact label="Issued in place of">
                  <VoucherLinkButton voucherNo={reissueOf.voucherNo} onClick={() => onOpenVoucher(reissueOf.id)} />
                </Fact>
              )}
              {reissuedAs && (
                <Fact label="Issued again as">
                  <VoucherLinkButton voucherNo={reissuedAs.voucherNo} onClick={() => onOpenVoucher(reissuedAs.id)} />
                </Fact>
              )}
            </dl>
            {displayStatus(voucher, today) === 'Stale' && (
              <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
                More than {CHEQUE_VALIDITY_MONTHS} months past its date and still not cleared, so a bank will refuse this {instrumentNoun(voucher.mode)} now. If it was never paid, cancel it and
                issue it again.
              </p>
            )}
            {voucher.remarks && <p className="rounded-md bg-muted/40 px-3 py-2 text-sm">{voucher.remarks}</p>}
            {closed && (
              <p className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-800">
                {voucher.status} on {formatDay(voucher.closedAt)}
                {voucher.closedByName ? ` by ${voucher.closedByName}` : ''}
                {voucher.closedReason ? `: ${voucher.closedReason}` : ''}
              </p>
            )}

            {/* The payees: a card each on a phone, a table from sm. */}
            <div className="space-y-2 sm:hidden">
              {lines.map((line, index) => (
                <div key={line.lineId} className="rounded-lg border bg-background/60 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 break-words text-sm font-medium">
                      <span className="mr-1.5 text-xs font-semibold text-muted-foreground">{index + 1}.</span>
                      {line.partyName || '—'}
                    </p>
                    <span className="shrink-0 font-semibold tabular-nums">{formatInr(line.amount)}</span>
                  </div>
                  <ClampedText text={line.description} lines={2} empty="" className="mt-1 text-xs text-muted-foreground" />
                  <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t pt-2 text-xs">
                    <Fact label="Requisition / Ref">
                      <span className="break-all font-mono">
                        <RequisitionRef line={line} />
                      </span>
                    </Fact>
                    <Fact label="Department">{namedOr(line.departmentId, line.departmentName, departments)}</Fact>
                    <Fact label="Project">{namedOr(line.projectId, line.projectName, NO_NAMES)}</Fact>
                    <Fact label="Approval">
                      <OpenFile url={line.approvalCopyUrl} label={`Open the approval for ${line.partyName}`} />
                    </Fact>
                    <Fact label="Pay into">
                      <PayToText bank={line.payTo} />
                    </Fact>
                    {withUtr && (
                      <Fact label="UTR">
                        <span className="break-all font-mono">{line.utrNumber || 'Not entered'}</span>
                      </Fact>
                    )}
                  </dl>
                </div>
              ))}
            </div>
            <div className="hidden overflow-x-auto rounded-lg border sm:block">
              <table className="w-full min-w-[1080px] text-sm">
                <thead className="bg-muted/50 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">#</th>
                    <th className="px-2 py-2">Requisition / Ref</th>
                    <th className="px-2 py-2">Payee</th>
                    <th className="px-2 py-2">Department</th>
                    <th className="px-2 py-2">Project</th>
                    <th className="min-w-[14rem] px-2 py-2">Description</th>
                    <th className="px-2 py-2">Pay into</th>
                    {withUtr && <th className="px-2 py-2">UTR</th>}
                    <th className="px-2 py-2">Approval</th>
                    <th className="px-3 py-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y align-top">
                  {lines.map((line, index) => (
                    <tr key={line.lineId}>
                      <td className="px-3 py-2 text-xs text-muted-foreground">{index + 1}</td>
                      <td className="whitespace-nowrap px-2 py-2 font-mono text-xs">
                        <RequisitionRef line={line} />
                      </td>
                      <td className="px-2 py-2 font-medium">{line.partyName || '—'}</td>
                      <td className="px-2 py-2 text-xs">{namedOr(line.departmentId, line.departmentName, departments)}</td>
                      <td className="px-2 py-2 text-xs">{namedOr(line.projectId, line.projectName, NO_NAMES)}</td>
                      <td className="px-2 py-2 text-xs">
                        <ClampedText text={line.description} lines={2} />
                      </td>
                      <td className="px-2 py-2 text-xs">
                        <PayToText bank={line.payTo} />
                      </td>
                      {withUtr && <td className="break-all px-2 py-2 font-mono text-xs">{line.utrNumber || <span className="font-sans text-muted-foreground">Not entered</span>}</td>}
                      <td className="px-2 py-2 text-xs">
                        <OpenFile url={line.approvalCopyUrl} label={`Open the approval for ${line.partyName}`} />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums">{formatInr(line.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        <DialogFooter className="hr-dialog-footer gap-2 sm:gap-0">
          {voucher && withUtr && canEnterUtrs && !closed && (
            <Button variant={waiting ? 'default' : 'outline'} onClick={() => onEnterUtrs(voucher)}>
              <Hash className="mr-2 h-4 w-4" />
              {waiting ? 'Enter UTRs' : 'Correct UTRs'}
            </Button>
          )}
          {voucher && canReissue && (
            <Button asChild>
              <Link href={reissueHref(voucher.id)}>
                <RotateCcw className="mr-2 h-4 w-4" />
                Issue again
              </Link>
            </Button>
          )}
          {voucher && !closed && (
            <Button variant="outline" asChild>
              <Link href={letterHref(voucher.id)} target="_blank" rel="noopener noreferrer">
                <FileText className="mr-2 h-4 w-4" />
                Bank letter
              </Link>
            </Button>
          )}
          {voucher && (
            <Button variant="outline" asChild>
              <Link href={printHref(voucher.id)} target="_blank" rel="noopener noreferrer">
                <Printer className="mr-2 h-4 w-4" />
                Print voucher
              </Link>
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
