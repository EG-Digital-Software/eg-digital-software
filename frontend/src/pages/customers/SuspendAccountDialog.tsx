import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { Spinner } from '@/components/shared/states';

const MAX = 500;

/**
 * Admin "Suspend account": asks for the reason, which the customer then sees on
 * their portal Overview. Suspending locks every portal tab except Overview and Invoices.
 */
export function SuspendAccountDialog({
  open,
  onOpenChange,
  customerName,
  loading,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  customerName: string;
  loading?: boolean;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  const text = reason.trim();
  const close = (v: boolean) => {
    if (!v) setReason('');
    onOpenChange(v);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Suspend this account?</DialogTitle>
          <DialogDescription>
            {customerName} will only see the Overview and Invoices in their portal. Every other tab stays locked until you set
            the account to trial or renew it.
          </DialogDescription>
        </DialogHeader>

        <div>
          <label htmlFor="suspend-reason" className="mb-1.5 block text-sm font-medium">
            Reason <span className="text-destructive">*</span>
          </label>
          <Textarea
            id="suspend-reason"
            rows={4}
            maxLength={MAX}
            value={reason}
            placeholder="e.g. Payment for invoice INV-1234 is overdue."
            onChange={(e) => setReason(e.target.value)}
          />
          <p className="mt-1 text-xs text-muted-foreground">
            The customer sees this reason on their Overview page. {reason.length}/{MAX}
          </p>
        </div>

        <DialogFooter className="pt-2">
          <Button type="button" variant="outline" onClick={() => close(false)} disabled={loading}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" onClick={() => onConfirm(text)} disabled={!text || loading}>
            {loading && <Spinner />} Suspend account
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
