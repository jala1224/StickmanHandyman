import type { Client, Contract, ContractorPayment, Invoice, Snapshot } from './models.ts';

export const adminSections = [
  { id: 'overview', label: 'Overview' }, { id: 'clients', label: 'Clients' }, { id: 'invoices', label: 'Invoices' },
  { id: 'maintenance', label: 'Maintenance contracts' }, { id: 'labor', label: 'Labor contracts' },
  { id: 'contractors', label: 'Contractors' }, { id: 'gallery', label: 'Gallery' }, { id: 'account', label: 'Account' },
] as const;
export type AdminSection = typeof adminSections[number]['id'];
export type RecordKind = 'client' | 'invoice' | 'maintenance' | 'labor' | 'contractor';
export type Selection = { kind: RecordKind; id: string };
export type AdminRow = Selection & { title: string; detail: string; status: string; amount: string };
// Match the admin website's download names in js/admin/invoices.js.
export function invoicePdfDownloadName(invoiceNumber: string | null) {
  const number = (invoiceNumber || 'Invoice').trim().replace(/^INV-/i, '').replace(/[^\w.-]+/g, '_');
  return `StickmanHandyman_${number || 'Invoice'}.pdf`;
}

export function contractPdfDownloadName(contractNumber: string) {
  const number = (contractNumber || 'Contract').trim().replace(/[^\w.-]+/g, '_');
  return `StickmanHandyman_${number || 'Contract'}_Agreement.pdf`;
}

