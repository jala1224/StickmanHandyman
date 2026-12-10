import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AccessibilityInfo, Alert, FlatList, Keyboard, LayoutAnimation, Modal, Pressable, RefreshControl, ScrollView, SectionList, Share, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { Button, Card, Choose, Field, Pending, ui } from './admin-controls';
import { ClientEditor, ClientLoginEditor, ContractEditor, ContractorEditor, InvoiceEditor } from './admin-editors';
import type { AdminRequest } from './admin-editors';
import { accountId, adminSections, clientName, contractorAmountsOwed, contractKind, contractPdfDownloadName, invoiceEditable, invoiceTitle, localDate, money, ongoingJobs, paymentDate, sectionRows, unpaidInvoices, validateDate } from './admin-data';
import type { AdminSection, RecordKind, Selection } from './admin-data';
import type { Contract, Contractor, Invoice, JobHoursLogEntry, Snapshot } from './models';
import GalleryWorkspace from './gallery-workspace';

type Props = {
  snapshot: Snapshot | null; refreshing: boolean; error: string; section: AdminSection; request: AdminRequest; operationBusy: boolean; apiOrigin: string;
  locked: boolean; lockScreen: ReactNode;
  refresh: () => Promise<void>; signOut: () => void; settings: ReactNode;
  invoiceActions: (invoice: Invoice) => ReactNode;
  shareDocument: (path: string, name: string) => Promise<void>;
  uploadDocument: (path: string, uri: string) => Promise<void>;
};
const kindForSection = (section: AdminSection): RecordKind => section === 'clients' ? 'client' : section === 'invoices' ? 'invoice' : section === 'contractors' ? 'contractor' : section === 'labor' ? 'labor' : 'maintenance';
function RecordRow({ title, detail, status, amount, onPress }: { title: string; detail: string; status: string; amount?: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`${title}, ${status}, view details`} onPress={onPress} style={ui.card}>
    <View style={ui.row}><Text style={[ui.heading, ui.flex]}>{title}</Text><Text style={ui.muted}>View ›</Text></View>
    <Text style={ui.muted}>{detail}</Text><View style={ui.row}><Text style={ui.text}>{status}</Text>{amount ? <Text style={ui.heading}>{amount}</Text> : null}</View>
  </Pressable>;
}
function SectionNavigation({ section, title, disabled, onSelect }: { section: AdminSection; title: string; disabled: boolean; onSelect: (section: AdminSection) => void }) {
  const [expanded, setExpanded] = useState(false);
  const reduceMotion = useRef(true);
  useEffect(() => {
    let active = true;
    let receivedChange = false;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', enabled => {
      receivedChange = true;
      reduceMotion.current = enabled;
    });
    void AccessibilityInfo.isReduceMotionEnabled().then(enabled => {
      if (active && !receivedChange) reduceMotion.current = enabled;
    }, () => { /* Keep animation off if the preference is unavailable. */ });
    return () => { active = false; subscription.remove(); };
  }, []);

  const open = expanded && !disabled;
  function setOpen(next: boolean) {
    if (!reduceMotion.current && process.env.EXPO_OS === 'ios') {
      LayoutAnimation.configureNext({ duration: 230, update: { type: 'easeInEaseOut' } });
    }
    if (next) Keyboard.dismiss();
    setExpanded(next);
  }

  return <View style={{ marginHorizontal: 20, marginTop: 8, marginBottom: 8, borderRadius: 28, overflow: 'hidden', backgroundColor: '#222' }}>
    <Pressable accessibilityRole="button" accessibilityLabel={`Section navigation: ${title}`}
      accessibilityHint={open ? 'Hide sections' : 'Show all sections'}
      accessibilityState={{ expanded: open, disabled }} disabled={disabled}
      onPress={() => setOpen(!open)}
      style={{ minHeight: 54, paddingHorizontal: 48, paddingVertical: 10, justifyContent: 'center', opacity: disabled ? 0.6 : 1 }}>
      <Text style={{ color: '#fff', fontSize: 17, fontWeight: '600', textAlign: 'center' }}>{title}</Text>
      <View pointerEvents="none" style={{ position: 'absolute', right: 16, top: 0, bottom: 0, justifyContent: 'center' }}>
        <Ionicons name={open ? 'close' : 'menu'} size={24} color="#fff" />
      </View>
    </Pressable>
    {open ? <View style={{ paddingHorizontal: 10, paddingBottom: 10 }}>
      {adminSections.map(item => <Pressable key={item.id} accessibilityRole="button"
        accessibilityState={{ selected: item.id === section }}
        onPress={() => { setOpen(false); onSelect(item.id); }}
        style={({ pressed }) => ({
          minHeight: 44, paddingHorizontal: 12, paddingVertical: 6, justifyContent: 'center',
          borderRadius: 16, backgroundColor: item.id === section || pressed ? '#3d3d3d' : 'transparent',
        })}>
        <Text style={{ color: '#fff', fontSize: 15, textAlign: 'center', fontWeight: item.id === section ? '700' : '400' }}>{item.label}</Text>
      </Pressable>)}
    </View> : null}
  </View>;
}

