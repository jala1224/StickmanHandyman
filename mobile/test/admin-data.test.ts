import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adminSections, contractorAmountsOwed, contractLabel, invoiceAddressState, localDate, matchingContracts, ongoingJobs, parseAmount, parseHours, parsePercent, paymentDate, sectionRows, serviceAddresses, unpaidInvoices, validateDate } from '../src/admin-data.ts';
import type { Contract, Invoice, Snapshot } from '../src/models.ts';

const invoice = (id: string, status = 'sent', amountCents = 10000): Invoice => ({
  id, accountId: 'client', invoiceNumber: status === 'ongoing' ? null : `INV-${id}`, jobName: 'Kitchen project',
  issueDate: '2026-11-10', status, amountCents, serviceAddress: '1 Home St',
});
const contract = (id: string, contractType?: 'maintenance' | 'labor'): Contract => ({
  id, accountId: 'client', contractNumber: `CON-${id}`, status: 'active', contractType,
  startDate: '2026-11-01', serviceAddress: '1 Home St',
});
const snapshot: Snapshot = {
  summary: { clients: 1, activeClients: 1, activeContracts: 2, openInvoices: 2 },
  clients: [{ id: 'client', name: 'Taylor', address: '1 Home St', status: 'active', businesses: [{ id: 'shop', name: 'Taylor Shop', address: '2 Shop St' }] }],
  invoices: [invoice('1'), invoice('2', 'ongoing'), invoice('3', 'paid'), invoice('4', 'void'), invoice('5', 'overdue'), invoice('6', 'sent', 0)],
  contracts: [contract('old'), contract('new', 'maintenance'), contract('labor', 'labor')],
  contractors: [{ id: 'owner', name: 'Owner', status: 'active', isOwner: true, hourlyRateCents: 8000 }],
  payments: [], ownerHours: [],
};
test('overview distinguishes unpaid invoices, ongoing jobs, paid and void records', () => {
  assert.deepEqual(unpaidInvoices(snapshot.invoices).map(item => item.id), ['1', '5']);
  assert.deepEqual(ongoingJobs(snapshot.invoices).map(item => item.id), ['2']);
  assert.equal(unpaidInvoices(snapshot.invoices).reduce((sum, item) => sum + item.amountCents, 0), 20000);
});
test('contractor amounts owed include only unpaid payouts on customer-paid invoices', () => {
  const contractors = [
    ...snapshot.contractors,
    { id: 'a', name: 'A', status: 'active', isOwner: false, hourlyRateCents: 5000 },
    { id: 'b', name: 'B', status: 'active', isOwner: false, hourlyRateCents: 5000 },
    { id: 'c', name: 'C', status: 'inactive', isOwner: false, hourlyRateCents: 5000 },
    { id: 'd', name: 'D', status: 'inactive', isOwner: false, hourlyRateCents: 5000 },
  ];
  const payment = (id: string, contractorId: string, invoiceId: string, status = 'unpaid', amountCents = 5000) =>
    ({ id, contractorId, invoiceId, status, amountCents, date: '2026-11-10', hours: 1 });
  const result = contractorAmountsOwed({ ...snapshot, contractors, payments: [
    payment('1', 'a', '3'), payment('2', 'a', '3', 'paid'), payment('3', 'a', '1'),
    payment('4', 'a', '2'), payment('5', 'a', '4'), payment('6', 'a', 'missing'),
    payment('7', 'c', '3', 'unpaid', 2500), payment('8', 'owner', '3'),
  ] });
  assert.deepEqual(result.map(item => [item.contractor.id, item.amountCents]), [['a', 5000], ['b', 0], ['c', 2500], ['d', 0]]);
});
test('header navigation keeps Gallery, Account and Overview out of contractor lists', () => {
  assert.deepEqual(adminSections.map(section => section.id), ['overview', 'clients', 'invoices', 'maintenance', 'labor', 'contractors', 'gallery', 'account']);
  assert.equal(adminSections.find(section => section.id === 'account')?.label, 'Account');
  assert.deepEqual(sectionRows(snapshot, 'account', ''), []);
  assert.deepEqual(sectionRows(snapshot, 'overview', ''), []);
  assert.deepEqual(sectionRows(snapshot, 'gallery', ''), []);
});
test('invoice contract labels show contract type and package rather than contract numbers', () => {
  assert.equal(contractLabel({ ...contract('1'), packageType: 'single_home', packageLevel: 'pro' }), 'Maintenance · Single Home · Pro');
  assert.equal(contractLabel({ ...contract('2'), packageType: 'portfolio', packageLevel: 'premium' }), 'Maintenance · Portfolio · Premium');
  assert.equal(contractLabel({ ...contract('3'), packageType: 'custom', packageCoverageType: 'portfolio' }), 'Maintenance · Portfolio · Custom');
  assert.equal(contractLabel({ ...contract('4', 'labor'), title: 'Kitchen remodel' }), 'Labor contract · Kitchen remodel');
  assert.equal(contractLabel(contract('5', 'labor')), 'Labor contract');
  assert.equal(contractLabel(contract('6')).includes('CON-'), false);
});
test('all record lists produce actionable typed rows and preserve ongoing jobs', () => {
  assert.equal(sectionRows(snapshot, 'invoices', '').length, 6);
  assert.equal(sectionRows(snapshot, 'invoices', 'kitchen')[0].kind, 'invoice');
  assert.equal(sectionRows(snapshot, 'invoices', '', 'other').length, 0);
  assert.deepEqual(sectionRows(snapshot, 'invoices', '', 'client', 'ongoing').map(row => row.id), ['2']);
  assert.deepEqual(sectionRows(snapshot, 'maintenance', '').map(row => row.id), ['old', 'new']);
  assert.deepEqual(sectionRows(snapshot, 'labor', '').map(row => row.id), ['labor']);
  assert.equal(sectionRows(snapshot, 'clients', 'Taylor Shop')[0].kind, 'client');
  assert.equal(sectionRows(snapshot, 'contractors', 'owner')[0].kind, 'contractor');
});
test('service and business addresses are deduplicated and contract eligibility is date/address scoped', () => {
  assert.deepEqual(serviceAddresses({ ...snapshot.clients[0], serviceAddresses: ['1 Home St', '3 Rental St'] }), ['1 Home St', '3 Rental St', '2 Shop St']);
  assert.equal(matchingContracts(snapshot.contracts, 'client', ' 1 home st ', '2026-11-10').length, 3);
  assert.equal(matchingContracts(snapshot.contracts, 'other', '1 Home St', '2026-11-10').length, 0);
  assert.equal(matchingContracts(snapshot.contracts, 'client', '1 Home St', '2026-10-10').length, 0);
  assert.equal(matchingContracts([{ ...contract('portfolio'), packageType: 'portfolio' }], 'client', '3 Rental St', '2026-11-10').length, 1);
  assert.equal(matchingContracts([{ ...contract('inactive'), status: 'cancelled' }], 'client', '1 Home St', '2026-11-10').length, 0);
});
test('invoice address selection omits a new single address but preserves existing and alternate addresses', () => {
  const single = { ...snapshot.clients[0], businesses: [], serviceAddresses: [' 1 home st '] };
  assert.deepEqual(serviceAddresses(single), ['1 Home St']);
  assert.deepEqual(invoiceAddressState(single, single.address), { showSelector: false, serviceAddress: '', effectiveAddress: '1 Home St' });
  assert.equal(matchingContracts(snapshot.contracts, single.id, invoiceAddressState(single, single.address).effectiveAddress, '2026-11-10').length, 3);
  const saved = { ...invoice('old'), serviceAddress: '1 Home St' };
  assert.deepEqual(invoiceAddressState(single, single.address, saved), { showSelector: false, serviceAddress: '1 Home St', effectiveAddress: '1 Home St' });
  assert.deepEqual(invoiceAddressState(single, '4 Former St', { ...saved, serviceAddress: '4 Former St' }), { showSelector: true, serviceAddress: '4 Former St', effectiveAddress: '4 Former St' });
  const multi = { ...single, serviceAddresses: ['3 Rental St'] };
  assert.deepEqual(invoiceAddressState(multi, '3 Rental St'), { showSelector: true, serviceAddress: '3 Rental St', effectiveAddress: '3 Rental St' });
  assert.equal(invoiceAddressState(snapshot.clients[0], '2 Shop St').showSelector, true);
  assert.equal(invoiceAddressState({ ...single, id: 'other' }, single.address, saved).serviceAddress, '');
});
test('form values enforce cents, quarter hours, percentage range and actual calendar dates', () => {
  assert.equal(parseAmount('12.34'), 1234);
  assert.equal(parseAmount('0'), 0);
  for (const value of ['-1', '1.234', 'NaN', '', 'Infinity', '1e3']) assert.throws(() => parseAmount(value));
  assert.equal(parseHours('1.25'), 1.25);
  assert.equal(parseHours('0', true), 0);
  for (const value of ['0', '-1', '.2', '', 'Infinity']) assert.throws(() => parseHours(value));
  assert.equal(parsePercent('12.5'), 12.5);
  for (const value of ['-1', '101', '', 'Infinity']) assert.throws(() => parsePercent(value));
  assert.equal(validateDate('2028-02-29'), '2028-02-29');
  for (const value of ['2026-02-29', '2026-13-01', '2026-04-31', '', 'tomorrow']) assert.throws(() => validateDate(value), /valid date/);
  assert.equal(localDate(new Date(2026, 10, 10, 23)), '2026-11-10');
});
test('payroll reports prefer invoice issue dates and match web fallback rules', () => {
  const payment = { id: 'payment', contractorId: 'contractor', invoiceId: '1', date: '2026-12-01', paidAt: '2027-01-02', hours: 1, amountCents: 5000, status: 'paid' };
  assert.equal(paymentDate(payment, snapshot.invoices), '2026-11-10');
  assert.equal(paymentDate(payment, []), '2027-01-02');
  assert.equal(paymentDate({ ...payment, status: 'unpaid' }, []), '2026-12-01');
});
