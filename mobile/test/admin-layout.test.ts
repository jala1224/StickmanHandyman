import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const workspace = readFileSync(new URL('../src/admin-workspace.tsx', import.meta.url), 'utf8');
const controls = readFileSync(new URL('../src/admin-controls.tsx', import.meta.url), 'utf8');
const editors = readFileSync(new URL('../src/admin-editors.tsx', import.meta.url), 'utf8');
const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
const terminal = readFileSync(new URL('../src/TapToPay.tsx', import.meta.url), 'utf8');
const gallery = readFileSync(new URL('../src/gallery-workspace.tsx', import.meta.url), 'utf8');

test('automatic biometric unlock is consumed before prompting and password recovery follows failure', () => {
  assert.match(app, /getItemAsync\(BIOMETRIC_ENABLED_KEY\)[\s\S]*?setAutoUnlockPending\(true\); lock\(true\)/);
  assert.match(app, /if \(biometricEnabled && state === 'background'\) \{[\s\S]*?biometricGrace\.current\.background\(!lockedRef\.current, unlockRunning\.current, sessionRef\.current, Date\.now\(\)\)[\s\S]*?lock\(true\)[\s\S]*?setAutoUnlockPending\(!resumeWithoutScan\)/);
  assert.match(app, /biometricGrace\.current\.foreground\(sessionRef\.current, Date\.now\(\)\)[\s\S]*?resume === 'resume'[\s\S]*?lock\(false\)[\s\S]*?resume === 'authenticate'[\s\S]*?setAutoUnlockPending\(true\)/);
  assert.match(app, /if \(!starting && biometricEnabled && locked && foregroundActive && autoUnlockPending && !busy\) \{\s*void automaticUnlock\(\)/);
  const unlock = app.slice(app.indexOf('async function unlockSession()'), app.indexOf('async function signIn()'));
  assert.match(unlock, /setAutoUnlockPending\(false\)[\s\S]*?getItemAsync\(BIOMETRIC_SESSION_KEY, biometricOptions\)/);
  assert.match(unlock, /getItemAsync\(BIOMETRIC_SESSION_KEY, biometricOptions\)[\s\S]*?waitForBiometricPromptReturn\(AppState\)[\s\S]*?foreground = trackBiometricForeground\(AppState\)[\s\S]*?request<Omit<Session, 'origin'>>\('\/api\/auth\/biometric\/refresh', credential\.token[\s\S]*?foreground\.isActive\(\)[\s\S]*?lock\(false\)/);
  assert.match(unlock, /catch \(failure\) \{\s*setUnlockFailed\(true\)/);
  assert.match(app, /unlockFailed && !autoUnlockPending && !busy \? [^\n]*label="Use email and password"/);
});

test('ordinary session expiry keeps biometric access and respects a manual lock', () => {
  const expiry = app.slice(app.indexOf('async function expireSession()'), app.indexOf('  useEffect(() => {'));
  assert.match(expiry, /if \(biometricEnabled\)[\s\S]*?if \(!lockedRef\.current \|\| backgroundResumePending\) setAutoUnlockPending\(true\)[\s\S]*?lock\(true\)/);
  assert.doesNotMatch(expiry, /BIOMETRIC_SESSION_KEY|BIOMETRIC_ENABLED_KEY/);
  assert.match(app, /const clearOnExpiry = useEffectEvent\(expireSession\)/);
  assert.match(app, /failure\.status === 401 && sessionRef\.current\?\.token === active\.token\) await expireSession\(\)/);
});

test('locking keeps the workspace and native record sheet mounted but hides their contents', () => {
  assert.match(app, /function lock\(value: boolean\) \{ if \(value\) Keyboard\.dismiss\(\)/);
  const content = app.slice(app.indexOf('  const brand ='), app.indexOf('\nexport function AdminScreen'));
  assert.match(content, /let cover: ReactNode = null/);
  assert.match(content, /session \? <View[\s\S]*?<AdminWorkspace key=\{session\.admin\.id\}[\s\S]*?locked=\{locked\} lockScreen=\{locked \? cover : null\}/);
  assert.match(content, /<\/AdminWorkspace>|\/><\/View> : null\}\{cover\}/);
  assert.match(workspace, /<View style=\{props\.locked \? \{ display: 'none' \} : \{ flex: 1 \}\} pointerEvents=\{props\.locked \? 'none' : 'auto'\}[\s\S]*?accessibilityElementsHidden=\{props\.locked\} importantForAccessibility=\{props\.locked \? 'no-hide-descendants' : 'auto'\}/);
  const modal = workspace.slice(workspace.indexOf('    <Modal '), workspace.indexOf('    </Modal>'));
  assert.match(modal, /visible=\{Boolean\(selection \|\| creating\)\}/);
  assert.match(modal, /if \(!props\.locked && !preventClose\) close\(\)/);
  assert.match(modal, /display: 'none'[\s\S]*?pointerEvents=\{props\.locked \? 'none' : 'auto'\} accessibilityElementsHidden=\{props\.locked\}[\s\S]*?importantForAccessibility=\{props\.locked \? 'no-hide-descendants' : 'auto'\}/);
  assert.match(modal, /<RecordSheet[\s\S]*?\{props\.locked \? props\.lockScreen : null\}/);
});

test('biometric session expiry preserves drafts until unlock or explicit recovery', () => {
  const expiry = app.slice(app.indexOf('async function expireSession()'), app.indexOf('  useEffect(() => {'));
  assert.match(expiry, /sessionRef\.current = null/);
  assert.match(expiry, /if \(!biometricEnabled\) \{ setSession\(null\); setSnapshot\(null\); \}/);
  assert.match(expiry, /lock\(true\)[\s\S]*?await SecureStore\.deleteItemAsync\(SESSION_KEY\)/);
  const clear = app.slice(app.indexOf('async function clearSession()'), app.indexOf('async function expireSession()'));
  assert.match(clear, /acceptSession\(null\); setSnapshot\(null\)/);
  assert.match(app, /session && session\.admin\.id !== value\.admin\.id\) setSnapshot\(null\)/);
  assert.match(editors, /if \(locked \|\| !pricingDraft\) return/);
  assert.match(editors, /\}, \[pricingDraft, locked\]\)/);
});

