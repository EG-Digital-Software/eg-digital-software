import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { Invoice } from '@/types';
import { InvoicePreview } from '@/components/invoice/InvoicePreview';

const BODY_CLASS = 'has-invoice-print';

/**
 * Print-only copy of the invoice sheet, mounted straight under <body>. While it
 * is mounted, printing (Print / PDF) shows just this sheet: the rest of the app —
 * sidebar, header, dock, background, dialogs — is hidden by the print rule in
 * index.css. Hidden on screen. The saved PDF is named after the invoice.
 */
export function InvoicePrintSheet({ invoice }: { invoice: Invoice }) {
  useEffect(() => {
    document.body.classList.add(BODY_CLASS);
    let previousTitle: string | null = null;
    const before = () => {
      previousTitle = document.title;
      document.title = `Invoice ${invoice.invoiceNumber}`;
    };
    const after = () => {
      if (previousTitle !== null) document.title = previousTitle;
      previousTitle = null;
    };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      document.body.classList.remove(BODY_CLASS);
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
      after();
    };
  }, [invoice.invoiceNumber]);

  return createPortal(
    <div className="invoice-print-portal">
      <InvoicePreview invoice={invoice} />
    </div>,
    document.body,
  );
}
