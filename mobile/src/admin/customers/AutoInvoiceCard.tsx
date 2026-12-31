import React, { useState } from 'react';
import { View, Alert } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage } from '../../api/client';
import { billingApi } from '../../api/admin/billing';
import type { AdminCustomer } from '../../api/admin/customers';
import { fmtDate } from '../../lib/portal';
import { Btn, Card, Muted, Pill, Sheet, T } from '../../ui';
import { colors } from '../../theme';
import { DateField } from '../pickers';
import { SheetTitle, customerKey } from './common';

/** YYYY-MM-DD of the 1st of next month (local) — the suggested start date. */
function firstOfNextMonth(): string {
  const d = new Date();
  const n = new Date(d.getFullYear(), d.getMonth() + 1, 1);
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-01`;
}

/**
 * The customer's "Auto invoice" switch (same as the web's Invoices tab). Off
 * (the default): nothing is generated or emailed automatically — admins create
 * and send each invoice. On: from the start date, the invoice for the billing
 * period in progress is generated (and emailed); missed months never are.
 */
export function AutoInvoiceCard({ c }: { c: AdminCustomer }) {
  const qc = useQueryClient();
  const on = !!c.autoInvoiceEnabled;
  const [sheet, setSheet] = useState(false);
  const [startDate, setStartDate] = useState(firstOfNextMonth);

  const save = useMutation({
    mutationFn: (body: { enabled: boolean; startDate?: string }) => billingApi.setCustomerAuto(c.clientId, body),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: customerKey(c.clientId) });
      setSheet(false);
      Alert.alert(
        res.autoInvoiceEnabled ? 'Auto invoice on' : 'Auto invoice off',
        res.autoInvoiceEnabled
          ? `Invoices are generated automatically from ${fmtDate(res.autoInvoiceStartDate)}.`
          : 'Invoices are created and sent manually.'
      );
    },
    onError: (e) => Alert.alert('Could not change auto invoice', errorMessage(e)),
  });

  const confirmOff = () =>
    Alert.alert(
      'Turn off auto invoice?',
      'No invoice will be generated or emailed automatically for this customer — you create and send each one manually. Existing invoices are not changed.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Turn off', style: 'destructive', onPress: () => save.mutate({ enabled: false }) },
      ]
    );

  return (
    <Card style={{ padding: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Ionicons name="repeat-outline" size={18} color={colors.muted} />
        <T w="s" size={15} style={{ flex: 1 }}>
          Auto invoice
        </T>
        <Pill kind={on ? 'ok' : 'ns'} label={on ? 'On' : 'Off'} />
      </View>
      <Muted size={12.5} style={{ marginTop: 6, lineHeight: 18 }}>
        {on
          ? `Invoices are generated and emailed automatically from ${fmtDate(
              c.autoInvoiceStartDate
            )} — only the current billing period, never missed months.`
          : 'No invoice is generated or emailed automatically — create and send each one manually.'}
      </Muted>
      <Btn
        title={on ? 'Turn off' : 'Turn on'}
        variant={on ? 'ghost' : undefined}
        loading={save.isPending}
        onPress={() => {
          if (on) return confirmOff();
          setStartDate(firstOfNextMonth());
          setSheet(true);
        }}
        style={{ marginTop: 12 }}
      />

      <Sheet open={sheet} onClose={() => setSheet(false)}>
        <SheetTitle
          title="Turn on auto invoice?"
          body={`From the start date, this customer's invoice for each billing period is generated automatically and emailed to them (unless their latest invoice has "Email automatically" off). Periods before the start date — and months missed while it was off — are never billed automatically.`}
        />
        <View style={{ marginTop: 12 }}>
          <DateField label="Start from" value={startDate} onChange={setStartDate} />
          <Muted size={12} style={{ marginTop: 6 }}>
            Usually the 1st of a month.
          </Muted>
        </View>
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
          <Btn title="Cancel" variant="ghost" onPress={() => setSheet(false)} disabled={save.isPending} style={{ flex: 1 }} />
          <Btn
            title="Turn on"
            onPress={() => save.mutate({ enabled: true, startDate })}
            disabled={!startDate}
            loading={save.isPending}
            style={{ flex: 1 }}
          />
        </View>
      </Sheet>
    </Card>
  );
}