export default function AdminWorkspace(props: Props) {
  const { snapshot, section, refreshing, error, refresh } = props;
  const params = useLocalSearchParams<{ record?: string; kind?: string; client?: string }>();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState<RecordKind | null>(null);
  const [sheetBusy, setSheetBusy] = useState(false);
  const [galleryDirty, setGalleryDirty] = useState(false);
  const [galleryBusy, setGalleryBusy] = useState(false);
  const selection = params.record && ['client', 'invoice', 'maintenance', 'labor', 'contractor'].includes(params.kind || '')
    ? { id: params.record, kind: params.kind as RecordKind } : null;
  function open(record: Selection) { router.setParams({ record: record.id, kind: record.kind }); }
  function close() { setCreating(null); router.setParams({ record: '', kind: '' }); }
  const preventClose = sheetBusy || props.operationBusy;
  function navigate(next: AdminSection, client = '') {
    if (next === section) return;
    const change = () => {
      setSearch(''); setStatus(''); setGalleryDirty(false);
      router.replace({ pathname: '/[section]', params: { section: next, client } });
    };
    if (section === 'gallery' && galleryDirty) Alert.alert('Discard gallery changes?', 'Your unpublished photos and unsaved edits will be lost.', [
      { text: 'Keep editing', style: 'cancel' }, { text: 'Discard changes', style: 'destructive', onPress: change },
    ]); else change();
  }
  const rows = snapshot ? sectionRows(snapshot, section, search, params.client || '', status) : [];
  const unpaid = snapshot ? unpaidInvoices(snapshot.invoices) : [];
  const jobs = snapshot ? ongoingJobs(snapshot.invoices) : [];
  const contractorPayouts = snapshot ? contractorAmountsOwed(snapshot) : [];
  const title = adminSections.find(item => item.id === section)?.label || 'Overview';
  return <SafeAreaView style={{ flex: 1, backgroundColor: '#f5f6f8' }}>
    <View style={props.locked ? { display: 'none' } : { flex: 1 }} pointerEvents={props.locked ? 'none' : 'auto'}
      accessibilityElementsHidden={props.locked} importantForAccessibility={props.locked ? 'no-hide-descendants' : 'auto'}>
    <SectionNavigation key={section} section={section} title={title} disabled={galleryBusy} onSelect={navigate} />
    {error ? <View style={{ paddingHorizontal: 20, gap: 8 }}><Text accessibilityRole="alert" style={ui.error}>{error}</Text><Button label="Retry loading" secondary onPress={() => { void refresh(); }} /></View> : null}
    {section === 'gallery' ? <GalleryWorkspace request={props.request} apiOrigin={props.apiOrigin} onDirtyChange={setGalleryDirty} onBusyChange={setGalleryBusy} />
      : section === 'overview' ? <SectionList sections={snapshot ? [{ title: 'Unpaid invoices', data: unpaid }, { title: 'Ongoing jobs', data: jobs }] : []}
      keyExtractor={item => item.id} stickySectionHeadersEnabled={false} contentInsetAdjustmentBehavior="automatic"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void refresh(); }} />} contentContainerStyle={ui.content}
      ListHeaderComponent={!snapshot ? <Text style={ui.muted}>{refreshing ? 'Loading your dashboard...' : 'Dashboard unavailable. Retry loading to see current records.'}</Text> :
        <View style={{ gap: 16 }}><Card title="Needs attention">
          <Text style={ui.title}>{money(unpaid.reduce((sum, item) => sum + item.amountCents, 0))}</Text>
          <Text style={ui.text}>{unpaid.length} unpaid invoices · {jobs.length} ongoing jobs</Text>
          <Button secondary label="New invoice" onPress={() => setCreating('invoice')} />
          <Button secondary label="New client" onPress={() => setCreating('client')} />
        </Card>
        <Text style={ui.heading}>Contractor payouts owed</Text>
        <Text style={ui.muted}>Unpaid contractor payouts for customer-paid invoices. Tap a contractor to review individual payouts.</Text>
        {contractorPayouts.length ? contractorPayouts.map(({ contractor, amountCents }) =>
          <RecordRow key={contractor.id} title={contractor.name} detail={contractor.status === 'inactive' ? 'Inactive contractor' : 'Contractor'}
            status="Amount owed" amount={money(amountCents)} onPress={() => open({ kind: 'contractor', id: contractor.id })} />
        ) : <Text style={ui.muted}>No contractors to display.</Text>}</View>}
      renderSectionHeader={({ section: group }) => <Text style={[ui.heading, { marginTop: 16 }]}>{group.title}</Text>}
      renderSectionFooter={({ section: group }) => !group.data.length ? <Text style={ui.muted}>No {group.title.toLowerCase()}.</Text> : null}
      renderItem={({ item }) => <RecordRow title={invoiceTitle(item)} detail={`${clientName(snapshot?.clients || [], accountId(item))} · ${item.serviceAddress || snapshot?.clients.find(client => client.id === accountId(item))?.address || 'No address'}`} status={item.status} amount={money(item.amountCents)} onPress={() => open({ kind: 'invoice', id: item.id })} />}
      /> : section === 'account' ? <ScrollView contentContainerStyle={ui.content}>
        <Card title="Account">{props.settings}<Button secondary label="Sign out" disabled={props.operationBusy} onPress={props.signOut} /></Card>
      </ScrollView> : <FlatList data={rows} keyExtractor={item => item.id} automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" contentInsetAdjustmentBehavior="automatic" contentContainerStyle={ui.content} keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void refresh(); }} />}
        ListHeaderComponent={<View style={{ gap: 12, marginBottom: 16 }}>
          <Button secondary label={`New ${kindForSection(section) === 'maintenance' || kindForSection(section) === 'labor' ? 'contract' : kindForSection(section)}`}
            disabled={!snapshot || refreshing} onPress={() => setCreating(kindForSection(section))} />
          <Field label={`Search ${title.toLowerCase()}`} value={search} onChangeText={setSearch} />
          <Choose label="Status filter" value={status} options={[{ value: '', label: 'All statuses' }, ...[...new Set((snapshot ? sectionRows(snapshot, section, '') : []).map(row => row.status))].map(value => ({ value, label: value }))]} onChange={setStatus} />
          {['invoices', 'maintenance', 'labor'].includes(section) ? <Choose label="Client filter" value={params.client || ''} options={[{ value: '', label: 'All clients' }, ...(snapshot?.clients || []).map(client => ({ value: client.id, label: client.name }))]} onChange={value => router.setParams({ client: value })} /> : null}
        </View>}
        ListEmptyComponent={<Text style={ui.muted}>{refreshing ? 'Loading records...' : !snapshot ? 'Records unavailable. Retry loading.' : 'No matching records.'}</Text>}
        renderItem={({ item }) => <RecordRow {...item} onPress={() => open({ id: item.id, kind: item.kind })} />} />}
    </View>
    <Modal visible={Boolean(selection || creating)} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => { if (!props.locked && !preventClose) close(); }}>
      <SafeAreaView style={props.locked ? { display: 'none' } : { flex: 1, backgroundColor: '#f5f6f8' }}
        pointerEvents={props.locked ? 'none' : 'auto'} accessibilityElementsHidden={props.locked}
        importantForAccessibility={props.locked ? 'no-hide-descendants' : 'auto'}>
        <View style={[ui.row, { padding: 20 }]}><Text style={[ui.heading, ui.flex]}>{creating ? `New ${creating}` : 'Record details'}</Text><Button secondary label="Close" disabled={preventClose} onPress={close} /></View>
        {snapshot ? <RecordSheet key={creating ? `new-${creating}` : `${selection?.kind}-${selection?.id}`} {...props} snapshot={snapshot} selection={selection} creating={creating} close={close} onBusyChange={setSheetBusy}
          viewInvoices={client => { close(); navigate('invoices', client); }} /> : <View style={ui.content}><Text style={ui.muted}>Load records before editing.</Text></View>}
      </SafeAreaView>
      {props.locked ? props.lockScreen : null}
    </Modal>
  </SafeAreaView>;
}
function RecordSheet({ selection, creating, close, onBusyChange, viewInvoices, snapshot, ...props }: Props & {
  snapshot: Snapshot; selection: Selection | null; creating: RecordKind | null; close: () => void;
  onBusyChange: (busy: boolean) => void; viewInvoices: (client: string) => void;
}) {
  const [editing, setEditing] = useState(Boolean(creating));
  const [login, setLogin] = useState(false);
  const [localBusy, setBusy] = useState(false);
  const busy = localBusy || props.operationBusy;
  const running = useRef(false);
  const [error, setError] = useState('');
  const [mergeSource, setMergeSource] = useState('');
  const kind = creating || selection?.kind;
  const client = snapshot.clients.find(item => kind === 'client' && item.id === selection?.id);
  const invoice = snapshot.invoices.find(item => kind === 'invoice' && item.id === selection?.id);
  const contract = snapshot.contracts.find(item => (kind === 'maintenance' || kind === 'labor') && item.id === selection?.id);
  const contractor = snapshot.contractors.find(item => kind === 'contractor' && item.id === selection?.id);
  const record = client || invoice || contract || contractor;
  function saved() { setEditing(false); setLogin(false); if (creating) close(); void props.refresh(); }
  async function run(operation: () => Promise<unknown>) {
    if (running.current) return;
    running.current = true; setBusy(true); onBusyChange(true); setError('');
    try { await operation(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'The action failed. Try again.'); }
    finally { running.current = false; setBusy(false); onBusyChange(false); }
  }
  function confirm(label: string, message: string, path: string, method: 'DELETE' | 'PATCH' | 'POST', body?: unknown, remove = false) {
    Alert.alert(label, message, [{ text: 'Cancel', style: 'cancel' }, { text: label, style: remove ? 'destructive' : 'default', onPress: () => { void run(async () => {
      await props.request(path, { method, ...(body === undefined ? {} : { body }) });
      if (remove) close();
      await props.refresh();
    }); } }]);
  }
  async function upload(contract: Contract) {
    const result = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true });
    if (result.canceled) return;
    const file = result.assets[0];
    if (!file) throw new Error('No PDF was selected.');
    try {
      if ((file.size || 0) > 10 * 1024 * 1024) throw new Error('Choose a PDF smaller than 10 MB.');
      await props.uploadDocument(`/api/contracts/${encodeURIComponent(contract.id)}/attachments?filename=${encodeURIComponent(file.name)}`, file.uri);
      await props.refresh();
    } finally { await FileSystem.deleteAsync(file.uri, { idempotent: true }); }
  }
  if (!creating && !record) return <View style={ui.content}><Text style={ui.error}>This record is no longer available.</Text></View>;
  const formProps = { request: props.request, onSaved: saved, onBusyChange: (value: boolean) => { setBusy(value); onBusyChange(value); } };
  return <ScrollView automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" contentContainerStyle={ui.content}>
    {props.error ? <Card><Text style={ui.error} accessibilityRole="alert">{props.error}</Text><Text style={ui.muted}>These records may be out of date.</Text><Button label="Reload records" secondary disabled={busy} onPress={() => { void props.refresh(); }} /></Card> : null}
    {editing || login ? <View style={{ gap: 16 }} pointerEvents={busy ? 'none' : 'auto'}>
      {login && client ? <ClientLoginEditor {...formProps} client={client} /> : kind === 'client' ? <ClientEditor {...formProps} client={client} />
        : kind === 'invoice' ? <InvoiceEditor {...formProps} invoice={invoice} snapshot={snapshot} locked={props.locked} />
        : kind === 'contractor' ? <ContractorEditor {...formProps} contractor={contractor} />
        : kind === 'maintenance' || kind === 'labor' ? <ContractEditor {...formProps} contract={contract} kind={kind} snapshot={snapshot} /> : null}
      {!creating ? <Button label="Cancel editing" secondary disabled={busy} onPress={() => { setEditing(false); setLogin(false); }} /> : null}
    </View> : <>
      <Pending busy={busy} error={error} />
      {client ? <>
        <Card title={client.name}><Text selectable style={ui.text}>{client.address}</Text><Text style={ui.muted}>{client.status} · {client.clientLoginEmail || 'No client login'}</Text></Card>
        <Text style={ui.heading} accessibilityRole="header">Business accounts</Text>
        {(client.businesses || []).map((business, index) => <Card key={business.id || index} title={business.name}><Text style={ui.text}>{business.address}</Text></Card>)}
        {!client.businesses?.length ? <Text style={ui.muted}>No business accounts.</Text> : null}
        <Text style={ui.heading} accessibilityRole="header">Service addresses</Text>
        {(client.serviceAddresses || []).map((address, index) => <Card key={index}><Text selectable style={ui.text}>{address}</Text></Card>)}
        {!client.serviceAddresses?.length ? <Text style={ui.muted}>No additional service addresses.</Text> : null}
        <Button label="View invoices" disabled={busy} onPress={() => viewInvoices(client.id)} />
        <Button label="Edit client" secondary disabled={busy} onPress={() => setEditing(true)} />
        <Button label={client.clientLoginEnabled ? 'Edit client login' : 'Set client login'} secondary disabled={busy} onPress={() => setLogin(true)} />
        <Card title="Merge another client as a business">
          <Text style={ui.muted}>Moves the source account&apos;s invoices and contracts to this client and removes the source account. This cannot be undone.</Text>
          <Choose label="Source client" value={mergeSource} options={[{ value: '', label: 'Select a different client' }, ...snapshot.clients.filter(item => item.id !== client.id).map(item => ({ value: item.id, label: item.name }))]} onChange={setMergeSource} />
          <Button label="Merge into this client" danger disabled={busy || !mergeSource} onPress={() => confirm('Merge clients', 'Move all source records into this account? This cannot be undone.', `/api/clients/${encodeURIComponent(client.id)}/merge-business`, 'POST', { sourceClientId: mergeSource })} />
        </Card>
        <Button label="Remove client" danger disabled={busy} onPress={() => confirm('Remove client', 'Only clients without invoices or contracts can be removed.', `/api/clients/${encodeURIComponent(client.id)}`, 'DELETE', undefined, true)} />
      </> : null}
      {invoice ? <>
        <Card title={invoiceTitle(invoice)}>
          <Text style={ui.title}>{money(invoice.amountCents)}</Text><Text style={ui.text}>{clientName(snapshot.clients, accountId(invoice))}</Text>
          {invoice.serviceAddress ? <Text selectable style={ui.muted}>{invoice.serviceAddress}</Text> : null}<Text style={ui.muted}>{invoice.status} · {invoice.issueDate}</Text>
          {(invoice.lineItems || []).map((item, index) => <Text key={index} style={ui.text}>{item.description} · {item.quantity} × {money(item.unitPriceCents)}</Text>)}
        </Card>
        <JobHoursLog invoice={invoice} request={props.request} locked={props.locked} onBusyChange={onBusyChange} />
        {invoiceEditable(invoice) ? <Button label={invoice.status === 'ongoing' ? 'Edit job / finalize as invoice' : 'Edit invoice'} disabled={busy} onPress={() => setEditing(true)} /> : null}
        {invoice.status !== 'ongoing' && invoice.status !== 'void' ? <Button label={invoice.status === 'paid' ? 'Unmark paid' : 'Mark paid'} secondary disabled={busy} onPress={() => confirm(invoice.status === 'paid' ? 'Unmark paid' : 'Mark paid', 'This changes the invoice record only. It does not charge or refund a customer.', `/api/invoices/${encodeURIComponent(invoice.id)}`, 'PATCH', { status: invoice.status === 'paid' ? 'sent' : 'paid' })} /> : null}
        {invoice.status !== 'ongoing' ? <View style={{ gap: 12 }} pointerEvents={localBusy ? 'none' : 'auto'}>{props.invoiceActions(invoice)}</View> : null}
        {invoiceEditable(invoice) ? <Button label={invoice.status === 'ongoing' ? 'Remove ongoing job' : 'Remove invoice'} danger disabled={busy} onPress={() => confirm('Remove invoice or job', 'Permanently remove this record? Existing payment safeguards still apply.', `/api/invoices/${encodeURIComponent(invoice.id)}`, 'DELETE', undefined, true)} /> : null}
      </> : null}
      {contract ? <>
        <Card title={contract.title || contract.contractNumber}>
          <Text style={ui.text}>{clientName(snapshot.clients, accountId(contract))}</Text><Text style={ui.muted}>{contract.status} · {contract.contractNumber}</Text><Text selectable style={ui.text}>{contract.serviceAddress}</Text>
          {contractKind(contract) === 'maintenance' ? <>
            <Text style={ui.text}>{contract.packageType} · {contract.packageLevel || 'custom'} · {contract.billingCycle}</Text>
            <Text style={ui.heading}>{contract.maintenanceSummary?.remainingHours ?? 0} retainer hours remaining</Text>
            <Text style={ui.text}>{contract.paymentStatus || 'Unpaid'} · Next due {contract.nextPaymentDueAt?.slice(0, 10) || 'Not set'}</Text>
            <Text style={ui.muted}>Autopay {contract.autopayEnabled ? 'enabled' : 'disabled'}</Text>
          </> : <>
            <Text style={ui.text}>{contract.scope}</Text>
            <Text style={ui.text}>{contract.laborPricingModel === 'fixed' ? `Quoted ${money(contract.laborFixedAmountCents || 0)} · ${money(contract.laborSummary?.remainingAmountCents || 0)} remaining` : `${contract.laborSummary?.actualHours || 0} / ${contract.laborSummary?.estimatedHours || 0} estimated hours`}</Text>
            <Text style={ui.muted}>{money(contract.laborSummary?.invoicedAmountCents || 0)} invoiced</Text>
          </>}
        </Card>
        <Button label="Edit contract" secondary disabled={busy} onPress={() => setEditing(true)} />
        <Button label="View / share contract PDF" disabled={busy} onPress={() => { void run(() => props.shareDocument(`/api/contracts/${encodeURIComponent(contract.id)}/pdf`, contractPdfDownloadName(contract.contractNumber))); }} />
        {contract.status === 'draft' ? <Button label="Activate contract" secondary disabled={busy} onPress={() => confirm('Activate contract', 'Activate this agreement?', `/api/contracts/${encodeURIComponent(contract.id)}`, 'PATCH', { status: 'active' })} /> : null}
        {contractKind(contract) === 'maintenance' && contract.status === 'active' ? <>
          <Button label="Cancel contract" secondary disabled={busy} onPress={() => confirm('Cancel contract', 'Cancel the maintenance agreement? This does not cancel a Stripe subscription.', `/api/contracts/${encodeURIComponent(contract.id)}`, 'PATCH', { status: 'cancelled' })} />
          {!contract.autopayEnabled && (contract.paymentStatus !== 'Paid' || contract.lastPaymentSource === 'manual') ? <Button label={contract.paymentStatus === 'Paid' ? 'Mark current cycle unpaid' : 'Record current cycle payment'} disabled={busy} onPress={() => confirm('Update manual payment', 'Record or undo a payment already made outside Stripe. This does not charge or refund a card.', `/api/contracts/${encodeURIComponent(contract.id)}/${contract.paymentStatus === 'Paid' ? 'undo-manual-payment' : 'record-payment'}`, 'POST')} /> : null}
        </> : null}
        <Card title="Contract documents">
          <Button label="Share signing link" disabled={busy} onPress={() => { void run(async () => {
            const result = await props.request<{ signingUrl: string }>(`/api/contracts/${encodeURIComponent(contract.id)}/signature-request`, { method: 'POST', body: {} });
            const url = new URL(result.signingUrl);
            if (url.protocol !== 'https:' || url.username || url.password) throw new Error('The server returned an invalid signing link.');
            await Share.share({ message: url.href }); await props.refresh();
          }); }} />
          <Button label="Upload signed PDF" secondary disabled={busy} onPress={() => { void run(() => upload(contract)); }} />
          {(contract.signedAttachments || []).map(attachment => <View key={attachment.id} style={{ gap: 8 }}>
            <Text style={ui.text}>{attachment.fileName}</Text><Text style={ui.muted}>{attachment.signedCopy ? 'Signed copy' : 'Uploaded document'} · {attachment.uploadedAt.slice(0, 10)}</Text>
            <Button label={`View ${attachment.fileName}`} secondary disabled={busy} onPress={() => { void run(() => props.shareDocument(`/api/contracts/${encodeURIComponent(contract.id)}/attachments/${encodeURIComponent(attachment.id)}`, attachment.fileName)); }} />
            <Button label="Remove document" danger disabled={busy} onPress={() => confirm('Remove document', 'Permanently remove this contract document?', `/api/contracts/${encodeURIComponent(contract.id)}/attachments/${encodeURIComponent(attachment.id)}`, 'DELETE')} />
          </View>)}
          {!contract.signedAttachments?.length ? <Text style={ui.muted}>No signed documents uploaded.</Text> : null}
        </Card>
        <Button label="Remove contract" danger disabled={busy} onPress={() => confirm('Remove contract', 'Permanently remove the contract and its documents? Active autopay must be resolved first.', `/api/contracts/${encodeURIComponent(contract.id)}`, 'DELETE', undefined, true)} />
      </> : null}
      {contractor ? <ContractorDetail contractor={contractor} snapshot={snapshot} busy={busy} edit={() => setEditing(true)} request={props.request} run={run} refresh={props.refresh}
        remove={() => confirm('Remove contractor', 'Contractors with recorded hours cannot be removed. Set inactive instead.', `/api/contractors/${encodeURIComponent(contractor.id)}`, 'DELETE', undefined, true)} /> : null}
    </>}
  </ScrollView>;
}
function JobHoursLog({ invoice, request, locked, onBusyChange }: { invoice: Invoice; request: AdminRequest; locked: boolean; onBusyChange: (busy: boolean) => void }) {
  const [entries, setEntries] = useState<JobHoursLogEntry[] | null>(null);
  const [dates, setDates] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const saving = useRef(false);
  const load = useEffectEvent(() => request<{ entries: JobHoursLogEntry[] }>(`/api/invoices/${encodeURIComponent(invoice.id)}/work-log`));
  useEffect(() => {
    if (locked) return;
    let active = true;
    void load().then(result => {
      if (!active) return;
      setEntries(result.entries);
      setDates(Object.fromEntries(result.entries.map(entry => [entry.id, entry.date])));
      setError('');
    }, failure => {
      if (active) setError(failure instanceof Error ? failure.message : 'Unable to load the work log.');
    });
    return () => { active = false; };
  }, [invoice.id, locked, retry]);
  async function saveDate(entry: JobHoursLogEntry) {
    if (saving.current) return;
    saving.current = true; setBusy(true); onBusyChange(true); setError('');
    try {
      const date = validateDate(dates[entry.id] || '');
      const result = await request<{ entry: JobHoursLogEntry }>(`/api/invoices/${encodeURIComponent(invoice.id)}/work-log/${encodeURIComponent(entry.id)}`, { method: 'PATCH', body: { date } });
      setEntries(current => current?.map(item => item.id === entry.id ? result.entry : item) || null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to save the work date.');
    } finally { saving.current = false; setBusy(false); onBusyChange(false); }
  }
  if (!entries && !error) return <Card title="Admin work log"><Text style={ui.muted}>Loading work log...</Text></Card>;
  if (!error && !entries?.length && invoice.status !== 'ongoing') return null;
  return <Card title="Admin work log">
    <Text style={ui.muted}>Hours changes are recorded when saved. Negative values are corrections. Dates can be adjusted; the log does not affect billing.</Text>
    {entries?.map(entry => <View key={entry.id} style={{ gap: 8 }}>
      {entry.changes.map(change => <Text key={change.contractorId} style={ui.text}>{change.contractorName}: {change.changeHours > 0 ? '+' : ''}{change.changeHours} hours</Text>)}
      <Field label="Work date (YYYY-MM-DD)" value={dates[entry.id] || ''} onChangeText={value => setDates(current => ({ ...current, [entry.id]: value }))} />
      <Button secondary small label="Save work date" disabled={busy || dates[entry.id] === entry.date} onPress={() => { void saveDate(entry); }} />
    </View>)}
    {entries && !entries.length ? <Text style={ui.muted}>No hours changes recorded yet. Older changes are not available.</Text> : null}
    {error ? <><Text style={ui.error} accessibilityRole="alert">{error}</Text>{!entries ? <Button secondary label="Retry work log" onPress={() => { setError(''); setRetry(value => value + 1); }} /> : null}</> : null}
  </Card>;
}
function ContractorDetail({ contractor, snapshot, busy, edit, remove, request, run, refresh }: {
  contractor: Contractor; snapshot: Snapshot; busy: boolean; edit: () => void; remove: () => void;
  request: AdminRequest; run: (operation: () => Promise<unknown>) => Promise<void>; refresh: () => Promise<void>;
}) {
  const [year, setYear] = useState(contractor.isOwner ? localDate().slice(0, 4) : 'all');
  const [period, setPeriod] = useState('year');
  const [month, setMonth] = useState('1');
  const [quarter, setQuarter] = useState('1');
  const allPayments = snapshot.payments.filter(item => item.contractorId === contractor.id);
  const allOwnerHours = snapshot.ownerHours.filter(item => item.contractorId === contractor.id);
  const inPeriod = (date: string) => (year === 'all' || date.slice(0, 4) === year) && (period === 'year' || (period === 'month' ? Number(date.slice(5, 7)) === Number(month) : Math.ceil(Number(date.slice(5, 7)) / 3) === Number(quarter)));
  const payments = allPayments.filter(item => inPeriod(paymentDate(item, snapshot.invoices)));
  const hours = allOwnerHours.filter(item => inPeriod(item.date));
  const amounts = contractor.isOwner ? hours.map(item => ({ hours: item.hours, amount: Math.round(item.hours * item.hourlyRateCents), paid: item.invoiceStatus === 'paid' }))
    : payments.map(item => ({ hours: item.hours, amount: item.amountCents, paid: item.status === 'paid' }));
  const years = [...new Set([localDate().slice(0, 4), ...allPayments.map(item => paymentDate(item, snapshot.invoices).slice(0, 4)), ...allOwnerHours.map(item => item.date.slice(0, 4))])].filter(Boolean).sort().reverse();
  return <>
    <Card title={contractor.name}><Text style={ui.text}>{contractor.isOwner ? 'Owner' : 'Contractor'} · {contractor.status}</Text><Text style={ui.text}>{money(contractor.hourlyRateCents)}/hr base rate</Text><Button label="Edit contractor" secondary disabled={busy} onPress={edit} /></Card>
    <Choose label="Tax year" value={year} options={[{ value: 'all', label: 'All years' }, ...years.map(value => ({ value, label: value }))]} onChange={setYear} />
    <Choose label="Reporting period" value={period} options={['year', 'quarter', 'month'].map(value => ({ value, label: value }))} onChange={setPeriod} />
    {period === 'month' ? <Choose label="Month" value={month} options={Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))} onChange={setMonth} /> : null}
    {period === 'quarter' ? <Choose label="Quarter" value={quarter} options={['1', '2', '3', '4'].map(value => ({ value, label: `Q${value}` }))} onChange={setQuarter} /> : null}
    <Card title="Invoice-based earnings">
      <Text style={ui.text}>{amounts.reduce((sum, item) => sum + item.hours, 0).toFixed(2)} hours</Text>
      <Text style={ui.text}>{contractor.isOwner ? 'Paid invoices' : 'Paid payouts'}: {money(amounts.filter(item => item.paid).reduce((sum, item) => sum + item.amount, 0))}</Text>
      <Text style={ui.text}>{contractor.isOwner ? 'Unpaid invoices' : 'Unpaid payouts'}: {money(amounts.filter(item => !item.paid).reduce((sum, item) => sum + item.amount, 0))}</Text>
      <Text style={ui.muted}>{contractor.isOwner ? 'Owner earnings follow customer invoice status.' : 'Unpaid payouts include work on invoices the customer has not paid yet. Recording a payout does not send money.'}</Text>
    </Card>
    {(contractor.isOwner ? hours : payments).length === 0 ? <Text style={ui.muted}>No recorded activity in this period.</Text> : null}
    {contractor.isOwner ? hours.map(item => <Card key={item.id}><Text style={ui.text}>{item.date} · {item.hours} hours · {money(Math.round(item.hours * item.hourlyRateCents))}</Text></Card>) : payments.map(payment => <Card key={payment.id}>
      <Text style={ui.text}>{payment.invoiceNumber || 'Invoice'} · {paymentDate(payment, snapshot.invoices)}</Text>
      <Text style={ui.muted}>Customer invoice: {snapshot.invoices.find(invoice => invoice.id === payment.invoiceId)?.status || 'unavailable'}</Text>
      <Text style={ui.text}>{payment.hours} hours · {money(payment.amountCents)} · Contractor {payment.status === 'paid' ? 'paid' : 'unpaid'}</Text>
      <Button label={payment.status === 'paid' ? 'Mark contractor payout unpaid' : 'Mark contractor payout paid'} disabled={busy} onPress={() => { void run(async () => {
        await request(`/api/contractors/payments/${encodeURIComponent(payment.id)}`, { method: 'PATCH', body: { paid: payment.status !== 'paid' } }); await refresh();
      }); }} />
    </Card>)}
    {!contractor.isOwner ? <Button label="Remove contractor" danger disabled={busy} onPress={remove} /> : null}
  </>;
}
