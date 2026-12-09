import { useQuery } from '@tanstack/react-query';
import { Link, Outlet } from 'react-router-dom';
import { AlertTriangle, Lock } from 'lucide-react';
import { clientApi } from '@/api/client-portal';

export const SUSPENDED_LOCKED_REASON = 'Locked while your account is suspended. Please contact EG Admin.';

/**
 * Route guard for a suspended account: only the Overview stays open. Invoices
 * (`invoices` set) stay open too when the suspension is for an overdue payment,
 * so the client can pay; an admin's manual suspension locks them as well.
 */
export function ClientSuspendedGate({ invoices = false }: { invoices?: boolean }) {
  const { data: profile, isLoading } = useQuery({ queryKey: ['client', 'profile'], queryFn: clientApi.profile });
  if (isLoading) return <div className="ec-page"><div className="skel" style={{ height: 320 }} /></div>;
  const status = profile?.accountStatusEffective ?? profile?.accountStatus;
  if (status !== 'SUSPENDED') return <Outlet />;
  if (invoices && profile?.suspendedForPayment) return <Outlet />;
  const open = profile?.suspendedForPayment ? 'the Overview and Invoices are' : 'the Overview is';
  return (
    <div className="ec-page">
      <div className="glass" style={{ padding: '72px 24px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
        <Lock style={{ width: 28, height: 28, opacity: 0.6 }} />
        <span className="eyebrow">ACCOUNT SUSPENDED</span>
        <h3 style={{ margin: 0, color: 'var(--fg)' }}>This section is locked</h3>
        <p className="muted" style={{ maxWidth: 420, margin: 0 }}>
          Your account is suspended, so only {open} available. Please contact EG Admin to restore access.
        </p>
        <Link to="/client/dashboard" className="btn bp" style={{ marginTop: 8 }}>
          Go to Overview
        </Link>
      </div>
    </div>
  );
}

/**
 * Banner on the Invoices pages while the account is suspended (they stay open so
 * the client can see and pay what is owed): the admin's reason plus a note to
 * contact EG Admin after paying.
 */
export function SuspendedInvoiceNotice() {
  const { data: profile } = useQuery({ queryKey: ['client', 'profile'], queryFn: clientApi.profile });
  const status = profile?.accountStatusEffective ?? profile?.accountStatus;
  if (status !== 'SUSPENDED') return null;
  return (
    <div
      className="up print:hidden"
      role="alert"
      style={{
        display: 'flex',
        gap: 12,
        alignItems: 'flex-start',
        padding: '14px 16px',
        borderRadius: 14,
        border: '1px solid rgba(225,72,72,.35)',
        background: 'rgba(225,72,72,.08)',
      }}
    >
      <AlertTriangle style={{ width: 20, height: 20, flexShrink: 0, color: 'var(--rT)', marginTop: 2 }} />
      <div style={{ minWidth: 0, fontSize: 14, lineHeight: 1.5 }}>
        <div style={{ fontWeight: 600, color: 'var(--fg)' }}>Your account is suspended</div>
        {profile?.suspendReason && (
          <div style={{ overflowWrap: 'anywhere' }}>
            <span style={{ fontWeight: 600 }}>Reason:</span> {profile.suspendReason}
          </div>
        )}
        <div className="muted">Note: after payment, please contact EG Admin to restore full access to your portal.</div>
      </div>
    </div>
  );
}