export function pdfShareFilename(filename: string) {
  const stem = filename.trim().replace(/\.pdf$/i, '').replace(/[^\w.-]/g, '_').replace(/^\.+|\.+$/g, '');
  return `${stem || 'Document'}.pdf`;
}
export const money = (value: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value / 100);
export const localDate = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
export const accountId = (record: { accountId?: string; clientId?: string }) => record.accountId || record.clientId || '';
export const contractKind = (record: Contract) => record.contractType === 'labor' ? 'labor' : 'maintenance';
export function contractLabel(contract: Contract) {
  if (contractKind(contract) === 'labor') return `Labor contract${contract.title ? ` · ${contract.title}` : ''}`;
  const coverage = contract.packageType === 'portfolio' || (contract.packageType === 'custom' && contract.packageCoverageType === 'portfolio') ? 'Portfolio' : 'Single Home';
  const tier = contract.packageType === 'custom' ? 'Custom' : contract.packageLevel ? contract.packageLevel[0].toUpperCase() + contract.packageLevel.slice(1) : '';
  return ['Maintenance', coverage, tier].filter(Boolean).join(' · ');
}
export const invoiceTitle = (invoice: Invoice) => invoice.invoiceNumber || invoice.jobName || 'Ongoing job';
export const clientName = (clients: Client[], id: string) => clients.find(client => client.id === id)?.name || 'Client';
export const invoiceEditable = (invoice: Invoice) => !['paid', 'void'].includes(invoice.status);
export const unpaidInvoices = (invoices: Invoice[]) => invoices.filter(invoice => invoiceEditable(invoice) && invoice.status !== 'ongoing' && invoice.amountCents > 0);
export const ongoingJobs = (invoices: Invoice[]) => invoices.filter(invoice => invoice.status === 'ongoing');
export function contractorAmountsOwed(snapshot: Snapshot) {
  const paidInvoiceIds = new Set(snapshot.invoices.filter(invoice => invoice.status === 'paid').map(invoice => invoice.id));
  const totals = new Map<string, number>();
  for (const payment of snapshot.payments) {
    if (payment.status === 'unpaid' && paidInvoiceIds.has(payment.invoiceId)) {
      totals.set(payment.contractorId, (totals.get(payment.contractorId) || 0) + payment.amountCents);
    }
  }
  return snapshot.contractors.filter(contractor => !contractor.isOwner)
    .map(contractor => ({ contractor, amountCents: totals.get(contractor.id) || 0 }));
}
export function serviceAddresses(client?: Client) {
  const addresses: string[] = [];
  for (const raw of [client?.address, ...(client?.serviceAddresses || []), ...(client?.businesses || []).map(business => business.address)]) {
    const address = raw?.trim();
    if (address && !addresses.some(existing => existing.toLocaleLowerCase() === address.toLocaleLowerCase())) addresses.push(address);
  }
  return addresses;
}
export function invoiceAddressState(client: Client | undefined, address: string, invoice?: Invoice) {
  const addresses = serviceAddresses(client);
  const original = invoice && client && accountId(invoice) === client.id ? invoice.serviceAddress?.trim() || '' : '';
  const hasAdditionalSavedAddress = Boolean(original && !addresses.some(value => value.toLocaleLowerCase() === original.toLocaleLowerCase()));
  const showSelector = Boolean(client && (addresses.length > 1 || hasAdditionalSavedAddress || (!client.address?.trim() && addresses.length)));
  return {
    showSelector,
    serviceAddress: showSelector || original ? address.trim() : '',
    effectiveAddress: address.trim() || client?.address?.trim() || '',
  };
}
export function matchingContracts(contracts: Contract[], clientId: string, address: string, date: string) {
  const normalize = (value: string) => value.trim().toLocaleLowerCase();
  return contracts.filter(contract => contract.status === 'active' && accountId(contract) === clientId
    && String(contract.startDate || contract.createdAt || '').slice(0, 10) <= date
    && (normalize(contract.serviceAddress || '') === normalize(address)
      || (contractKind(contract) === 'maintenance' && (contract.packageType === 'portfolio' || (contract.packageType === 'custom' && contract.packageCoverageType === 'portfolio')))));
}
export function parseAmount(value: string, label = 'Amount') {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim())) throw new Error(`${label} must be a nonnegative amount with at most two decimal places.`);
  const cents = Math.round(Number(value) * 100);
  if (!Number.isSafeInteger(cents)) throw new Error(`${label} is too large.`);
  return cents;
}
export function parseHours(value: string, allowZero = false) {
  const hours = Number(value);
  if (!value.trim() || !Number.isFinite(hours) || hours < 0 || (!allowZero && hours === 0) || !Number.isInteger(hours * 4)) {
    throw new Error('Hours must be in quarter-hour increments.');
  }
  return hours;
}
export function parsePercent(value: string) {
  const percent = Number(value);
  if (!value.trim() || !Number.isFinite(percent) || percent < 0 || percent > 100) throw new Error('Discount must be between 0 and 100 percent.');
  return percent;
}
export function validateDate(value: string) {
  const date = new Date(`${value}T12:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error('Enter a valid date as YYYY-MM-DD.');
  }
  return value;
}
export function paymentDate(payment: ContractorPayment, invoices: Invoice[]) {
  const invoice = invoices.find(invoice => invoice.id === payment.invoiceId);
  return String(invoice
    ? invoice.issueDate || payment.date || payment.createdAt || ''
    : (payment.status === 'paid' ? payment.paidAt || payment.date : payment.date) || payment.createdAt || '').slice(0, 10);
}
export function sectionRows(snapshot: Snapshot, section: AdminSection, search: string, clientId = '', status = ''): AdminRow[] {
  if (section === 'overview' || section === 'account' || section === 'gallery') return [];
  const matches = (value: string) => value.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase());
  if (section === 'clients') return snapshot.clients.filter(client => (!status || client.status === status) && matches(`${client.name} ${client.address} ${(client.businesses || []).map(item => item.name).join(' ')}`))
    .map(client => ({ id: client.id, kind: 'client' as const, title: client.name, detail: client.address, status: client.status, amount: '' }));
  if (section === 'invoices') return [...snapshot.invoices].sort((a, b) => b.issueDate.localeCompare(a.issueDate)).filter(invoice => (!clientId || accountId(invoice) === clientId) && (!status || invoice.status === status) && matches(`${invoiceTitle(invoice)} ${clientName(snapshot.clients, accountId(invoice))} ${invoice.serviceAddress}`))
    .map(invoice => ({ id: invoice.id, kind: 'invoice' as const, title: invoiceTitle(invoice), detail: invoice.billingEntityName || clientName(snapshot.clients, accountId(invoice)), status: invoice.status, amount: money(invoice.amountCents) }));
  if (section === 'maintenance' || section === 'labor') return snapshot.contracts.filter(contract => contractKind(contract) === section && (!clientId || accountId(contract) === clientId) && (!status || contract.status === status) && matches(`${contract.contractNumber} ${contract.title || ''} ${clientName(snapshot.clients, accountId(contract))}`))
    .map(contract => ({ id: contract.id, kind: section, title: contract.title || contract.contractNumber, detail: `${contract.contractNumber} · ${clientName(snapshot.clients, accountId(contract))}`, status: contract.status, amount: section === 'maintenance' ? `${contract.maintenanceSummary?.remainingHours ?? 0} hours left` : money(contract.laborSummary?.remainingAmountCents ?? contract.laborFixedAmountCents ?? 0) }));
  return snapshot.contractors.filter(contractor => (!status || contractor.status === status) && matches(contractor.name))
    .map(contractor => ({ id: contractor.id, kind: 'contractor' as const, title: contractor.name, detail: contractor.isOwner ? 'Owner' : 'Contractor', status: contractor.status, amount: `${money(contractor.hourlyRateCents)}/hr` }));
}