test('PDF sharing downloads and shares the clean basename and cleans up its private directory', () => {
  const share = app.slice(app.indexOf('async function sharePdf('), app.indexOf('async function uploadPdf('));
  assert.match(share, /Date\.now\(\).+\/`/);
  assert.match(share, /const file = `\$\{directory\}\$\{pdfShareFilename\(filename\)\}`/);
  assert.match(share, /downloadAsync\(`\$\{API_ORIGIN\}\$\{path\}`, file,/);
  assert.match(share, /Sharing\.shareAsync\(file,/);
  assert.match(share, /finally \{\s*try \{ if \(shareDirectory\) await FileSystem\.deleteAsync\(shareDirectory,/);
});

test('gallery expansion keeps the trash outside list flow and native buttons out of screen safe-area layout', () => {
  assert.match(gallery, /<Host matchContents=\{\{ vertical: true \}\} ignoreSafeArea="all"/);
  assert.match(gallery, /<View ref=\{trash\}[\s\S]*?position: 'absolute'/);
  assert.match(gallery, /accessibilityElementsHidden=\{!dragged\}/);
  assert.doesNotMatch(gallery, /\{editing \|\| newPhotos\.length \? <View ref=\{trash\}/);
});

test('Overview has separate invoice/client actions and Account owns the settings card', () => {
  const overview = workspace.slice(workspace.indexOf("section === 'overview' ?"), workspace.indexOf(": section === 'account' ?"));
  assert.match(overview, /label="New invoice" onPress=\{\(\) => setCreating\('invoice'\)\}/);
  assert.match(overview, /label="New client" onPress=\{\(\) => setCreating\('client'\)\}/);
  assert.doesNotMatch(overview, /props\.settings|Account summary|Create invoice or ongoing job/);
  assert.match(workspace, /section === 'account' \?[\s\S]*?<Card title="Account">\{props\.settings\}/);
});

test('the header bubble expands to show every section without a nested scroll area', () => {
  const navigation = workspace.slice(workspace.indexOf('function SectionNavigation('), workspace.indexOf('export default function AdminWorkspace'));
  assert.match(navigation, /accessibilityState=\{\{ expanded: open, disabled \}\}/);
  assert.match(navigation, /\{open \? <View[\s\S]*?adminSections\.map/);
  assert.doesNotMatch(navigation, /ScrollView|FlatList|SectionList|maxHeight/);
  assert.match(navigation, /setOpen\(false\); onSelect\(item\.id\)/);
  assert.match(workspace, /<SectionNavigation key=\{section\}[\s\S]*?disabled=\{galleryBusy\} onSelect=\{navigate\}/);
  assert.doesNotMatch(workspace, /accessibilityRole="tab"|<ScrollView horizontal/);
});

test('client details group business accounts and service addresses and use View invoices', () => {
  const details = workspace.slice(workspace.indexOf('{client ? <>'), workspace.indexOf('{invoice ? <>'));
  assert.match(details, />Business accounts<\/Text>/);
  assert.match(details, />Service addresses<\/Text>/);
  assert.match(details, /label="View invoices"[\s\S]*?viewInvoices\(client\.id\)/);
  assert.doesNotMatch(details, /View client invoices and jobs/);
  assert.match(editors, /label = 'Street Address'/);
  assert.match(editors, /label="City"/);
  assert.match(editors, /label="State"/);
  assert.match(editors, /label="ZIP Code"/);
  assert.match(editors, /label="Add Service Address"/);
  assert.match(editors, /label="Add Business"/);
  assert.doesNotMatch(editors, /Additional service addresses \(one per line\)/);
});

test('shared form controls use neutral selection colors and collapsible website-style options', () => {
  assert.match(controls, /selectionColor="#444" cursorColor="#222" selectionHandleColor="#444"/);
  assert.match(controls, /setExpanded\(false\); onChange\(option\.value\)/);
  assert.doesNotMatch(controls, /label="Close menu"/);
  assert.match(controls, /onPress=\{\(\) => setExpanded\(!expanded\)\}/);
  assert.match(controls, /accessibilityState=\{\{ expanded: expanded && enabled, disabled: !enabled \}\}/);
  assert.match(controls, /accessibilityRole="checkbox"/);
  assert.doesNotMatch(controls, /<Picker|<NativeSwitch/);
});

test('new invoice starts without a client and exposes job fields only for ongoing jobs', () => {
  const invoice = editors.slice(editors.indexOf('export function InvoiceEditor('), editors.indexOf('export function ContractorEditor('));
  assert.match(invoice, /useState\(invoice \? accountId\(invoice\) : ''\)/);
  assert.match(invoice, /value: '', label: 'Select a client'/);
  assert.doesNotMatch(invoice, /snapshot\.clients\[0\]/);
  assert.match(invoice, /\{ongoing \? <>[\s\S]*?label="Job name"[\s\S]*?label="Job description"[\s\S]*?<\/> : null\}/);
  assert.match(invoice, /!forPricing && ongoing \? \{ jobName: jobName\.trim\(\), jobDescription: jobDescription\.trim\(\) \} : \{\}/);
  assert.match(invoice, /label: contractLabel\(item\)/);
  assert.doesNotMatch(invoice, /item\.contractNumber/);
});

test('contractor hour shortcuts are individual compact buttons and preserve the selected contractor ID', () => {
  const hours = editors.slice(editors.indexOf('function HoursEditor('), editors.indexOf('function hoursPayload('));
  assert.match(hours, /contractors\.filter\(item => item\.status === 'active'\)\.map/);
  assert.match(hours, /<Button key=\{contractor\.id\} small secondary label=\{`\+ \$\{contractor\.name\}`\}/);
  assert.match(hours, /onChange\(\[\.\.\.entries, \{ contractorId: contractor\.id, hours: '1' \}\]\)/);
  assert.doesNotMatch(hours, /label="Add contractor hours"/);
  assert.match(controls, /smallButtonText: \{ fontSize: 13 \}/);
  assert.match(controls, /backgroundColor: '#1f2937'/);
  assert.match(hours, /<View style=\{ui\.inputRow\}>/);
  assert.match(hours, /label="Hours"/);
  assert.doesNotMatch(hours, /Hours \(0\.25/);
  assert.match(controls, /inputRow: \{ flexDirection: 'row', alignItems: 'flex-end'/);
});

test('admin invoice work log loads and saves dates separately from invoice pricing', () => {
  const log = workspace.slice(workspace.indexOf('function JobHoursLog('), workspace.indexOf('function ContractorDetail('));
  assert.match(workspace, /<JobHoursLog invoice=\{invoice\}/);
  assert.match(log, /\/work-log`\)/);
  assert.match(log, /\/work-log\/\$\{encodeURIComponent\(entry\.id\)\}`/);
  assert.match(log, /validateDate\(dates\[entry\.id\]/);
  assert.match(log, /Retry work log/);
  assert.match(log, /does not affect billing/);
});

test('Materials and Other share compact contractor actions and materials show only the amount', () => {
  const invoice = editors.slice(editors.indexOf('export function InvoiceEditor('), editors.indexOf('export function ContractorEditor('));
  assert.match(invoice, /<HoursEditor[\s\S]*?actions=\{<>[\s\S]*?<Button small secondary label="\+ Materials"[\s\S]*?<Button small secondary label="\+ Other"[\s\S]*?<\/>\} \/>/);
  assert.match(editors, /\{actions\}/);
  assert.doesNotMatch(invoice, /label="Add materials"|label="Add other item"/);
  assert.match(invoice, /item\.type !== 'material' \? <>[\s\S]*?label="Description"[\s\S]*?label="Quantity"[\s\S]*?<\/> : null/);
  assert.match(invoice, /item\.type === 'material' \? 'Amount \(\$\)' : 'Unit amount \(\$\)'/);
  assert.match(invoice, /quantity: item\.type === 'material' \? '1'/);
  assert.match(invoice, /Math\.round\(item\.quantity \* item\.unitPriceCents\)/);
});

test('invoice pricing is automatic at the bottom with no heading, override or preview button', () => {
  const invoice = editors.slice(editors.indexOf('export function InvoiceEditor('), editors.indexOf('export function ContractorEditor('));
  assert.match(invoice, /<HoursEditor title=""/);
  assert.doesNotMatch(invoice, /Final total override|Preview server pricing|checkPricing|amountCents: parseAmount/);
  assert.match(invoice, /useEffect\([\s\S]*?setTimeout\([\s\S]*?requestPricing\(pricingDraft\)[\s\S]*?250/);
  assert.match(invoice, /active = false; clearTimeout\(timer\)/);
  assert.match(invoice, /preview\?\.draft === pricingDraft/);
  assert.match(invoice, /<Card title=\{`Total /);
  assert.match(invoice, /pricing\.subtotalCents > pricing\.amountCents/);
  assert.match(invoice, /disabled=\{busy \|\| checking \|\| !pricing\}/);
  assert.match(invoice, /!forPricing && ongoing && !jobName\.trim\(\)/);
});

