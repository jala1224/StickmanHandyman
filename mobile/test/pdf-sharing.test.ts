import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contractPdfDownloadName, invoicePdfDownloadName, pdfShareFilename } from '../src/admin-data.ts';

test('shared invoice and agreement filenames follow the website admin viewer', () => {
  assert.equal(pdfShareFilename(invoicePdfDownloadName(' INV-0014 ')), 'StickmanHandyman_0014.pdf');
  assert.equal(pdfShareFilename(invoicePdfDownloadName('INV_0014')), 'StickmanHandyman_INV_0014.pdf');
  assert.equal(pdfShareFilename(invoicePdfDownloadName(null)), 'StickmanHandyman_Invoice.pdf');
  assert.equal(pdfShareFilename(contractPdfDownloadName(' MC / 014 ')), 'StickmanHandyman_MC_014_Agreement.pdf');
});

test('shared PDF filename is a single safe path segment with a PDF extension', () => {
  assert.equal(pdfShareFilename('../Invoice 14.PDF'), '_Invoice_14.pdf');
  assert.equal(pdfShareFilename('Contract-14'), 'Contract-14.pdf');
  assert.equal(pdfShareFilename('...pdf'), 'Document.pdf');
});
