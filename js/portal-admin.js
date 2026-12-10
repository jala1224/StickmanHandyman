    const portal = window.StickmanPortal;
    portal.initTopnav();
    portal.populateStateSelects();
    initAdminInputViewport();

    let adminToken = portal.readAdminToken();
    let apiBase = portal.readApiBase();
    let allClients = [];
    let adminInvoices = [];
    let allContracts = [];
    let allContractors = [];
    let contractorPayments = [];
    let ownerHourEntries = [];
    let editingInvoiceId = null;
    let editingClientId = null;
    let editingClientLoginId = null;
    let editingContractId = null;
    let editingContractorId = null;
    let clientSortValue = 'name-asc';
    let invoiceFilterClientId = '';
    let invoiceSortValue = 'issueDate-desc';
    let contractFilterClientId = '';
    let contractFilterStatus = '';
    let contractSortValue = 'startDate-desc';
    let laborContractFilterClientId = '';
    let laborContractFilterStatus = '';
    let laborContractSortValue = 'startDate-desc';
    let galleryEditingProject = null;
    let galleryEditingPhotos = [];
    let galleryDraggingKey = null;
    let galleryDragPreview = null;
    let gallerySaving = false;
    let galleryEditorDirty = false;
    let galleryProjectCards = new Map();

    const $ = (id) => document.getElementById(id);
    const bindIfPresent = (id, eventName, handler) => $(id)?.addEventListener(eventName, handler);

    if (window.pdfjsLib) {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    }

    const pdfModalBackdrop = $('portal-pdf-modal-backdrop');
    const pdfModalCanvas = $('portal-pdf-modal-canvas');
    const pdfModalClose = $('portal-pdf-modal-close');
    const pdfModalDownload = $('portal-pdf-modal-download');
    const pdfModalPages = $('portal-pdf-modal-pages');
    const pdfModalPrevious = $('portal-pdf-modal-previous');
    const pdfModalNext = $('portal-pdf-modal-next');
    const pdfModalPageLabel = $('portal-pdf-modal-page-label');
    let pdfRenderTask = null;
    let viewedInvoiceId = null;
    let viewedInvoiceDocument = null;
    let viewedPdfFile = null;
    let viewedPdfPageNumber = 1;
    let viewedPdfPageCount = 0;
    let invoicePrintNumber = '';
    let pdfDownloadFileName = '';

    pdfModalClose.addEventListener('click', closePdfModal);
    pdfModalPrevious.addEventListener('click', () => {
        void renderPdfViewerPage(viewedPdfPageNumber - 1);
    });
    pdfModalNext.addEventListener('click', () => {
        void renderPdfViewerPage(viewedPdfPageNumber + 1);
    });
    pdfModalDownload.addEventListener('click', async () => {
        if (!viewedInvoiceId || !viewedInvoiceDocument) {
            return;
        }

        pdfModalDownload.disabled = true;
        try {
            const fileName = pdfDownloadFileName || invoicePdfDownloadName(invoicePrintNumber);
            const pdfData = viewedPdfFile ? null : await viewedInvoiceDocument.getData();
            const file = viewedPdfFile || new File([pdfData], fileName, { type: 'application/pdf' });
            const prefersShareSheet = window.matchMedia?.('(pointer: coarse)').matches;
            if (prefersShareSheet && navigator.canShare?.({ files: [file] })) {
                try {
                    // Files only: adding title/text/url makes iOS append a link to the site.
                    await navigator.share({ files: [file] });
                    return;
                } catch (shareError) {
                    if (shareError?.name === 'AbortError') return;
                }
            }
            const downloadUrl = URL.createObjectURL(file);
            const link = document.createElement('a');
            link.href = downloadUrl;
            link.download = pdfDownloadFileName || invoicePdfDownloadName(invoicePrintNumber);
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
        } catch (error) {
            console.error('Failed to download invoice PDF:', error);
            window.alert('Unable to download this invoice PDF. Please try again.');
        } finally {
            pdfModalDownload.disabled = false;
        }
    });
    pdfModalBackdrop.addEventListener('click', (event) => {
        if (event.target === pdfModalBackdrop) {
            closePdfModal();
        }
    });

    if (!adminToken || !apiBase) {
        window.location.replace('portal-login.html?reason=admin-session-required');
    }

    document.addEventListener('click', (event) => {
        const closeButton = event.target.closest?.('[data-close-modal]');
        if (closeButton) {
            closeModal(closeButton.dataset.closeModal);
            return;
        }
        if (event.target.closest?.('#contract-documents-close')) {
            closeModal('modal-contract-attachments');
            return;
        }
    });
    document.addEventListener('click', handleAdminActionClick);

    $('admin-refresh-btn').addEventListener('click', () => {
        apiBase = portal.readApiBase();
        loadAll();
    });

    void loadAll();

    $('admin-logout-btn').addEventListener('click', () => {
        portal.clearAdminSession();
        window.location.href = 'portal-login.html';
    });

    document.querySelectorAll('.admin-tab-btn').forEach((button) => {
        button.addEventListener('click', () => setAdminTab(button.dataset.tab));
    });

    function setAdminTab(tab) {
        const currentPanel = document.querySelector('.admin-tab-panel:not([hidden])');
        const nextPanel = $(`admin-tab-panel-${tab}`);
        const scrollPosition = window.scrollY;

        if (currentPanel && nextPanel && currentPanel !== nextPanel) {
            const retainedHeight = Math.max(currentPanel.getBoundingClientRect().height, nextPanel.getBoundingClientRect().height);
            nextPanel.style.minHeight = `${retainedHeight}px`;
        }

        document.querySelectorAll('.admin-tab-btn').forEach((button) => {
            button.classList.toggle('active', button.dataset.tab === tab);
        });
        ['clients', 'invoices', 'contracts', 'labor-contracts', 'contractors', 'gallery'].forEach((name) => {
            $(`admin-tab-panel-${name}`).hidden = name !== tab;
        });

        requestAnimationFrame(() => window.scrollTo(0, scrollPosition));
    }

    $('client-sort-select').addEventListener('change', () => {
        clientSortValue = $('client-sort-select').value;
        renderClientsTable();
    });

    $('invoice-filter-client-select').addEventListener('change', () => {
        invoiceFilterClientId = $('invoice-filter-client-select').value;
        renderInvoicesTable();
    });

    $('invoice-sort-select').addEventListener('change', () => {
        invoiceSortValue = $('invoice-sort-select').value;
        renderInvoicesTable();
    });

    $('contract-filter-client-select').addEventListener('change', () => {
        contractFilterClientId = $('contract-filter-client-select').value;
        renderContractsTable();
    });

    $('contract-filter-status-select').addEventListener('change', () => {
        contractFilterStatus = $('contract-filter-status-select').value;
        renderContractsTable();
    });

    $('contract-sort-select').addEventListener('change', () => {
        contractSortValue = $('contract-sort-select').value;
        renderContractsTable();
    });

    $('labor-contract-filter-client-select').addEventListener('change', () => {
        laborContractFilterClientId = $('labor-contract-filter-client-select').value;
        renderLaborContractsTable();
    });

    $('labor-contract-filter-status-select').addEventListener('change', () => {
        laborContractFilterStatus = $('labor-contract-filter-status-select').value;
        renderLaborContractsTable();
    });

    $('labor-contract-sort-select').addEventListener('change', () => {
        laborContractSortValue = $('labor-contract-sort-select').value;
        renderLaborContractsTable();
    });

    $('contractor-tax-year').addEventListener('change', renderContractors);
    $('contractor-tax-period').addEventListener('change', () => {
        updateContractorTaxPeriodVisibility();
        renderContractors();
    });
    $('contractor-tax-quarter').addEventListener('change', renderContractors);
    $('contractor-tax-month').addEventListener('change', renderContractors);

    $('new-client-btn').addEventListener('click', () => {
        editingClientId = null;
        $('form-new-client').reset();
        resetClientServiceAddressRows();
        resetClientBusinesses();
        populateClientMergeSourceSelect();
        $('client-modal-title').textContent = 'New Client';
        $('client-submit-button').textContent = 'Create Client';
        openModal('modal-new-client');
    });
    $('add-client-service-address-btn').addEventListener('click', () => addClientServiceAddressRow());
    bindIfPresent('add-client-business-btn', 'click', () => addClientBusinessRow());
    bindIfPresent('show-client-merge-button', 'click', () => {
        const section = $('client-merge-section');
        section.hidden = !section.hidden;
        $('show-client-merge-button').setAttribute('aria-expanded', String(!section.hidden));
        if (!section.hidden) $('client-merge-source-select').focus();
    });
    bindIfPresent('client-merge-source-select', 'change', () => {
        const mergeButton = $('merge-client-button');
        if (mergeButton) mergeButton.disabled = !$('client-merge-source-select').value;
    });
    bindIfPresent('merge-client-button', 'click', () => void mergeClientRecord());
    $('new-invoice-btn').addEventListener('click', () => {
        editingInvoiceId = null;
        $('form-new-invoice').reset();
        resetInvoiceItemRows();
        $('invoice-contractor-hours-container').innerHTML = '';
        populateInvoiceServiceAddressSelect('');
        setTodayInvoiceIssueDate();
        $('invoice-is-ongoing').disabled = false;
        $('invoice-job-name-wrapper').classList.add('hidden');
        $('invoice-submit-button').textContent = 'Create Invoice';
        $('invoice-modal-title').textContent = 'New Invoice';
        $('invoice-submit-button').textContent = 'Create Invoice';
        openModal('modal-new-invoice');
    });
    bindIfPresent('invoice-billing-business-select', 'change', () => {
        const clientId = $('invoice-client-select').value;
        const client = allClients.find((entry) => entry.id === clientId);
        const business = client?.businesses?.find((entry) => entry.id === $('invoice-billing-business-select').value);
        const preferredAddress = business?.address || client?.address;
        if (preferredAddress && Array.from($('invoice-service-address-select').options).some((option) => option.value === preferredAddress)) {
            $('invoice-service-address-select').value = preferredAddress;
        }
        updateInvoiceContractOptions(clientId);
    });
    $('new-contract-btn').addEventListener('click', () => openNewContractForm('maintenance'));
    $('new-labor-contract-btn').addEventListener('click', () => openNewContractForm('labor'));
    $('choose-contract-attachment-btn').addEventListener('click', () => $('contract-attachment-file').click());
    $('contract-attachment-file').addEventListener('change', () => {
        const file = $('contract-attachment-file').files?.[0];
        if (file && activeAttachmentContractId) void uploadContractAttachment();
    });
    $('contract-type').addEventListener('change', updateContractFormType);
    $('labor-pricing-model').addEventListener('change', updateLaborPricingFields);
    $('contract-client-select').addEventListener('change', () => {
        populateContractServiceAddressSelect($('contract-client-select').value);
    });
    $('contract-package-type').addEventListener('change', () => {
        const packageType = $('contract-package-type').value;
        const isCustom = packageType === 'custom';
        const hasStandardPackage = packageType === 'single_home' || packageType === 'portfolio';
        $('contract-package-level-wrapper').classList.toggle('hidden', !hasStandardPackage);
        $('contract-package-level').required = hasStandardPackage;
        $('contract-custom-package-fields').classList.toggle('hidden', !isCustom);
        $('contract-package-coverage-type').required = isCustom;
        $('form-new-contract').elements.namedItem('packageMonthlyCost').required = isCustom;
        $('form-new-contract').elements.namedItem('packageRetainerHours').required = isCustom;
        if (isCustom) {
            $('contract-package-level').value = '';
        } else if (hasStandardPackage && !$('contract-package-level').value) {
            $('contract-package-level').value = 'basic';
        }
    });
    $('new-contractor-btn').addEventListener('click', () => openNewContractorForm());
    $('gallery-project-photos').addEventListener('change', updateGalleryPhotoSelection);
    $('form-new-gallery-project').addEventListener('submit', async (event) => {
        event.preventDefault();
        const title = $('gallery-project-title').value.trim();
        const files = Array.from($('gallery-project-photos').files || []);
        const maxFileBytes = 8 * 1024 * 1024;
        const maxTotalBytes = 40 * 1024 * 1024;

        if (!title || !files.length) {
            setMsg('msg-gallery-project', 'Enter a project title and choose at least one photo.', true);
            return;
        }
        if (files.length > 10 || files.some((file) => file.size > maxFileBytes)
            || files.reduce((total, file) => total + file.size, 0) > maxTotalBytes) {
            setMsg('msg-gallery-project', 'Choose up to 10 photos, each 8 MB or smaller, with a 40 MB total upload limit.', true);
            return;
        }

        const submitButton = $('gallery-project-submit');
        const formData = new FormData();
        formData.append('title', title);
        files.forEach((file) => formData.append('photos', file, file.name));
        submitButton.disabled = true;
        setMsg('msg-gallery-project', 'Uploading and compressing photos…', false);
        try {
            const response = await fetch(`${apiBase}/api/gallery/projects`, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${adminToken}` },
                body: formData,
            });
            const payload = await response.json();
            if (!response.ok) throw new Error(payload.error || 'Unable to publish the project.');
            $('form-new-gallery-project').reset();
            updateGalleryPhotoSelection();
            setMsg('msg-gallery-project', `${payload.project.name} is now live in the gallery.`, false);
            await loadGalleryProjects();
        } catch (error) {
            setMsg('msg-gallery-project', error.message || 'Unable to publish the project.', true);
        } finally {
            submitButton.disabled = false;
        }
    });
    $('add-labor-estimate-row-btn').addEventListener('click', () => addLaborEstimateRow());
    $('add-labor-estimate-material-btn').addEventListener('click', () => addLaborEstimateMaterialItem());
    $('add-labor-estimate-other-btn').addEventListener('click', () => addLaborEstimateOtherItem());
    $('add-materials-row-btn').addEventListener('click', () => addInvoiceItemRow({ type: 'material', description: 'Materials', quantity: 1, unitPriceCents: 0 }));
    $('add-other-row-btn').addEventListener('click', () => addInvoiceItemRow({ type: 'package', description: '', quantity: 1, unitPriceCents: 0 }));

    document.addEventListener('input', (event) => {
        const target = event.target;
        if (target && target.closest('.invoice-item-input')) {
            updateInvoiceTotals();
        }
        if (target && target.id === 'invoice-total-display') {
            if (!Number.isFinite(Number(target.value))) {
                target.value = '0';
            }
            target.dataset.manualOverride = 'true';
            updateInvoiceTotals();
        }
    });

    document.querySelectorAll('.admin-modal-backdrop').forEach((backdrop) => {
        backdrop.addEventListener('click', (event) => {
            if (event.target === backdrop) {
                closeModal(backdrop.id);
            }
        });
    });

    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        const openBackdrop = document.querySelector('.admin-modal-backdrop:not(.hidden)');
        if (openBackdrop) closeModal(openBackdrop.id);
    });

    $('form-new-client').addEventListener('submit', async (event) => {
        event.preventDefault();
        const data = new FormData($('form-new-client'));
        const billingAddress = formatClientAddress(getClientAddressParts($('client-billing-address')));
        const serviceAddresses = getClientServiceAddressRows();

        try {
            const requestPath = editingClientId ? `/api/clients/${encodeURIComponent(editingClientId)}` : '/api/clients';
            const response = await apiFetch(requestPath, {
                method: editingClientId ? 'PUT' : 'POST',
                body: JSON.stringify({
                    name: String(data.get('name') || '').trim(),
                    address: billingAddress,
                    serviceAddresses,
                    businesses: getClientBusinesses(),
                }),
            });
            const payload = await response.json();
            if (!response.ok) {
                throw new Error(payload.error || 'Save failed.');
            }
            setMsg('msg-new-client', editingClientId ? 'Client updated.' : 'Client created.', false);
            $('form-new-client').reset();
            resetClientServiceAddressRows();
            editingClientId = null;
            closeModal('modal-new-client');
            await loadClients();
            await loadSummary();
        } catch (error) {
            setMsg('msg-new-client', error.message, true);
        }
    });

    $('form-client-login').addEventListener('submit', async (event) => {
        event.preventDefault();
        const clientId = editingClientLoginId;
        if (!clientId) {
            return;
        }

        const data = new FormData($('form-client-login'));
        const password = String(data.get('password') || '');
        try {
            const response = await apiFetch(`/api/clients/${encodeURIComponent(clientId)}/login`, {
                method: 'PUT',
                body: JSON.stringify({
                    email: String(data.get('email') || '').trim(),
                    ...(password ? { password } : {}),
                }),
            });
            const payload = await response.json();
            if (!response.ok) {
                throw new Error(payload.error || 'Unable to save client login.');
            }

            setMsg('msg-client-login', 'Client login details updated.', false);
            $('form-client-login').reset();
            editingClientLoginId = null;
            window.setTimeout(() => closeModal('modal-client-login'), 900);
            await loadClients();
        } catch (error) {
            setMsg('msg-client-login', error.message, true);
        }
    });

    $('form-new-invoice').addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!isInvoiceContractPricingReady()) {
            setMsg('msg-new-invoice', 'Wait for contract pricing to finish before saving this invoice.', true);
            return;
        }
        const data = new FormData($('form-new-invoice'));
        const lineItems = getInvoiceItemRows();
        const contractorHours = getContractorHoursRows();
        const laborItems = buildContractorLaborItems(contractorHours);
        const editedInvoice = adminInvoices.find((invoice) => invoice.id === editingInvoiceId);
        const legacyLaborInvoice = Boolean(editingInvoiceId && editedInvoice && !Array.isArray(editedInvoice.contractorHours));
        const invoiceItems = legacyLaborInvoice
            ? lineItems
            : [...laborItems, ...lineItems.filter((item) => item.type !== 'labor')];
        const calculatedSubtotal = invoiceItems.reduce((sum, item) => sum + Math.round(Math.max(0, Number(item.quantity || 1)) * Math.max(0, Number(item.unitPriceCents || 0))), 0);
        const finalTotalCents = Math.max(Math.round((Number($('invoice-total-display').value || '0') * 100)), 0);
        const discountCents = Math.max(calculatedSubtotal - finalTotalCents, 0);
        const selectedClientId = String(data.get('clientId') || '');
        const selectedServiceAddress = String(data.get('serviceAddress') || '').trim();
        const isOngoing = data.get('isOngoing') === 'on';
        const jobName = String(data.get('jobName') || '').trim();

        if (isOngoing && !jobName) {
            setMsg('msg-new-invoice', 'Enter a job name for an ongoing job.', true);
            $('invoice-job-name').focus();
            return;
        }

        try {
            const requestPath = editingInvoiceId ? `/api/invoices/${encodeURIComponent(editingInvoiceId)}` : '/api/invoices';
            const response = await apiFetch(requestPath, {
                method: editingInvoiceId ? 'PATCH' : 'POST',
                body: JSON.stringify({
                    accountId: selectedClientId,
                    billingBusinessId: $('invoice-billing-business-select')?.value || null,
                    issueDate: String(data.get('issueDate') || '') || getTodayLocalDate(),
                    jobName,
                    isOngoing,
                    contractorHours: legacyLaborInvoice && contractorHours.length === 0 ? undefined : contractorHours,
                    subtotalCents: calculatedSubtotal,
                    amountCents: finalTotalCents,
                    discountCents,
                    serviceAddress: selectedServiceAddress,
                    contractId: String($('invoice-contract-select').value || '') || undefined,
                    lineItems: invoiceItems.map((item) => ({
                        type: item.type,
                        description: String(item.description || '').trim(),
                        quantity: Math.max(0.25, Number(item.quantity || 1)),
                        unitPriceCents: Math.max(0, Math.round(Number(item.unitPriceCents || 0))),
                        taxable: false,
                    })),
                }),
            });
            const payload = await response.json();
            if (!response.ok) {
                const details = payload.details?.fieldErrors
                    ? Object.entries(payload.details.fieldErrors)
                        .flatMap(([field, messages]) => messages.map((message) => `${field}: ${message}`))
                        .join(' ')
                    : '';
                throw new Error([payload.error || 'Create failed.', details].filter(Boolean).join(' '));
            }
            setMsg('msg-new-invoice', editingInvoiceId ? 'Invoice updated.' : 'Invoice created.', false);
            $('form-new-invoice').reset();
            resetInvoiceItemRows();
            $('invoice-contractor-hours-container').innerHTML = '';
            $('invoice-submit-button').textContent = 'Create Invoice';
            editingInvoiceId = null;
            closeModal('modal-new-invoice');
            await loadInvoices();
            await loadContractors();
            await loadSummary();
        } catch (error) {
            setMsg('msg-new-invoice', error.message, true);
        }
    });

    $('form-new-contract').addEventListener('submit', async (event) => {
        event.preventDefault();
        const data = new FormData($('form-new-contract'));
        const contractId = editingContractId;
        const contractType = String(data.get('contractType') || 'maintenance');
        const packageType = String(data.get('packageType') || '');
        const isMaintenance = contractType === 'maintenance';
        const isCustomPackage = isMaintenance && packageType === 'custom';
        try {
            const response = await apiFetch(contractId ? `/api/contracts/${encodeURIComponent(contractId)}` : '/api/contracts', {
                method: contractId ? 'PATCH' : 'POST',
                body: JSON.stringify({
                    contractType,
                    clientId: String(data.get('clientId') || ''),
                    serviceAddress: String(data.get('serviceAddress') || ''),
                    billingCycle: isMaintenance ? String(data.get('billingCycle') || 'monthly') : undefined,
                    startDate: String(data.get('startDate') || '') || undefined,
                    title: isMaintenance ? undefined : String(data.get('title') || '').trim(),
                    scope: isMaintenance ? undefined : String(data.get('scope') || '').trim(),
                    packageType: isMaintenance ? packageType || undefined : undefined,
                    packageCoverageType: isCustomPackage ? String(data.get('packageCoverageType') || 'single_home') : undefined,
                    packageLevel: !isMaintenance ? undefined : isCustomPackage ? null : String(data.get('packageLevel') || '') || undefined,
                    packageMonthlyCostCents: isCustomPackage
                        ? Math.round(Number(data.get('packageMonthlyCost') || 0) * 100)
                        : undefined,
                    packageRetainerHours: isCustomPackage ? Number(data.get('packageRetainerHours') || 0) : undefined,
                    packageRolloverHours: isCustomPackage ? Number(data.get('packageRolloverHours') || 0) : undefined,
                    packageDiscountPercent: isCustomPackage ? Number(data.get('packageDiscountPercent') || 0) : undefined,
                    laborPricingModel: isMaintenance ? undefined : String(data.get('laborPricingModel') || ''),
                    laborFixedAmountCents: !isMaintenance && data.get('laborPricingModel') === 'fixed'
                        ? Math.round(Number(data.get('laborFixedAmount') || 0) * 100)
                        : undefined,
                    laborEstimatedContractorHours: !isMaintenance && data.get('laborPricingModel') === 'hourly_estimate'
                        ? getLaborEstimateRows()
                        : undefined,
                    laborEstimatedMaterialsItems: !isMaintenance && data.get('laborPricingModel') === 'hourly_estimate'
                        ? getLaborEstimateMaterialsItems()
                        : undefined,
                    laborEstimatedOtherItems: !isMaintenance && data.get('laborPricingModel') === 'hourly_estimate'
                        ? getLaborEstimateOtherItems()
                        : undefined,
                    packagePriorityScheduling: isCustomPackage && data.get('packagePriorityScheduling') === 'on',
                    packageAnnualInspection: isCustomPackage && data.get('packageAnnualInspection') === 'on',
                    packageQuarterlyInspection: isCustomPackage && data.get('packageQuarterlyInspection') === 'on',
                    packageOnCallService: isCustomPackage && data.get('packageOnCallService') === 'on',
                    packageTenantCoordination: isCustomPackage && data.get('packageTenantCoordination') === 'on',
                }),
            });
            const payload = await response.json();
            if (!response.ok) {
                throw new Error(payload.error || 'Save failed.');
            }
            setMsg('msg-new-contract', contractId ? 'Contract updated.' : 'Contract created.', false);
            $('form-new-contract').reset();
            editingContractId = null;
            window.setTimeout(() => closeModal('modal-new-contract'), 900);
            await loadContracts();
            await loadSummary();
        } catch (error) {
            setMsg('msg-new-contract', error.message, true);
        }
    });

    $('form-contractor').addEventListener('submit', async (event) => {
        event.preventDefault();
        const data = new FormData($('form-contractor'));
        const contractorId = editingContractorId;
        try {
            const response = await apiFetch(contractorId ? `/api/contractors/${encodeURIComponent(contractorId)}` : '/api/contractors', {
                method: contractorId ? 'PATCH' : 'POST',
                body: JSON.stringify({
                    name: String(data.get('name') || '').trim(),
                    hourlyRateCents: Math.round(Number(data.get('hourlyRate') || 0) * 100),
                    status: String(data.get('status') || 'active'),
                }),
            });
            const payload = await response.json();
            if (!response.ok) {
                throw new Error(payload.error || 'Unable to save contractor.');
            }
            closeModal('modal-contractor');
            editingContractorId = null;
            await loadContractors();
        } catch (error) {
            setMsg('msg-contractor', error.message, true);
        }
    });

    function updateGalleryPhotoSelection() {
        const files = Array.from($('gallery-project-photos').files || []);
        $('gallery-project-photo-count').textContent = files.length
            ? `${files.length} photo${files.length === 1 ? '' : 's'} selected.`
            : 'No photos selected.';
    }

    async function loadGalleryProjects() {
        const list = $('gallery-projects-list');
        const editor = $('gallery-project-editor');
        try {
            const response = await fetch(`${apiBase}/api/gallery/projects`);
            const payload = await response.json();
            if (!response.ok) throw new Error(payload.error || 'Unable to load gallery projects.');
            if (!Array.isArray(payload.projects)) throw new Error('Gallery project data is invalid.');

            if (list.contains(editor)) list.after(editor);
            list.replaceChildren();
            galleryProjectCards = new Map();
            if (!payload.projects.length) {
                const empty = document.createElement('div');
                empty.className = 'admin-empty';
                empty.textContent = 'No gallery projects yet.';
                list.appendChild(empty);
                return true;
            }

            payload.projects.forEach((project) => {
                const row = document.createElement('details');
                row.className = 'admin-gallery-project-row';
                const summary = document.createElement('summary');
                const preview = document.createElement('img');
                preview.src = galleryPhotoUrl(project.preview || project.images[0]);
                preview.alt = '';
                preview.loading = 'lazy';
                const name = document.createElement('h4');
                name.textContent = project.name;
                const count = document.createElement('p');
                const imageCount = Array.isArray(project.images) ? project.images.length : 0;
                count.textContent = `${imageCount} photo${imageCount === 1 ? '' : 's'}`;
                summary.append(preview, name, count);
                row.appendChild(summary);
                summary.addEventListener('click', (event) => {
                    event.preventDefault();
                    if (gallerySaving) return;
                    if (galleryEditorDirty && !window.confirm('Discard unsaved photo changes?')) return;
                    if (galleryEditingProject?.id === project.id) closeGalleryEditor();
                    else openGalleryEditor(project);
                });
                galleryProjectCards.set(project.id, { row, project });
                list.appendChild(row);
            });
            if (galleryEditingProject) {
                const selected = galleryProjectCards.get(galleryEditingProject.id);
                if (selected) {
                    selected.row.open = true;
                    selected.row.appendChild(editor);
                } else {
                    closeGalleryEditor();
                }
            }
            return true;
        } catch (error) {
            console.error('Unable to load gallery projects:', error);
            if (list.contains(editor)) list.after(editor);
            list.replaceChildren();
            const message = document.createElement('div');
            message.className = 'admin-empty';
            message.textContent = error.message || 'Unable to load gallery projects.';
            list.appendChild(message);
            return false;
        }
    }

    function galleryPhotoUrl(image) {
        return image.startsWith('/api/gallery/') ? `${apiBase}${image}?v=public-gallery-2` : `images/${encodeURIComponent(image)}`;
    }

    function closeGalleryEditor() {
        stopGalleryDragging();
        const editor = $('gallery-project-editor');
        const expanded = editor.closest('details');
        if (expanded) expanded.open = false;
        galleryEditingPhotos.forEach((photo) => {
            if (photo.file) URL.revokeObjectURL(photo.url);
        });
        galleryEditingPhotos = [];
        galleryEditingProject = null;
        galleryEditorDirty = false;
        galleryDraggingKey = null;
        editor.hidden = true;
        $('gallery-projects-list').after(editor);
    }

    function openGalleryEditor(project) {
        if (gallerySaving) return;
        closeGalleryEditor();
        galleryEditingProject = project;
        galleryEditingPhotos = project.images.map((image) => ({ key: image, url: galleryPhotoUrl(image) }));
        const selected = galleryProjectCards.get(project.id);
        if (!selected) return;
        selected.row.open = true;
        selected.row.appendChild($('gallery-project-editor'));
        $('gallery-project-editor').hidden = false;
        $('gallery-project-editor').setAttribute('aria-label', `${project.name} photos`);
        setMsg('msg-gallery-editor', '', false);
        renderGalleryEditor();
    }

    function moveGalleryPhoto(key, targetIndex) {
        const index = galleryEditingPhotos.findIndex((photo) => photo.key === key);
        if (index < 0 || targetIndex < 0 || targetIndex >= galleryEditingPhotos.length || index === targetIndex) return;
        const [photo] = galleryEditingPhotos.splice(index, 1);
        galleryEditingPhotos.splice(targetIndex, 0, photo);
        galleryEditorDirty = true;
        renderGalleryEditor();
    }

    function renderGalleryEditor() {
        const grid = $('gallery-editor-photos');
        grid.replaceChildren();
        galleryEditingPhotos.forEach((photo, index) => {
            const card = document.createElement('article');
            card.className = 'admin-gallery-photo';
            card.dataset.photoKey = photo.key;
            card.tabIndex = 0;
            card.setAttribute('aria-label', `Photo ${index + 1}${index === 0 ? ', cover' : ''}. Use arrow keys to reorder or Delete to remove.`);
            card.addEventListener('pointerdown', (event) => {
                if (event.button !== 0 || !event.isPrimary || gallerySaving) return;
                galleryDraggingKey = photo.key;
                grid.setPointerCapture(event.pointerId);
                card.classList.add('is-dragging');
                galleryDragPreview = document.createElement('img');
                galleryDragPreview.src = photo.url;
                galleryDragPreview.alt = '';
                galleryDragPreview.className = 'admin-gallery-drag-preview';
                galleryDragPreview.classList.toggle('is-touch', event.pointerType === 'touch');
                const bounds = card.getBoundingClientRect();
                galleryDragPreview.style.width = `${bounds.width}px`;
                galleryDragPreview.style.height = `${bounds.height}px`;
                galleryDragPreview.style.left = `${event.clientX}px`;
                galleryDragPreview.style.top = `${event.clientY}px`;
                document.body.appendChild(galleryDragPreview);
                event.preventDefault();
            });
            card.addEventListener('keydown', (event) => {
                if (gallerySaving) return;
                const offset = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
                if (offset) {
                    event.preventDefault();
                    moveGalleryPhoto(photo.key, index + offset);
                    grid.querySelector(`[data-photo-key="${CSS.escape(photo.key)}"]`)?.focus();
                } else if (event.key === 'Delete' || event.key === 'Backspace') {
                    event.preventDefault();
                    deleteGalleryPhoto(photo.key);
                }
            });
            const image = document.createElement('img');
            image.src = photo.url;
            image.alt = `Photo ${index + 1}`;
            image.draggable = false;
            const label = document.createElement('span');
            label.textContent = index === 0 ? 'Cover' : `Photo ${index + 1}`;
            card.classList.toggle('is-dragging', galleryDraggingKey === photo.key);
            card.append(image, label);
            grid.appendChild(card);
        });
    }

    function deleteGalleryPhoto(key) {
        if (galleryEditingPhotos.length === 1) {
            setMsg('msg-gallery-editor', 'Keep at least one photo in the project.', true);
            return;
        }
        const photo = galleryEditingPhotos.find((entry) => entry.key === key);
        if (!photo) return;
        if (photo.file) URL.revokeObjectURL(photo.url);
        galleryEditingPhotos = galleryEditingPhotos.filter((entry) => entry.key !== key);
        galleryEditorDirty = true;
        setMsg('msg-gallery-editor', '', false);
        renderGalleryEditor();
    }

    function stopGalleryDragging() {
        galleryDraggingKey = null;
        galleryDragPreview?.remove();
        galleryDragPreview = null;
        $('gallery-photo-trash').classList.remove('is-drag-over');
        $('gallery-editor-photos').querySelectorAll('.is-dragging').forEach((card) => card.classList.remove('is-dragging'));
    }

    $('gallery-editor-photos').addEventListener('pointermove', (event) => {
        if (!galleryDraggingKey) return;
        if (galleryDragPreview) {
            galleryDragPreview.style.left = `${event.clientX}px`;
            galleryDragPreview.style.top = `${event.clientY}px`;
        }
        if (event.clientY > window.innerHeight - 60) window.scrollBy(0, 20);
        else if (event.clientY < 60) window.scrollBy(0, -20);
        const target = document.elementFromPoint(event.clientX, event.clientY);
        $('gallery-photo-trash').classList.toggle('is-drag-over', Boolean(target?.closest('#gallery-photo-trash')));
        const card = target?.closest('#gallery-editor-photos .admin-gallery-photo');
        if (!card) return;
        moveGalleryPhoto(galleryDraggingKey, galleryEditingPhotos.findIndex((photo) => photo.key === card.dataset.photoKey));
    });
    $('gallery-editor-photos').addEventListener('pointerup', (event) => {
        if (galleryDraggingKey && document.elementFromPoint(event.clientX, event.clientY)?.closest('#gallery-photo-trash')) {
            deleteGalleryPhoto(galleryDraggingKey);
        }
        stopGalleryDragging();
        renderGalleryEditor();
    });
    ['pointercancel', 'lostpointercapture'].forEach((eventName) => {
        $('gallery-editor-photos').addEventListener(eventName, () => {
            stopGalleryDragging();
        });
    });
    function addGalleryEditorPhotos(files) {
        if (!galleryEditingProject || gallerySaving || !files.length) return;
        const existingUploads = galleryEditingPhotos.filter((photo) => photo.file).map((photo) => photo.file);
        const uploads = [...existingUploads, ...files];
        if (uploads.length > 10 || uploads.some((file) => file.size > 8 * 1024 * 1024)
            || uploads.reduce((total, file) => total + file.size, 0) > 40 * 1024 * 1024) {
            setMsg('msg-gallery-editor', 'Add up to 10 photos per save, each 8 MB or smaller (40 MB total).', true);
            return;
        }
        galleryEditingPhotos.push(...files.map((file) => ({
            key: `upload:${crypto.randomUUID()}`, file, url: URL.createObjectURL(file),
        })));
        galleryEditorDirty = true;
        setMsg('msg-gallery-editor', '', false);
        renderGalleryEditor();
    }
    $('gallery-editor-files').addEventListener('change', () => {
        addGalleryEditorPhotos(Array.from($('gallery-editor-files').files || []));
        $('gallery-editor-files').value = '';
    });
    for (const id of ['gallery-new-photo-drop', 'gallery-editor-photo-drop']) {
        const zone = $(id);
        zone.addEventListener('dragover', (event) => {
            event.preventDefault();
            if (!gallerySaving) zone.classList.add('is-drag-over');
        });
        zone.addEventListener('dragleave', () => zone.classList.remove('is-drag-over'));
        zone.addEventListener('drop', (event) => {
            event.preventDefault();
            zone.classList.remove('is-drag-over');
            if (gallerySaving) return;
            const files = Array.from(event.dataTransfer?.files || []);
            if (id === 'gallery-editor-photo-drop') {
                addGalleryEditorPhotos(files);
            } else {
                const transfer = new DataTransfer();
                for (const file of [...Array.from($('gallery-project-photos').files || []), ...files]) transfer.items.add(file);
                $('gallery-project-photos').files = transfer.files;
                updateGalleryPhotoSelection();
            }
        });
    }
    function setGalleryEditorBusy(busy) {
        gallerySaving = busy;
        if (busy) stopGalleryDragging();
        $('gallery-editor-files').disabled = busy;
        const editor = $('gallery-project-editor');
        editor.setAttribute('aria-busy', String(busy));
        editor.querySelectorAll('button').forEach((button) => { button.disabled = busy; });
    }

    $('gallery-editor-delete').addEventListener('click', async () => {
        const project = galleryEditingProject;
        if (!project || gallerySaving) return;
        if (!window.confirm(`Delete "${project.name}" and remove all its photos from the gallery? This cannot be undone. Unsaved photo changes will be discarded.`)) return;
        setGalleryEditorBusy(true);
        setMsg('msg-gallery-editor', 'Deleting project...', false);
        try {
            const response = await apiFetch(`/api/gallery/projects/${encodeURIComponent(project.id)}`, {
                method: 'DELETE', body: JSON.stringify({ preview: project.preview }),
            });
            const payload = await response.json();
            if (!response.ok) throw new Error(payload.error || 'Unable to delete the project.');
            closeGalleryEditor();
            if (!await loadGalleryProjects()) {
                setPageMessage('Project deleted, but the project list could not be refreshed. Reload Data to refresh the gallery.', true);
                return;
            }
            setPageMessage(`${project.name} deleted.`, false);
            $('gallery-projects-list').querySelector('summary')?.focus();
        } catch (error) {
            setMsg('msg-gallery-editor', error.message || 'Unable to delete the project.', true);
        } finally {
            setGalleryEditorBusy(false);
        }
    });

    $('gallery-editor-save').addEventListener('click', async () => {
        const project = galleryEditingProject;
        if (!project || gallerySaving || !galleryEditingPhotos.length) return;
        const data = new FormData();
        const order = [];
        let uploadIndex = 0;
        galleryEditingPhotos.forEach((photo) => {
            if (photo.file) {
                data.append('photos', photo.file, photo.file.name);
                order.push(`new:${uploadIndex++}`);
            } else {
                order.push(photo.key);
            }
        });
        data.append('preview', project.preview);
        data.append('order', JSON.stringify(order));
        setGalleryEditorBusy(true);
        setMsg('msg-gallery-editor', 'Saving photos...', false);
        try {
            const response = await fetch(`${apiBase}/api/gallery/projects/${encodeURIComponent(project.id)}`, {
                method: 'PUT', headers: { Authorization: `Bearer ${adminToken}` }, body: data,
            });
            const payload = await response.json();
            if (!response.ok) throw new Error(payload.error || 'Unable to save project photos.');
            galleryEditorDirty = false;
            closeGalleryEditor();
            if (!await loadGalleryProjects()) {
                setPageMessage('Photos saved, but the project list could not be refreshed. Reload Data to see the saved project.', true);
                return;
            }
            setGalleryEditorBusy(false);
            openGalleryEditor(payload.project);
            setMsg('msg-gallery-editor', 'Changes saved.', false);
        } catch (error) {
            setMsg('msg-gallery-editor', error.message, true);
        } finally {
            setGalleryEditorBusy(false);
            if (galleryEditingProject) renderGalleryEditor();
        }
    });

    async function loadAll() {
        adminToken = portal.readAdminToken();
        apiBase = portal.readApiBase();
        if (!adminToken || !apiBase) {
            window.location.replace('portal-login.html?reason=admin-session-required');
            return;
        }

        setPageMessage('Loading dashboard...', false);
        try {
            const snapshot = await portal.fetchAdminSnapshot(apiBase, adminToken);
            renderSummary(snapshot.summary || {});
            renderClients(snapshot.clients || []);
            renderInvoices(snapshot.invoices || []);
            renderContracts(snapshot.contracts || []);
            await loadContractors();
            void loadGalleryProjects();
            $('admin-greeting-name').textContent = 'Welcome';
            setPageMessage('', false);
        } catch (error) {
            if (error.status === 401 || error.status === 403) {
                portal.clearAdminSession();
                window.location.replace('portal-login.html?reason=session-expired');
                return;
            }

            setPageMessage(error.message || 'Unable to load the admin dashboard right now.', true);
        }
    }

    async function loadSummary() {
        try {
            const snapshot = await portal.fetchAdminSnapshot(apiBase, adminToken);
            renderSummary(snapshot.summary || {});
        } catch (error) {
            if (error.status === 401 || error.status === 403) {
                portal.clearAdminSession();
                window.location.replace('portal-login.html?reason=session-expired');
                return;
            }

            setPageMessage(error.message || 'Unable to refresh dashboard summary right now.', true);
        }
    }

    async function loadClients() {
        try {
            const response = await apiFetch('/api/clients');
            const payload = await response.json();
            if (!response.ok) {
                throw new Error(payload.error || 'Error loading clients.');
            }
            renderClients(payload.clients || []);
        } catch {
            $('clients-tbody').innerHTML = '<tr><td colspan="6" class="admin-empty">Error loading clients.</td></tr>';
        }
    }

    async function loadInvoices() {
        try {
            const response = await apiFetch('/api/invoices');
            const payload = await response.json();
            if (!response.ok) {
                throw new Error(payload.error || 'Error loading invoices.');
            }
            renderInvoices(payload.invoices || []);
        } catch {
            $('invoices-tbody').innerHTML = '<tr><td colspan="6" class="admin-empty">Error loading invoices.</td></tr>';
        }
    }

    async function loadContracts() {
        try {
            const response = await apiFetch('/api/contracts');
            const payload = await response.json();
            if (!response.ok) {
                throw new Error(payload.error || 'Error loading contracts.');
            }
            renderContracts(payload.contracts || []);
        } catch {
            $('contracts-tbody').innerHTML = '<tr><td colspan="6" class="admin-empty">Error loading contracts.</td></tr>';
        }
    }

    async function loadContractors() {
        try {
            const response = await apiFetch('/api/contractors');
            const payload = await response.json();
            if (!response.ok) {
                throw new Error(payload.error || 'Error loading contractors.');
            }
            allContractors = payload.contractors || [];
            contractorPayments = payload.payments || [];
            ownerHourEntries = payload.ownerHours || [];
            renderContractors();
        } catch (error) {
            $('contractors-tbody').innerHTML = '<tr><td colspan="7" class="admin-empty">Error loading contractors.</td></tr>';
            setPageMessage(error.message || 'Unable to load contractors.', true);
        }
    }

    async function updateStatus(entity, id, status) {
        try {
            const path = entity === 'invoice' ? `/api/invoices/${id}` : `/api/contracts/${id}`;
            const response = await apiFetch(path, {
                method: 'PATCH',
                body: JSON.stringify({ status }),
            });
            if (!response.ok) {
                throw new Error('Update failed.');
            }
            if (entity === 'invoice') {
                await loadInvoices();
                await loadContractors();
            } else {
                await loadContracts();
            }
            await loadSummary();
        } catch (error) {
            window.alert('Update failed: ' + error.message);
        }
    }

    function renderSummary(summary) {
        $('admin-summary-strip').innerHTML = [
            { label: 'Total Clients', value: summary.clients, sub: `${summary.activeClients} active` },
            { label: 'Invoices', value: summary.invoices, sub: `${summary.openInvoices} open` },
            { label: 'Contracts', value: summary.contracts, sub: `${summary.activeContracts} active` },
            { label: 'Sent Invoices', value: summary.sentInvoices, sub: 'ready for payment' },
        ].map((entry) => `
            <div class="admin-stat">
                <span class="admin-stat-label">${entry.label}</span>
                <span class="admin-stat-value">${entry.value || 0}</span>
                <span class="admin-stat-sub">${entry.sub}</span>
            </div>
        `).join('');
    }

    function mobileRecordCard(title, subtitle, summary, fields, actions, subtitleIsMarkup = false) {
        const detailRows = fields.map(([label, value]) => `
            <span class="mobile-record-label">${esc(label)}</span>
            <span class="mobile-record-value">${esc(value)}</span>
        `).join('');

        return `
            <details class="mobile-record-card ${subtitleIsMarkup ? 'mobile-record-card-with-status' : ''}">
                <summary>
                    ${subtitleIsMarkup
                        ? `<span class="mobile-record-heading"><span class="mobile-record-title">${esc(title)}</span><span class="mobile-record-subtitle">${subtitle}</span></span>`
                        : `<span class="mobile-record-title">${esc(title)}</span><span class="mobile-record-subtitle">${esc(subtitle)}</span>`}
                    <span class="mobile-record-summary-value">${summary}</span>
                </summary>
                <div class="mobile-record-details">
                    ${detailRows}
                    ${actions ? `<div class="mobile-record-actions">${actions}</div>` : ''}
                </div>
            </details>
        `;
    }

    function handleAdminActionClick(event) {
        const viewInvoiceButton = event.target.closest('[data-view-invoice]');
        if (viewInvoiceButton) {
            openPdfModal(viewInvoiceButton.dataset.viewInvoice);
            return;
        }

        const viewContractButton = event.target.closest('[data-view-contract]');
        if (viewContractButton) {
            openPdfModal(viewContractButton.dataset.viewContract, 'contract');
            return;
        }

        const editButton = event.target.closest('[data-edit-invoice]');
        if (editButton) {
            openInvoiceEditor(editButton.dataset.editInvoice);
            return;
        }

        const workLogButton = event.target.closest('[data-view-invoice-hours-log]');
        if (workLogButton) {
            openInvoiceHoursLog(workLogButton.dataset.viewInvoiceHoursLog);
            return;
        }

        const deleteButton = event.target.closest('[data-delete-invoice]');
        if (deleteButton) {
            deleteInvoice(deleteButton.dataset.deleteInvoice);
            return;
        }

        const finalizeInvoiceButton = event.target.closest('[data-finalize-invoice]');
        if (finalizeInvoiceButton) {
            finalizeOngoingInvoice(finalizeInvoiceButton.dataset.finalizeInvoice);
            return;
        }

        const editClientButton = event.target.closest('[data-edit-client]');
        if (editClientButton) {
            openClientEditor(editClientButton.dataset.editClient);
            return;
        }

        const editClientLoginButton = event.target.closest('[data-edit-client-login]');
        if (editClientLoginButton) {
            openClientLoginEditor(editClientLoginButton.dataset.editClientLogin);
            return;
        }

        const viewClientInvoicesButton = event.target.closest('[data-view-client-invoices]');
        if (viewClientInvoicesButton) {
            const clientId = viewClientInvoicesButton.dataset.viewClientInvoices;
            invoiceFilterClientId = clientId;
            $('invoice-filter-client-select').value = clientId;
            renderInvoicesTable();
            setAdminTab('invoices');
            return;
        }

        const deleteClientButton = event.target.closest('[data-delete-client]');
        if (deleteClientButton) {
            deleteClientRecord(deleteClientButton.dataset.deleteClient);
            return;
        }

        const deleteContractorButton = event.target.closest('[data-delete-contractor]');
        if (deleteContractorButton) {
            deleteContractorRecord(deleteContractorButton.dataset.deleteContractor);
            return;
        }

        const viewContractorPayoutsButton = event.target.closest('[data-view-contractor-payouts]');
        if (viewContractorPayoutsButton) {
            openContractorPayouts(viewContractorPayoutsButton.dataset.viewContractorPayouts);
            return;
        }

        const toggleContractorPayoutButton = event.target.closest('[data-toggle-contractor-payout]');
        if (toggleContractorPayoutButton) {
            void toggleContractorPayout(toggleContractorPayoutButton.dataset.toggleContractorPayout);
            return;
        }

        const editContractButton = event.target.closest('[data-edit-contract]');
        if (editContractButton) {
            openContractEditor(editContractButton.dataset.editContract);
            return;
        }

        const deleteContractButton = event.target.closest('[data-delete-contract]');
        if (deleteContractButton) {
            deleteContractRecord(deleteContractButton.dataset.deleteContract);
            return;
        }

        const contractManualPaymentButton = event.target.closest('[data-contract-manual-payment]');
        if (contractManualPaymentButton) {
            void updateContractManualPayment(contractManualPaymentButton);
            return;
        }

        const editContractorButton = event.target.closest('[data-edit-contractor]');
        if (editContractorButton) {
            openContractorEditor(editContractorButton.dataset.editContractor);
            return;
        }

        const refreshPaymentButton = event.target.closest('[data-refresh-invoice-payment]');
        if (refreshPaymentButton) {
            void refreshInvoicePayment(refreshPaymentButton);
            return;
        }

        const button = event.target.closest('[data-entity][data-id][data-status]');
        if (!button) {
            return;
        }

        updateStatus(button.dataset.entity, button.dataset.id, button.dataset.status);
    }

    function apiFetch(path, options = {}) {
        return fetch(`${apiBase}${path}`, {
            ...options,
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${adminToken}`,
                ...(options.headers || {}),
            },
        });
    }

    async function refreshInvoicePayment(button) {
        const invoiceId = button.dataset.refreshInvoicePayment;
        button.disabled = true;
        try {
            const response = await apiFetch(`/api/invoices/${encodeURIComponent(invoiceId)}/refresh-payment`, { method: 'POST' });
            const payload = await response.json();
            if (!response.ok) throw new Error(payload.error || 'Unable to check the payment status.');
            await loadAll();
            setPageMessage(payload.invoice?.status === 'paid'
                ? 'Stripe payment confirmed. The invoice is marked paid.'
                : `Stripe has not confirmed this payment yet (status: ${payload.paymentStatus || 'unknown'}).`, false);
        } catch (error) {
            setPageMessage(error.message || 'Unable to check the payment status.', true);
            button.disabled = false;
        }
    }

    async function updateContractManualPayment(button) {
        const contractId = button.dataset.contractManualPayment;
        const action = button.dataset.paymentAction;
        const endpoint = action === 'undo' ? 'undo-manual-payment' : 'record-payment';
        button.disabled = true;
        try {
            const response = await apiFetch(`/api/contracts/${encodeURIComponent(contractId)}/${endpoint}`, { method: 'POST' });
            const payload = await response.json();
            if (!response.ok) throw new Error(payload.error || 'Unable to update the contract payment.');
            await loadAll();
            setPageMessage(action === 'undo'
                ? 'Manual contract payment marked unpaid.'
                : `Manual payment of ${new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(payload.contract.lastPaymentAmountCents || 0) / 100)} recorded. Next due: ${payload.contract.nextPaymentDueAt || 'not scheduled'}.`, false);
        } catch (error) {
            setPageMessage(error.message || 'Unable to update the contract payment.', true);
            button.disabled = false;
        }
    }

    function populateClientSelects(clients) {
        ['invoice-client-select', 'contract-client-select'].forEach((selectId) => {
            const select = $(selectId);
            const previousValue = select.value;
            select.innerHTML = '<option value="">Select a client…</option>'
                + clients.map((client) => `<option value="${esc(client.id)}">${esc(client.name)}</option>`).join('');
            if (previousValue) {
                select.value = previousValue;
            }
        });
    }

    function populateFilterClientSelects(clients) {
        ['invoice-filter-client-select', 'contract-filter-client-select', 'labor-contract-filter-client-select'].forEach((selectId) => {
            const select = $(selectId);
            const previousValue = select.value;
            select.innerHTML = '<option value="">All Clients</option>'
                + clients.map((client) => `<option value="${esc(client.id)}">${esc(client.name)}</option>`).join('');
            select.value = previousValue;
        });
    }

    function sortRows(rows, sortValue, fieldGetters) {
        const [field, direction] = String(sortValue || '').split('-');
        const getter = fieldGetters[field];
        if (!getter) {
            return rows;
        }

        const sorted = rows.slice().sort((a, b) => {
            const valueA = getter(a);
            const valueB = getter(b);
            if (valueA < valueB) return -1;
            if (valueA > valueB) return 1;
            return 0;
        });

        return direction === 'desc' ? sorted.reverse() : sorted;
    }

    $('invoice-client-select').addEventListener('change', () => {
        populateInvoiceServiceAddressSelect($('invoice-client-select').value || '');
    });

    $('invoice-service-address-select').addEventListener('change', () => {
        updateInvoiceContractOptions($('invoice-client-select').value || '');
    });

    $('invoice-contract-select').addEventListener('change', updateInvoiceTotals);
    $('invoice-issue-date').addEventListener('change', () => {
        updateInvoiceContractOptions($('invoice-client-select').value || '', $('invoice-contract-select').value);
    });

    $('invoice-is-ongoing').addEventListener('change', () => {
        const isOngoing = $('invoice-is-ongoing').checked;
        $('invoice-job-name-wrapper').classList.toggle('hidden', !isOngoing);
        if (!isOngoing) {
            $('invoice-job-name').value = '';
        }
        $('invoice-submit-button').textContent = isOngoing ? 'Save Ongoing Job' : 'Create Invoice';
        updateInvoiceTotals();
    });

    $('invoice-contractor-actions').addEventListener('click', (event) => {
        const button = event.target.closest('[data-add-contractor-hours]');
        if (button) {
            addContractorHoursRow({ contractorId: button.dataset.addContractorHours });
        }
    });

    $('invoice-contractor-hours-container').addEventListener('input', (event) => {
        if (event.target.matches('[data-contractor-hours]')) {
            updateInvoiceTotals();
        }
    });

    $('invoice-contractor-hours-container').addEventListener('change', (event) => {
        if (event.target.matches('[data-contractor-id]')) updateInvoiceTotals();
    });

    function getTodayLocalDate() {
        const date = new Date();
        const localOffset = date.getTimezoneOffset() * 60_000;
        return new Date(date.getTime() - localOffset).toISOString().slice(0, 10);
    }

    function formatCurrency(cents) {
        return `$${(Number(cents || 0) / 100).toFixed(2)}`;
    }

    function clientName(id) {
        const client = allClients.find((entry) => entry.id === id);
        if (client) {
            return client.name;
        }
        const invoiceSnapshot = adminInvoices.find((invoice) => invoice.accountId === id && invoice.clientSnapshot?.name);
        return invoiceSnapshot?.clientSnapshot.name || id || '—';
    }

    function fmtDate(value) {
        if (!value) {
            return '—';
        }
        return new Date(value).toLocaleDateString();
    }

    function esc(value) {
        return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function initAdminInputViewport() {
        const viewport = window.visualViewport;
        if (!viewport || (navigator.maxTouchPoints === 0 && !window.matchMedia('(pointer: coarse)').matches)) {
            return;
        }

        const textInputTypes = new Set(['text', 'search', 'email', 'tel', 'url', 'password', 'number']);
        let pendingFrame = 0;

        function syncViewport() {
            pendingFrame = 0;
            document.documentElement.style.setProperty('--admin-viewport-height', `${viewport.height}px`);
            document.documentElement.style.setProperty('--admin-viewport-top', `${viewport.offsetTop}px`);

            const field = document.activeElement;
            const isEditable = (field instanceof HTMLInputElement && textInputTypes.has(field.type))
                || field instanceof HTMLTextAreaElement
                || (field instanceof HTMLElement && field.isContentEditable);
            if (!isEditable || field.disabled || field.readOnly || !field.getClientRects().length) {
                return;
            }

            const modal = field.closest('.admin-modal');
            const modalBounds = modal?.getBoundingClientRect();
            const top = Math.max(viewport.offsetTop, modalBounds?.top ?? viewport.offsetTop) + 20;
            let bottom = Math.min(viewport.offsetTop + viewport.height, modalBounds?.bottom ?? Infinity) - 20;
            const actions = modal?.querySelector('.admin-modal-actions');
            if (actions && !actions.contains(field) && getComputedStyle(actions).position === 'sticky') {
                bottom = Math.min(bottom, actions.getBoundingClientRect().top - 12);
            }
            if (bottom <= top) {
                return;
            }

            const bounds = field.getBoundingClientRect();
            const scrollDistance = bounds.height > bottom - top || bounds.top < top
                ? bounds.top - top
                : Math.max(0, bounds.bottom - bottom);
            if (modal) {
                modal.scrollTop += scrollDistance;
            } else if (scrollDistance) {
                window.scrollBy({ top: scrollDistance, behavior: 'instant' });
            }
        }

        function scheduleViewportSync() {
            if (!pendingFrame) {
                pendingFrame = requestAnimationFrame(syncViewport);
            }
        }

        viewport.addEventListener('resize', scheduleViewportSync, { passive: true });
        viewport.addEventListener('scroll', scheduleViewportSync, { passive: true });
        document.addEventListener('focusin', scheduleViewportSync);
        document.addEventListener('focusout', scheduleViewportSync);
        scheduleViewportSync();
    }

    function openModal(id) {
        const element = $(id);
        element.style.display = 'flex';
        element.classList.remove('hidden');
        document.body.style.overflow = 'hidden';
    }

    function closeModal(id) {
        const element = $(id);
        element.style.display = 'none';
        element.classList.add('hidden');
        document.body.style.overflow = '';
    }

    function setMsg(id, message, isError) {
        const element = $(id);
        element.textContent = message;
        element.className = 'admin-message ' + (isError ? 'admin-message-error' : 'admin-message-success');
    }

    function setPageMessage(message, isError) {
        const element = $('admin-page-message');
        element.textContent = message;
        element.className = isError ? 'portal-page-message portal-message-error' : 'portal-page-message';
    }
