export type Session = { token: string; expiresAt: number; admin: { id: string; email: string }; origin: string };
export type Business = { id?: string; name: string; address: string };
export type Client = { id: string; name: string; address: string; status: string; createdAt?: string; serviceAddresses?: string[]; businesses?: Business[]; clientLoginEnabled?: boolean; clientLoginEmail?: string | null };
export type ContractorHours = { contractorId: string; hours: number; hourlyRateCents?: number };
export type JobHoursLogEntry = {
  id: string; date: string; recordedAt: string;
  changes: { contractorId: string; contractorName: string; previousHours: number; hours: number; changeHours: number }[];
};
export type LineItem = { type: 'labor' | 'material' | 'package'; description: string; quantity: number; unitPriceCents: number };
export type Invoice = {
  id: string; accountId: string; clientId?: string; invoiceNumber: string | null; issueDate: string;
  status: string; amountCents: number; subtotalCents?: number; discountCents?: number; serviceAddress: string | null;
  billingBusinessId?: string | null; billingEntityName?: string; jobName?: string; jobDescription?: string;
  contractId?: string | null; contractorHours?: ContractorHours[]; lineItems?: LineItem[]; createdAt?: string;
};
export type Attachment = { id: string; fileName: string; uploadedAt: string; signedCopy?: boolean; signatureRequests?: { status: string; signerName: string }[] };
export type Contract = {
  id: string; accountId: string; clientId?: string; contractNumber: string; contractType?: 'maintenance' | 'labor';
  status: string; title?: string | null; scope?: string; serviceAddress?: string; startDate?: string; createdAt?: string;
  billingCycle?: string; billingAmountCents?: number; nextPaymentDueAt?: string | null; paymentStatus?: string;
  autopayEnabled?: boolean; lastPaymentSource?: string | null; signedAttachments?: Attachment[];
  packageType?: 'single_home' | 'portfolio' | 'custom'; packageCoverageType?: 'single_home' | 'portfolio';
  packageLevel?: 'basic' | 'pro' | 'premium' | null; packageMonthlyCostCents?: number; packageRetainerHours?: number;
  packageRolloverHours?: number; packageDiscountPercent?: number; packagePriorityScheduling?: boolean;
  packageAnnualInspection?: boolean; packageQuarterlyInspection?: boolean; packageOnCallService?: boolean; packageTenantCoordination?: boolean;
  laborPricingModel?: 'fixed' | 'hourly_estimate'; laborFixedAmountCents?: number; laborEstimatedContractorHours?: ContractorHours[];
  laborEstimatedMaterialsCents?: number; laborEstimatedMaterialsItems?: { amountCents: number }[];
  laborEstimatedOtherItems?: { description: string; amountCents: number }[];
  maintenanceSummary?: { remainingHours: number };
  laborSummary?: { remainingAmountCents?: number; estimatedAmountCents?: number; estimatedHours?: number; actualHours?: number; remainingHours?: number; invoicedAmountCents?: number };
};
export type Contractor = { id: string; name: string; status: string; isOwner: boolean; hourlyRateCents: number };
export type ContractorPayment = { id: string; contractorId: string; invoiceId: string; invoiceNumber?: string; date: string; hours: number; amountCents: number; status: string; paidAt?: string; createdAt?: string };
export type OwnerHours = { id: string; contractorId: string; invoiceId: string; date: string; hours: number; hourlyRateCents: number; invoiceStatus: string };
export type ContractorRecords = { contractors: Contractor[]; payments: ContractorPayment[]; ownerHours: OwnerHours[] };
export type Summary = { clients: number; activeClients: number; openInvoices: number; activeContracts: number };
export type Snapshot = { summary: Summary; clients: Client[]; invoices: Invoice[]; contracts: Contract[]; contractors: Contractor[]; payments: ContractorPayment[]; ownerHours: OwnerHours[] };