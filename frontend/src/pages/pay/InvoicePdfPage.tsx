import { useEffect, useRef } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { paymentApi } from '@/api/resources';
import { InvoicePreview } from '@/components/invoice/InvoicePreview';
import { LoadingBlock, ErrorState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';

/**
 * Public, printable tax invoice — the "Download PDF" button in the invoice email
 * lands here. It shows the same invoice sheet as the portals and opens the
 * browser's print dialog once it has loaded, where "Save as PDF" downloads it.
 * Read-only: nothing here can pay or change the invoice.
 */
export default function InvoicePdfPage() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const demo = searchParams.get('demo') === '1';
  const printedRef = useRef(false);

  const { data: invoice, isLoading, isError, refetch } = useQuery({
    queryKey: ['public-invoice-document', id, demo],
    queryFn: () => paymentApi.invoiceDocument(id!, demo),
    enabled: !!id,
  });

  useEffect(() => {
    if (!invoice) return;
    // The saved PDF is named after the page title.
    const previous = document.title;
    document.title = `Invoice ${invoice.invoiceNumber}`;
    // Open the print dialog once, after the sheet (and its logo) has painted.
    let timer: number | undefined;
    if (!printedRef.current) {
      printedRef.current = true;
      timer = window.setTimeout(() => window.print(), 900);
    }
    return () => {
      document.title = previous;
      if (timer) window.clearTimeout(timer);
    };
  }, [invoice]);

  if (isLoading) return <LoadingBlock label="Loading invoice…" />;
  if (isError || !invoice) {
    return (
      <div className="p-10">
        <ErrorState onRetry={refetch} />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-8 print:bg-white print:p-0">
      <div className="mx-auto mb-5 flex w-full max-w-3xl flex-wrap items-center justify-between gap-3 print:hidden">
        <p className="text-sm text-muted-foreground">
          In the print window, choose <strong className="text-foreground">Save as PDF</strong> to download.
        </p>
        <Button type="button" onClick={() => window.print()}>
          <Download className="h-4 w-4" /> Download PDF
        </Button>
      </div>
      <InvoicePreview invoice={invoice} />
    </div>
  );
}