test('iOS login, record forms and search lists use native keyboard insets without double padding', () => {
  const login = app.slice(app.indexOf('if (!session) return'), app.indexOf('return <><StatusBar'));
  assert.match(login, /<ScrollView automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive"/);
  assert.match(login, /keyboardShouldPersistTaps="handled"/);
  assert.match(login, /accessibilityLabel="Admin email"/);
  assert.match(login, /accessibilityLabel="Admin password"/);
  const list = workspace.slice(workspace.indexOf('<FlatList data={rows}'), workspace.indexOf('<Modal visible='));
  assert.match(list, /automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive"/);
  assert.match(list, /keyboardShouldPersistTaps="handled"/);
  const sheet = workspace.slice(workspace.indexOf('function RecordSheet('), workspace.indexOf('function ContractorDetail('));
  assert.match(sheet, /<ScrollView automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive"/);
  assert.match(sheet, /keyboardShouldPersistTaps="handled"/);
  for (const editor of ['ClientLoginEditor', 'ClientEditor', 'InvoiceEditor', 'ContractEditor', 'ContractorEditor']) {
    assert.ok(sheet.includes(`<${editor}`), `${editor} shares the keyboard-adjusting scroll view`);
  }
  assert.doesNotMatch(app + workspace, /KeyboardAvoidingView|keyboardVerticalOffset/);
});

test('tab creation, search and filters scroll inside the list while only navigation stays above it', () => {
  const header = workspace.slice(workspace.indexOf('<SafeAreaView style={{ flex: 1'), workspace.indexOf("section === 'overview' ?"));
  assert.match(header, /<SectionNavigation /);
  assert.doesNotMatch(header, /kindForSection\(section\)|label="Status filter"|label="Client filter"|<Field label=\{`Search/);
  const list = workspace.slice(workspace.indexOf('<FlatList data={rows}'), workspace.indexOf('<Modal visible='));
  const listHeader = list.slice(list.indexOf('ListHeaderComponent='), list.indexOf('ListEmptyComponent='));
  assert.match(listHeader, /label=\{`New /);
  assert.match(listHeader, /<Field label=\{`Search /);
  assert.match(listHeader, /label="Status filter"/);
  assert.match(listHeader, /label="Client filter"/);
  assert.doesNotMatch(list, /stickyHeaderIndices/);
});

test('contractor details retain payouts and reporting but no invoice navigation', () => {
  const detail = workspace.slice(workspace.indexOf('function ContractorDetail('));
  assert.doesNotMatch(detail, /openInvoice|label="View invoice|router\./);
  assert.match(detail, /Mark contractor payout paid/);
  assert.match(detail, /Invoice-based earnings/);
  assert.match(detail, /paymentDate\(payment, snapshot\.invoices\)/);
});

test('only opted-in builds show invoice-scoped Tap to Pay actions and native-build guidance', () => {
  assert.match(workspace, /\{props\.invoiceActions\(invoice\)\}/);
  const actions = app.slice(app.indexOf('invoiceActions={invoice =>'));
  assert.match(actions, /terminalEnabled && isPayable\(invoice\)/);
  assert.match(actions, /<TapToPay key=\{invoice\.id\} invoice=\{invoice\}/);
  assert.match(actions, /tapToPayEnabled && isPayable\(invoice\) \? <Action label="Tap to Pay on iPhone"/);
  assert.match(actions, /Expo Go cannot collect contactless payments/);
  assert.match(terminal, /const path = `\/api\/terminal\/invoices\/\$\{encodeURIComponent\(invoice\.id\)\}`/);
  assert.match(terminal, /<Button label="Tap to Pay on iPhone"/);
  const contractor = workspace.slice(workspace.indexOf('function ContractorDetail('));
  assert.doesNotMatch(contractor, /TapToPay|Tap to Pay/);
});
