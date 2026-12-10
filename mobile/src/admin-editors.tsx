import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import type { RequestOptions } from './api';
import type { Client, Contract, Contractor, ContractorHours, Invoice, LineItem, Snapshot } from './models';
import { accountId, contractLabel, invoiceAddressState, localDate, matchingContracts, money, parseAmount, parseHours, parsePercent, serviceAddresses, validateDate } from './admin-data';
import { Button, Card, Choose, Field, Pending, Toggle, ui } from './admin-controls';
import { parseClientAddress, saveClientAddress, stateCodes } from './client-address';
import type { AddressParts } from './client-address';

export type AdminRequest = <Result>(path: string, options?: RequestOptions) => Promise<Result>;
type FormProps = { request: AdminRequest; onSaved: () => void; onBusyChange: (busy: boolean) => void };
function useSave({ request, onSaved, onBusyChange }: FormProps) {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(path: string, method: RequestOptions['method'], body: () => unknown) {
    if (running.current) return;
    running.current = true;
    setBusy(true); onBusyChange(true); setError('');
    try { await request(path, { method, body: body() }); onSaved(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to save. Your changes have not been dismissed.'); }
    finally { running.current = false; setBusy(false); onBusyChange(false); }
  }
  return { busy, error, save };
}
function AddressFields({ value, onChange, label = 'Street Address', prefix }: {
  value: AddressParts; onChange: (value: AddressParts) => void; label?: string; prefix: string;
}) {
  return <View style={{ gap: 12 }}>
    <Field label={label} accessibilityLabel={`${prefix} ${label}`} value={value.street} onChangeText={street => onChange({ ...value, street })} autoComplete="street-address" textContentType="streetAddressLine1" />
    <Field label="City" accessibilityLabel={`${prefix} City`} value={value.city} onChangeText={city => onChange({ ...value, city })} textContentType="addressCity" />
    <Choose label="State" accessibilityLabel={`${prefix} State`} value={value.state} options={[{ value: '', label: 'Select state' }, ...stateCodes.map(state => ({ value: state, label: state }))]} onChange={state => onChange({ ...value, state })} />
    <Field label="ZIP Code" accessibilityLabel={`${prefix} ZIP Code`} value={value.zip} onChangeText={zip => onChange({ ...value, zip })} autoComplete="postal-code" textContentType="postalCode" keyboardType="numbers-and-punctuation" maxLength={10} />
  </View>;
}
type AddressDraft = { parts: AddressParts; original: string };
const addressDraft = (value = ''): AddressDraft => ({ parts: parseClientAddress(value), original: value });
export function ClientEditor({ client, ...props }: FormProps & { client?: Client }) {
  const [name, setName] = useState(client?.name || '');
  const [address, setAddress] = useState(parseClientAddress(client?.address || ''));
  const [addresses, setAddresses] = useState<AddressDraft[]>((client?.serviceAddresses || []).map(addressDraft));
  const [businesses, setBusinesses] = useState((client?.businesses || []).map(business => ({
    id: business.id, name: business.name, ...addressDraft(business.address),
  })));
  const { busy, error, save } = useSave(props);
  return <>
    <Field label="Name" value={name} onChangeText={setName} autoComplete="name" textContentType="name" />
    <Card title="Client address"><AddressFields value={address} onChange={setAddress} prefix="Client" /></Card>
    <Text style={ui.heading}>Service addresses</Text>
    {addresses.map((entry, index) => <Card key={index} title={`Service address ${index + 1}`}>
      <AddressFields value={entry.parts} prefix={`Service address ${index + 1}`} label="Service Address" onChange={parts => setAddresses(addresses.map((item, i) => i === index ? { ...item, parts } : item))} />
      <Button secondary label="Remove service address" onPress={() => setAddresses(addresses.filter((_, i) => i !== index))} />
    </Card>)}
    <Button secondary disabled={busy} label="Add Service Address" onPress={() => setAddresses([...addresses, addressDraft()])} />
    <Text style={ui.heading}>Business accounts</Text>
    {businesses.map((business, index) => <Card key={business.id || index}>
      <Field label="Business Name" value={business.name} maxLength={160} onChangeText={value => setBusinesses(businesses.map((item, i) => i === index ? { ...item, name: value } : item))} />
      <AddressFields value={business.parts} prefix={`Business ${index + 1}`} onChange={parts => setBusinesses(businesses.map((item, i) => i === index ? { ...item, parts } : item))} />
      <Button secondary label="Remove business" onPress={() => setBusinesses(businesses.filter((_, i) => i !== index))} />
    </Card>)}
    <Button secondary disabled={busy || businesses.length >= 25} label="Add Business" onPress={() => setBusinesses([...businesses, { id: undefined, name: '', ...addressDraft() }])} />
    <Pending busy={busy} error={error} />
    <Button label="Save client" disabled={busy} onPress={() => { void save(client ? `/api/clients/${encodeURIComponent(client.id)}` : '/api/clients', client ? 'PUT' : 'POST', () => {
      if (!name.trim()) throw new Error('Client name is required.');
      return {
        name: name.trim(), address: saveClientAddress(address, client?.address, 'Client address'),
        serviceAddresses: addresses.map((entry, index) => saveClientAddress(entry.parts, entry.original, `Service address ${index + 1}`)),
        businesses: businesses.map((entry, index) => {
          if (!entry.name.trim()) throw new Error(`Business ${index + 1}: enter a business name.`);
          return { ...(entry.id ? { id: entry.id } : {}), name: entry.name.trim(), address: saveClientAddress(entry.parts, entry.original, `Business ${index + 1}`) };
        }),
      };
    }); }} />
  </>;
}
export function ClientLoginEditor({ client, ...props }: FormProps & { client: Client }) {
  const [email, setEmail] = useState(client.clientLoginEmail || '');
  const [password, setPassword] = useState('');
  const { busy, error, save } = useSave(props);
  return <>
    <Text style={ui.muted}>Changing the login updates access for this client. Leave the password blank to retain an existing password.</Text>
    <Field label="Client login email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" />
    <Field label={client.clientLoginEnabled ? 'New password (optional)' : 'Password'} value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" />
    <Pending busy={busy} error={error} />
    <Button label="Save client login" disabled={busy} onPress={() => { void save(`/api/clients/${encodeURIComponent(client.id)}/login`, 'PUT', () => {
      if (!email.trim() || ((!client.clientLoginEnabled || password) && password.length < 8)) throw new Error('Enter an email and a password of at least 8 characters.');
      return { email: email.trim(), ...(password ? { password } : {}) };
    }); }} />
  </>;
}
type HoursDraft = { contractorId: string; hours: string };
function HoursEditor({ entries, onChange, contractors, actions, title = 'Contractor hours' }: { entries: HoursDraft[]; onChange: (value: HoursDraft[]) => void; contractors: Contractor[]; actions?: ReactNode; title?: string }) {
  return <Card title={title}>
    <View style={ui.actions}>
      {contractors.filter(item => item.status === 'active').map(contractor => <Button key={contractor.id} small secondary label={`+ ${contractor.name}`}
        onPress={() => onChange([...entries, { contractorId: contractor.id, hours: '1' }])} />)}
      {actions}
    </View>
    {!contractors.some(item => item.status === 'active') ? <Text style={ui.muted}>No active contractors available.</Text> : null}
    {entries.map((entry, index) => <View key={index} style={{ gap: 10 }}>
      <Choose label="Contractor" value={entry.contractorId} options={contractors.filter(item => item.status === 'active' || entries.some(row => row.contractorId === item.id)).map(item => ({ label: item.name, value: item.id }))} onChange={value => onChange(entries.map((item, i) => i === index ? { ...item, contractorId: value } : item))} />
      <View style={ui.inputRow}><View style={ui.flex}>
        <Field label="Hours" keyboardType="decimal-pad" value={entry.hours} onChangeText={value => onChange(entries.map((item, i) => i === index ? { ...item, hours: value } : item))} />
      </View><Button small secondary label="Remove" onPress={() => onChange(entries.filter((_, i) => i !== index))} /></View>
    </View>)}
  </Card>;
}
function hoursPayload(entries: HoursDraft[]): ContractorHours[] {
  return entries.map(item => {
    if (!item.contractorId) throw new Error('Select a contractor for each hours row.');
    return { contractorId: item.contractorId, hours: parseHours(item.hours) };
  });
}
type ItemDraft = { type: LineItem['type']; description: string; quantity: string; amount: string };
export function InvoiceEditor({ invoice, snapshot, locked, ...props }: FormProps & { invoice?: Invoice; snapshot: Snapshot; locked: boolean }) {
  const [clientId, setClientId] = useState(invoice ? accountId(invoice) : '');
  const client = snapshot.clients.find(item => item.id === clientId);
  const [address, setAddress] = useState(invoice?.serviceAddress || client?.address || '');
  const [businessId, setBusinessId] = useState(invoice?.billingBusinessId || '');
  const [date, setDate] = useState(invoice?.issueDate || localDate());
  const [jobName, setJobName] = useState(invoice?.jobName || '');
  const [jobDescription, setJobDescription] = useState(invoice?.jobDescription || '');
  const [ongoing, setOngoing] = useState(invoice?.status === 'ongoing');
  const [contractId, setContractId] = useState(invoice?.contractId || '');
  const [hours, setHours] = useState<HoursDraft[]>((invoice?.contractorHours || []).map(item => ({ contractorId: item.contractorId, hours: String(item.hours) })));
  const [items, setItems] = useState<ItemDraft[]>((invoice?.lineItems || []).filter(item => item.type !== 'labor' || !Array.isArray(invoice?.contractorHours)).map(item => ({
    type: item.type, description: item.description,
    quantity: item.type === 'material' ? '1' : String(item.quantity),
    amount: ((item.type === 'material' ? Math.round(item.quantity * item.unitPriceCents) : item.unitPriceCents) / 100).toFixed(2),
  })));
  type Pricing = { amountCents: number; subtotalCents: number; includedHoursApplied?: number; contractPooledHoursEligible?: boolean };
  const [preview, setPreview] = useState<{ draft: string; pricing?: Pricing; error?: string } | null>(null);
  const { busy, error, save } = useSave(props);
  const addressState = invoiceAddressState(client, address, invoice);
  const contracts = matchingContracts(snapshot.contracts, clientId, addressState.effectiveAddress, date);
  function body(forPricing = false) {
    if (!clientId || !address.trim()) throw new Error('Select a client and enter a service address.');
    if (!forPricing && ongoing && !jobName.trim()) throw new Error('Ongoing jobs require a job name.');
    if (!ongoing && contracts.length > 1 && !contractId) throw new Error('Select the contract that applies to this invoice.');
    const contractorHours = hoursPayload(hours);
    const lineItems = items.map(item => {
      if (!item.description.trim()) throw new Error('Each line item needs a description.');
      return { type: item.type, description: item.description.trim(), quantity: parseHours(item.quantity), unitPriceCents: parseAmount(item.amount) };
    });
    const legacy = invoice && !Array.isArray(invoice.contractorHours) && !hours.length;
    return {
      accountId: clientId, billingBusinessId: businessId || null, issueDate: validateDate(date), serviceAddress: addressState.serviceAddress,
      ...(!forPricing && ongoing ? { jobName: jobName.trim(), jobDescription: jobDescription.trim() } : {}),
      isOngoing: ongoing, contractId: ongoing ? null : contractId || contracts[0]?.id || null,
      ...(legacy ? {} : { contractorHours }), lineItems,
    };
  }
  let pricingDraft: string | null = null;
  let pricingInputError = '';
  try { pricingDraft = JSON.stringify({ ...body(true), ...(invoice ? { invoiceId: invoice.id } : {}) }); }
  catch (failure) { pricingInputError = failure instanceof Error ? failure.message : 'Check the invoice fields to calculate its total.'; }
  const requestPricing = useEffectEvent((draft: string) => props.request<{ pricing: Pricing }>('/api/invoices/contract-pricing-preview', { method: 'POST', body: JSON.parse(draft) }));
  useEffect(() => {
    if (locked || !pricingDraft) return;
    let active = true;
    const timer = setTimeout(() => {
      void requestPricing(pricingDraft).then(({ pricing }) => {
        if (active) setPreview({ draft: pricingDraft, pricing });
      }, failure => {
        if (active) setPreview({ draft: pricingDraft, error: failure instanceof Error ? failure.message : 'Unable to calculate invoice pricing.' });
      });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [pricingDraft, locked]);
  const currentPreview = preview?.draft === pricingDraft ? preview : null;
  const pricing = currentPreview?.pricing;
  const checking = pricingDraft !== null && !currentPreview;
  const pricingError = pricingInputError || currentPreview?.error || '';
  function saveBody() {
    if (!pricing) throw new Error('Wait for a valid invoice total before saving.');
    return body();
  }
  return <>
    <Choose label="Client" value={clientId} options={[{ value: '', label: 'Select a client' }, ...snapshot.clients.map(item => ({ value: item.id, label: item.name }))]} onChange={value => { setClientId(value); setAddress((invoice && accountId(invoice) === value ? invoice.serviceAddress : '') || snapshot.clients.find(item => item.id === value)?.address || ''); setBusinessId(''); setContractId(''); }} />
    <Choose label="Bill to" disabled={!client} value={businessId} options={[{ value: '', label: client?.name || 'Select a client first' }, ...(client?.businesses || []).filter(item => item.id).map(item => ({ value: item.id!, label: item.name }))]} onChange={setBusinessId} />
    {addressState.showSelector ? <>
    <Choose label="Saved service addresses" disabled={!client} value={address} options={[...new Set([address, ...serviceAddresses(client)])].filter(Boolean).map(value => ({ value, label: value }))} onChange={value => { setAddress(value); setContractId(''); }} />
    <Field label="Service address" value={address} multiline onChangeText={value => { setAddress(value); setContractId(''); }} />
    </> : null}
    <Field label="Issue date (YYYY-MM-DD)" value={date} onChangeText={setDate} />
    {(!invoice || invoice.status === 'ongoing') ? <Toggle label="Ongoing job (not yet invoiced)" value={ongoing} onChange={setOngoing} /> : null}
    {ongoing ? <>
      <Field label="Job name" value={jobName} onChangeText={setJobName} />
      <Field label="Job description" value={jobDescription} onChangeText={setJobDescription} multiline />
    </> : null}
    {!ongoing && contracts.length ? <Choose label="Apply contract" value={contractId || (contracts.length === 1 ? contracts[0].id : '')} options={[...(contracts.length > 1 ? [{ value: '', label: 'Select a contract' }] : []), ...contracts.map(item => ({ value: item.id, label: contractLabel(item) }))]} onChange={setContractId} /> : null}
    <HoursEditor title="" entries={hours} onChange={setHours} contractors={snapshot.contractors} actions={<>
      <Button small secondary label="+ Materials" onPress={() => setItems([...items, { type: 'material', description: 'Materials', quantity: '1', amount: '0.00' }])} />
      <Button small secondary label="+ Other" onPress={() => setItems([...items, { type: 'package', description: '', quantity: '1', amount: '0.00' }])} />
    </>} />
    {items.map((item, index) => <Card key={index} title={item.type === 'labor' ? 'Existing labor' : item.type === 'material' ? 'Materials' : 'Other item'}>
      {item.type !== 'material' ? <>
        <Field label="Description" value={item.description} onChangeText={value => setItems(items.map((entry, i) => i === index ? { ...entry, description: value } : entry))} />
        <Field label="Quantity" value={item.quantity} keyboardType="decimal-pad" onChangeText={value => setItems(items.map((entry, i) => i === index ? { ...entry, quantity: value } : entry))} />
      </> : null}
      <View style={ui.inputRow}><View style={ui.flex}>
        <Field label={item.type === 'material' ? 'Amount ($)' : 'Unit amount ($)'} value={item.amount} keyboardType="decimal-pad" onChangeText={value => setItems(items.map((entry, i) => i === index ? { ...entry, amount: value } : entry))} />
      </View><Button small secondary label="Remove" onPress={() => setItems(items.filter((_, i) => i !== index))} /></View>
    </Card>)}
    <Card title={`Total ${pricing ? money(pricing.amountCents) : '--'}`}>
      {pricing && pricing.subtotalCents > pricing.amountCents ? <Text style={ui.text}>Subtotal {money(pricing.subtotalCents)}</Text> : null}
      {pricing?.includedHoursApplied ? <Text style={ui.muted}>Included hours applied: {pricing.includedHoursApplied}</Text> : null}
      {pricing?.contractPooledHoursEligible === false ? <Text style={ui.muted}>Retainer hours unavailable until this billing cycle is paid.</Text> : null}
      {checking ? <Text style={ui.muted}>Updating total...</Text> : null}
      <Pending busy={checking} error={pricingError} />
    </Card>
    <Pending busy={busy} error={error} />
    <Button label={ongoing ? 'Save ongoing job' : invoice?.status === 'ongoing' ? 'Finalize as invoice' : 'Save invoice'} disabled={busy || checking || !pricing} onPress={() => { void save(invoice ? `/api/invoices/${encodeURIComponent(invoice.id)}` : '/api/invoices', invoice ? 'PATCH' : 'POST', saveBody); }} />
  </>;
}
export function ContractorEditor({ contractor, ...props }: FormProps & { contractor?: Contractor }) {
  const [name, setName] = useState(contractor?.name || '');
  const [rate, setRate] = useState(((contractor?.hourlyRateCents || 0) / 100).toFixed(2));
  const [status, setStatus] = useState(contractor?.status || 'active');
  const { busy, error, save } = useSave(props);
  return <>
    <Field label="Contractor name" value={name} onChangeText={setName} />
    <Field label="Base pay rate ($ per hour)" value={rate} onChangeText={setRate} keyboardType="decimal-pad" />
    <Choose label="Status" value={status} options={['active', 'inactive'].map(value => ({ label: value, value }))} onChange={setStatus} />
    <Text style={ui.muted}>Existing invoices retain their saved pay rates. Billing markup is calculated separately.</Text>
    <Pending busy={busy} error={error} />
    <Button label="Save contractor" disabled={busy} onPress={() => { void save(contractor ? `/api/contractors/${encodeURIComponent(contractor.id)}` : '/api/contractors', contractor ? 'PATCH' : 'POST', () => {
      if (!name.trim()) throw new Error('Contractor name is required.');
      return { name: name.trim(), hourlyRateCents: parseAmount(rate, 'Hourly rate'), status };
    }); }} />
  </>;
}
export function ContractEditor({ contract, kind, snapshot, ...props }: FormProps & { contract?: Contract; kind: 'maintenance' | 'labor'; snapshot: Snapshot }) {
  const [clientId, setClientId] = useState(contract ? accountId(contract) : snapshot.clients[0]?.id || '');
  const [address, setAddress] = useState(contract?.serviceAddress || snapshot.clients.find(item => item.id === clientId)?.address || '');
  const [startDate, setStartDate] = useState(contract?.startDate || localDate());
  const [title, setTitle] = useState(contract?.title || '');
  const [scope, setScope] = useState(contract?.scope || '');
  const [cycle, setCycle] = useState(contract?.billingCycle || 'monthly');
  const [packageType, setPackageType] = useState(contract?.packageType || 'single_home');
  const [coverage, setCoverage] = useState(contract?.packageCoverageType || 'single_home');
  const [level, setLevel] = useState(contract?.packageLevel || 'basic');
  const [monthlyCost, setMonthlyCost] = useState(((contract?.packageMonthlyCostCents || 0) / 100).toFixed(2));
  const [retainer, setRetainer] = useState(String(contract?.packageRetainerHours || 0));
  const [rollover, setRollover] = useState(String(contract?.packageRolloverHours || 0));
  const [discount, setDiscount] = useState(String(contract?.packageDiscountPercent || 0));
  const [benefits, setBenefits] = useState({
    packagePriorityScheduling: contract?.packagePriorityScheduling || false, packageAnnualInspection: contract?.packageAnnualInspection || false,
    packageQuarterlyInspection: contract?.packageQuarterlyInspection || false, packageOnCallService: contract?.packageOnCallService || false,
    packageTenantCoordination: contract?.packageTenantCoordination || false,
  });
  const [pricing, setPricing] = useState(contract?.laborPricingModel || 'fixed');
  const [fixed, setFixed] = useState(((contract?.laborFixedAmountCents || 0) / 100).toFixed(2));
  const [hours, setHours] = useState<HoursDraft[]>((contract?.laborEstimatedContractorHours || []).map(item => ({ contractorId: item.contractorId, hours: String(item.hours) })));
  const [materials, setMaterials] = useState(((contract?.laborEstimatedMaterialsItems?.[0]?.amountCents ?? contract?.laborEstimatedMaterialsCents ?? 0) / 100).toFixed(2));
  const [other, setOther] = useState((contract?.laborEstimatedOtherItems || []).map(item => ({ description: item.description, amount: (item.amountCents / 100).toFixed(2) })));
  const { busy, error, save } = useSave(props);
  const options = (values: string[]) => values.map(value => ({ value, label: value.replaceAll('_', ' ') }));
  return <>
    <Choose label="Client" value={clientId} options={snapshot.clients.map(item => ({ value: item.id, label: item.name }))} onChange={value => { setClientId(value); setAddress(snapshot.clients.find(item => item.id === value)?.address || ''); }} />
    <Field label="Service address" value={address} onChangeText={setAddress} multiline />
    <Field label="Start date (YYYY-MM-DD)" value={startDate} onChangeText={setStartDate} />
    {kind === 'maintenance' ? <>
      <Choose label="Billing cycle" value={cycle} options={options(['monthly', 'quarterly', 'annually'])} onChange={setCycle} />
      <Choose label="Package" value={packageType} options={options(['single_home', 'portfolio', 'custom'])} onChange={value => { if (value === 'single_home' || value === 'portfolio' || value === 'custom') setPackageType(value); }} />
      {packageType === 'custom' ? <>
        <Choose label="Coverage" value={coverage} options={options(['single_home', 'portfolio'])} onChange={value => { if (value === 'single_home' || value === 'portfolio') setCoverage(value); }} />
        <Field label="Monthly cost ($)" keyboardType="decimal-pad" value={monthlyCost} onChangeText={setMonthlyCost} />
        <Field label="Retainer hours" keyboardType="decimal-pad" value={retainer} onChangeText={setRetainer} />
        <Field label="Rollover cap (hours)" keyboardType="decimal-pad" value={rollover} onChangeText={setRollover} />
        <Field label="Labor discount (%)" keyboardType="decimal-pad" value={discount} onChangeText={setDiscount} />
        <Toggle label="Priority scheduling" value={benefits.packagePriorityScheduling} onChange={value => setBenefits({ ...benefits, packagePriorityScheduling: value })} />
        <Toggle label="Annual inspection" value={benefits.packageAnnualInspection} onChange={value => setBenefits({ ...benefits, packageAnnualInspection: value })} />
        <Toggle label="Quarterly inspection" value={benefits.packageQuarterlyInspection} onChange={value => setBenefits({ ...benefits, packageQuarterlyInspection: value })} />
        <Toggle label="On-call service" value={benefits.packageOnCallService} onChange={value => setBenefits({ ...benefits, packageOnCallService: value })} />
        <Toggle label="Tenant coordination" value={benefits.packageTenantCoordination} onChange={value => setBenefits({ ...benefits, packageTenantCoordination: value })} />
      </> : <Choose label="Package level" value={level} options={options(['basic', 'pro', 'premium'])} onChange={value => { if (value === 'basic' || value === 'pro' || value === 'premium') setLevel(value); }} />}
    </> : <>
      <Field label="Project title" value={title} onChangeText={setTitle} />
      <Field label="Scope of work" multiline value={scope} onChangeText={setScope} />
      <Choose label="Pricing model" value={pricing} options={options(['fixed', 'hourly_estimate'])} onChange={value => { if (value === 'fixed' || value === 'hourly_estimate') setPricing(value); }} />
      {pricing === 'fixed' ? <Field label="Quoted price ($)" keyboardType="decimal-pad" value={fixed} onChangeText={setFixed} /> : <>
        <HoursEditor entries={hours} onChange={setHours} contractors={snapshot.contractors} />
        <Field label="Estimated materials ($)" keyboardType="decimal-pad" value={materials} onChangeText={setMaterials} />
        {other.map((item, index) => <Card key={index}>
          <Field label="Other estimate description" value={item.description} onChangeText={value => setOther(other.map((entry, i) => i === index ? { ...entry, description: value } : entry))} />
          <Field label="Other estimate amount ($)" value={item.amount} keyboardType="decimal-pad" onChangeText={value => setOther(other.map((entry, i) => i === index ? { ...entry, amount: value } : entry))} />
          <Button secondary label="Remove estimate item" onPress={() => setOther(other.filter((_, i) => i !== index))} />
        </Card>)}
        <Button secondary label="Add estimate item" onPress={() => setOther([...other, { description: '', amount: '0.00' }])} />
      </>}
    </>}
    <Pending busy={busy} error={error} />
    <Button label="Save contract" disabled={busy} onPress={() => { void save(contract ? `/api/contracts/${encodeURIComponent(contract.id)}` : '/api/contracts', contract ? 'PATCH' : 'POST', () => {
      if (!clientId || !address.trim()) throw new Error('Client and service address are required.');
      const common = { clientId, contractType: kind, serviceAddress: address.trim(), startDate: validateDate(startDate) };
      if (kind === 'maintenance') return { ...common, billingCycle: cycle, packageType,
        ...(packageType === 'custom' ? { packageCoverageType: coverage, packageLevel: null, packageMonthlyCostCents: parseAmount(monthlyCost), packageRetainerHours: parseHours(retainer, true), packageRolloverHours: parseHours(rollover, true), packageDiscountPercent: parsePercent(discount), ...benefits } : { packageLevel: level }) };
      if (!title.trim() || !scope.trim()) throw new Error('Labor contracts need a title and scope.');
      if (pricing === 'hourly_estimate' && !hours.length) throw new Error('Add estimated contractor hours.');
      return { ...common, title: title.trim(), scope: scope.trim(), laborPricingModel: pricing,
        ...(pricing === 'fixed' ? { laborFixedAmountCents: parseAmount(fixed) } : {
          laborEstimatedContractorHours: hoursPayload(hours), laborEstimatedMaterialsItems: [{ amountCents: parseAmount(materials) }],
          laborEstimatedOtherItems: other.map(item => { if (!item.description.trim()) throw new Error('Estimate descriptions are required.'); return { description: item.description.trim(), amountCents: parseAmount(item.amount) }; }),
        }) };
    }); }} />
  </>;
}
