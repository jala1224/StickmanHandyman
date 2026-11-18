import { useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { StripeTerminalProvider, useStripeTerminal } from '@stripe/stripe-terminal-react-native';
import type { RequestOptions } from './api';
import type { Invoice } from './models';
import { Button, ui } from './admin-controls';

type Props = {
  invoice: Invoice;
  request: <Result>(path: string, options?: RequestOptions) => Promise<Result>;
  onBusyChange: (busy: boolean) => void;
  onPaid: (invoice: Invoice) => void;
  disabled: boolean;
};

function TerminalPayment({ invoice, request, onBusyChange, onPaid, disabled }: Props) {
  const terminal = useStripeTerminal();
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState('');
  const [error, setError] = useState('');
  const [simulated, setSimulated] = useState(false);
  const path = `/api/terminal/invoices/${encodeURIComponent(invoice.id)}`;

  async function checkStatus() {
    const result = await request<{ status: string; invoice: Invoice }>(`${path}/reconcile`, { method: 'POST' });
    if (result.status === 'succeeded') {
      setPhase('Payment verified.');
      onPaid(result.invoice);
    } else {
      setPhase(`Stripe payment status: ${result.status}.`);
    }
    return result.status;
  }

  async function collect() {
    if (running.current) return;
    running.current = true; setBusy(true); onBusyChange(true); setError('');
    try {
      setPhase('Checking payment setup...');
      const config = await request<{ enabled: boolean; locationId: string | null; simulated: boolean }>('/api/terminal/config');
      if (!config.enabled || !config.locationId) throw new Error('Stripe Terminal is not configured. Use the invoice payment link or complete server setup.');
      setSimulated(config.simulated);
      setPhase('Connecting to Tap to Pay...');
      const initialized = await terminal.initialize();
      if (initialized.error) throw new Error(initialized.error.message);
      if (initialized.reader) {
        const disconnected = await terminal.disconnectReader();
        if (!disconnected) throw new Error('Stripe Terminal lost its initialized state. Reopen the invoice and try again.');
        if (disconnected.error) throw new Error(disconnected.error.message);
      }
      const cleared = await terminal.clearCachedCredentials();
      if (cleared.error) throw new Error(cleared.error.message);
      const connected = await terminal.easyConnect({
        discoveryMethod: 'tapToPay', locationId: config.locationId, simulated: config.simulated,
        merchantDisplayName: 'Stickman Handyman', tosAcceptancePermitted: true,
      });
      if (connected.error) throw new Error(connected.error.message);
      const { clientSecret } = await request<{ clientSecret: string }>(`${path}/payment-intent`, { method: 'POST' });
      const retrieved = await terminal.retrievePaymentIntent(clientSecret);
      if (retrieved.error) throw new Error(retrieved.error.message);
      let intent = retrieved.paymentIntent;
      if (intent.status === 'requiresPaymentMethod') {
        setPhase('Ready for customer to tap a card or phone.');
        const collected = await terminal.collectPaymentMethod({ paymentIntent: intent, skipTipping: true });
        if (collected.error) throw new Error(collected.error.message);
        intent = collected.paymentIntent;
      }
      if (intent.status === 'requiresConfirmation') {
        setPhase('Confirming payment. Do not retry or close the app.');
        const confirmed = await terminal.confirmPaymentIntent({ paymentIntent: intent });
        if (confirmed.error) throw new Error(confirmed.error.message);
      }
      setPhase('Verifying payment with the server...');
      await checkStatus();
    } catch (failure) {
      setError(`${failure instanceof Error ? failure.message : 'Tap to Pay failed.'} Check payment status before collecting again.`);
      setPhase('');
    } finally { running.current = false; setBusy(false); onBusyChange(false); }
  }

  async function cancelCollection() {
    try {
      const result = await terminal.cancelCollectPaymentMethod();
      if (result.error) throw new Error(result.error.message);
      setPhase('Payment collection canceled.');
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to cancel payment collection.'); }
  }

  async function reconcile() {
    if (running.current) return;
    running.current = true; setBusy(true); onBusyChange(true); setError('');
    try { await checkStatus(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to verify payment.'); }
    finally { running.current = false; setBusy(false); onBusyChange(false); }
  }

  return <View style={{ gap: 12 }}>
    {simulated ? <Text style={ui.error}>SIMULATED TEST PAYMENT - no money collected</Text> : null}
    <Button label="Tap to Pay on iPhone" disabled={busy || disabled} onPress={() => { void collect(); }} />
    <Button secondary label="Check Tap to Pay payment status" disabled={busy || disabled} onPress={() => { void reconcile(); }} />
    {phase ? <Text accessibilityLiveRegion="polite">{phase}</Text> : null}
    {phase === 'Ready for customer to tap a card or phone.' ? <Button secondary label="Cancel card collection" onPress={() => { void cancelCollection(); }} /> : null}
    {busy ? <ActivityIndicator /> : null}
    {error ? <Text accessibilityRole="alert" style={ui.error}>{error}</Text> : null}
  </View>;
}

export default function TapToPay(props: Props) {
  async function tokenProvider() {
    const result = await props.request<{ secret: string }>('/api/terminal/connection-token', { method: 'POST' });
    return result.secret;
  }
  return <StripeTerminalProvider tokenProvider={tokenProvider} logLevel="none" localeConfig={{ type: 'cardLanguagePreferenceIfAvailable' }}><TerminalPayment {...props} /></StripeTerminalProvider>;
}
