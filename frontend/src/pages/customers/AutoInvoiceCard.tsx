import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Repeat } from 'lucide-react';
import { invoiceApi } from '@/api/resources';
import { apiErrorMessage } from '@/api/client';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/shared/states';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { formatDate } from '@/lib/utils';
import type { Customer } from '@/types';

/** YYYY-MM-DD of the 1st of next month (local) — the suggested start date. */
function firstOfNextMonth(): string {
  const d = new Date();
  const n = new Date(d.getFullYear(), d.getMonth() + 1, 1);
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-01`;
}

/**
 * The customer's "Auto invoice" switch, on their Invoices tab. Off (the
 * default): no invoice is generated or emailed automatically — admins raise and
 * send each one. On: from the chosen start date the daily job raises (and, per
 * the latest invoice's switches, emails) the invoice for the billing period in
 * progress. Months missed while it was off are never billed.
 */
export function AutoInvoiceCard({ customer, canEdit }: { customer: Customer; canEdit: boolean }) {
  const qc = useQueryClient();
  const on = !!customer.autoInvoiceEnabled;
  const [enableOpen, setEnableOpen] = useState(false);
  const [disableOpen, setDisableOpen] = useState(false);
  const [startDate, setStartDate] = useState(firstOfNextMonth);

  const save = useMutation({
    mutationFn: (body: { enabled: boolean; startDate?: string }) => invoiceApi.setCustomerAuto(customer.clientId, body),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['customer', customer.clientId] });
      toast.success(
        res.autoInvoiceEnabled
          ? `Auto invoice on — from ${formatDate(res.autoInvoiceStartDate)}`
          : 'Auto invoice off — invoices are raised manually'
      );
      setEnableOpen(false);
      setDisableOpen(false);
    },
    onError: (e) => toast.error(apiErrorMessage(e, 'Could not change auto invoice')),
  });

  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 12,
        padding: '14px 22px',
        borderBottom: '1px solid rgba(var(--w),.06)',
      }}
    >
      <Repeat className="h-4 w-4" style={{ flexShrink: 0, opacity: 0.7 }} />
      <div style={{ flex: 1, minWidth: 200 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontWeight: 600 }}>Auto invoice</span>
          <span className={`chip ${on ? 'c-ok' : 'c-ns'}`}>
            <span className="dot" />
            {on ? 'On' : 'Off'}
          </span>
        </div>
        <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
          {on
            ? `Invoices are generated and emailed automatically from ${formatDate(
                customer.autoInvoiceStartDate
              )} — only the current billing period, never missed months.`
            : 'No invoice is generated or emailed automatically — create and send each one manually.'}
        </div>
      </div>
      {canEdit &&
        (on ? (
          <button type="button" className="btn bg sm" onClick={() => setDisableOpen(true)} disabled={save.isPending}>
            Turn off
          </button>
        ) : (
          <button
            type="button"
            className="btn bp sm"
            onClick={() => {
              setStartDate(firstOfNextMonth());
              setEnableOpen(true);
            }}
            disabled={save.isPending}
          >
            Turn on
          </button>
        ))}

      <Dialog open={enableOpen} onOpenChange={setEnableOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Turn on auto invoice?</DialogTitle>
            <DialogDescription>
              From the start date, this customer's invoice for each billing period is generated automatically and
              emailed to them (unless their latest invoice has "Email automatically" off). Periods before the start
              date — and any months missed while auto invoice was off — are never billed automatically.
            </DialogDescription>
          </DialogHeader>
          <div>
            <label htmlFor="auto-invoice-start" className="mb-1.5 block text-sm font-medium">
              Start from
            </label>
            <Input
              id="auto-invoice-start"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-48"
            />
            <p className="mt-1 text-xs text-muted-foreground">Usually the 1st of a month.</p>
          </div>
          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={() => setEnableOpen(false)} disabled={save.isPending}>
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => save.mutate({ enabled: true, startDate })}
              disabled={!startDate || save.isPending}
            >
              {save.isPending && <Spinner />} Turn on
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={disableOpen}
        onOpenChange={setDisableOpen}
        title="Turn off auto invoice?"
        description="No invoice will be generated or emailed automatically for this customer — you create and send each one manually. Existing invoices are not changed."
        confirmLabel="Turn off"
        loading={save.isPending}
        onConfirm={() => save.mutate({ enabled: false })}
      />
    </div>
  );
}
