import { createContext, lazy, Suspense, useContext, useEffect, useEffectEvent, useRef, useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { ActivityIndicator, Alert, Animated, AppState, Easing, Keyboard, NativeModules, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Image } from 'expo-image';
import * as SecureStore from 'expo-secure-store';
import * as LocalAuthentication from 'expo-local-authentication';
import Constants from 'expo-constants';
import { fetch as expoFetch } from 'expo/fetch';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Slot, usePathname } from 'expo-router';
import { ApiError, assertStripePaymentUrl, createApi, isPayable } from './src/api';
import type { RequestOptions } from './src/api';
import type { Client, Contract, ContractorRecords, Invoice, Session, Snapshot, Summary } from './src/models';
import { createBiometricGrace, readBiometricCredential, readSession, showLoadingScreen, trackBiometricForeground, waitForBiometricPromptReturn } from './src/session';
import AdminWorkspace from './src/admin-workspace';
import { adminSections, invoicePdfDownloadName, pdfShareFilename } from './src/admin-data';

const API_ORIGIN = process.env.EXPO_PUBLIC_API_URL || 'https://api.stickman-handyman.com';
const request = createApi(API_ORIGIN, expoFetch);
const SESSION_KEY = 'stickman-admin-session';
const BIOMETRIC_SESSION_KEY = 'stickman-admin-biometric-session';
const BIOMETRIC_ENABLED_KEY = 'stickman-admin-biometric-enabled';
const biometricOptions: SecureStore.SecureStoreOptions = {
  requireAuthentication: true,
  keychainService: 'stickman-admin-biometric',
  authenticationPrompt: 'Unlock your Stickman Handyman admin session',
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};
const isExpoGo = Constants.appOwnership === 'expo';
const tapToPayEnabled = process.env.EXPO_PUBLIC_TAP_TO_PAY_ENABLED === 'true';
const terminalEnabled = tapToPayEnabled
  && !isExpoGo && Boolean(NativeModules.StripeTerminalReactNative);
const TapToPay = lazy(() => import('./src/TapToPay'));
const AdminContent = createContext<ReactNode>(null);
let pdfShareSequence = 0;
type IconName = ComponentProps<typeof Ionicons>['name'];

function Action({ label, icon, onPress, disabled = false, secondary = false }: { label: string; icon: IconName; onPress: () => void; disabled?: boolean; secondary?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} style={[styles.action, secondary && styles.secondary, disabled && styles.disabled]}>
    <Ionicons name={icon} size={19} color={secondary ? '#202020' : '#fff'} /><Text style={[styles.actionText, secondary && styles.secondaryText]}>{label}</Text>
  </Pressable>;
}

function useAdminContent() {
  const [session, setSession] = useState<Session | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const [starting, setStarting] = useState(true);
  const [biometricEnabled, setBiometricEnabled] = useState(false);
  const [locked, setLocked] = useState(false);
  const lockedRef = useRef(false);
  const [foregroundActive, setForegroundActive] = useState(AppState.currentState === 'active');
  const [autoUnlockPending, setAutoUnlockPending] = useState(false);
  const [unlockFailed, setUnlockFailed] = useState(false);
  const unlockRunning = useRef(false);
  const biometricGrace = useRef(createBiometricGrace());
  const biometricTokenRef = useRef<string | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const refreshSequence = useRef(0);
  const section = usePathname().split('/')[1];
  const tab = adminSections.find(item => item.id === section)?.id || 'overview';

  function acceptSession(value: Session | null) { sessionRef.current = value; setSession(value); }
  function lock(value: boolean) { if (value) Keyboard.dismiss(); lockedRef.current = value; setLocked(value); }
  async function clearSession() {
    refreshSequence.current += 1;
    biometricGrace.current.clear();
    setAutoUnlockPending(false);
    biometricTokenRef.current = null;
    acceptSession(null); setSnapshot(null); setPassword('');
    if (biometricEnabled) lock(true);
    await SecureStore.deleteItemAsync(SESSION_KEY);
    await SecureStore.deleteItemAsync(BIOMETRIC_SESSION_KEY, biometricOptions);
    await SecureStore.deleteItemAsync(BIOMETRIC_ENABLED_KEY);
    lock(false); setBiometricEnabled(false);
  }
  async function expireSession() {
    refreshSequence.current += 1;
    const backgroundResumePending = biometricGrace.current.hasPendingResume();
    biometricGrace.current.clear();
    biometricTokenRef.current = null;
    sessionRef.current = null;
    setPassword('');
    if (!biometricEnabled) { setSession(null); setSnapshot(null); }
    if (biometricEnabled) {
      if (!lockedRef.current || backgroundResumePending) setAutoUnlockPending(true);
      lock(true);
    }
    else lock(false);
    await SecureStore.deleteItemAsync(SESSION_KEY);
  }
  useEffect(() => {
    void (async () => {
      try {
        if (await SecureStore.getItemAsync(BIOMETRIC_ENABLED_KEY) === 'true') {
          setBiometricEnabled(true); setAutoUnlockPending(true); lock(true); return;
        }
        const stored = await SecureStore.getItemAsync(SESSION_KEY);
        if (stored) {
          const value = readSession(stored, API_ORIGIN);
          if (value) {
            await request('/api/auth/me', value.token); acceptSession(value);
          } else await SecureStore.deleteItemAsync(SESSION_KEY);
        }
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : 'Unable to restore the saved session.');
        if (failure instanceof ApiError && failure.status === 401) {
          try { await clearSession(); }
          catch (storageFailure) { setError(storageFailure instanceof Error ? storageFailure.message : 'Unable to remove the expired session.'); }
        }
      }
      finally { setStarting(false); }
    })();
  }, []);

  async function authenticated<Result>(path: string, options: RequestOptions = {}) {
    if (lockedRef.current) throw new Error('Unlock the app before continuing.');
    const active = sessionRef.current;
    if (!active || active.expiresAt <= Date.now()) { await expireSession(); throw new ApiError('Your session expired. Unlock or sign in again.', 401); }
    try {
      const result = await request<Result>(path, active.token, options);
      if (lockedRef.current || sessionRef.current?.token !== active.token || active.expiresAt <= Date.now()) {
        throw new Error('Your session changed during the request. Unlock or sign in again and refresh to check whether the action completed.');
      }
      return result;
    }
    catch (failure) {
      if (failure instanceof ApiError && failure.status === 401 && sessionRef.current?.token === active.token) await expireSession();
      throw failure;
    }
  }

  async function refresh() {
    const active = sessionRef.current;
    if (!active) return;
    const sequence = ++refreshSequence.current;
    setRefreshing(true); setError('');
    try {
      const [summary, clients, invoices, contracts, contractors] = await Promise.all([
        authenticated<{ summary: Summary }>('/api/dashboard/summary'), authenticated<{ clients: Client[] }>('/api/clients'),
        authenticated<{ invoices: Invoice[] }>('/api/invoices'), authenticated<{ contracts: Contract[] }>('/api/contracts'),
        authenticated<ContractorRecords>('/api/contractors'),
      ]);
      if (sequence === refreshSequence.current && sessionRef.current?.token === active.token) setSnapshot({ summary: summary.summary, clients: clients.clients, invoices: invoices.invoices, contracts: contracts.contracts, contractors: contractors.contractors, payments: contractors.payments, ownerHours: contractors.ownerHours });
    } catch (failure) { if (sequence === refreshSequence.current) setError(failure instanceof Error ? failure.message : 'Unable to load records.'); }
    finally { if (sequence === refreshSequence.current) setRefreshing(false); }
  }
  const refreshOnSession = useEffectEvent(refresh);
  const clearOnExpiry = useEffectEvent(expireSession);
  useEffect(() => {
    if (!session) return;
    void refreshOnSession();
    const timer = setTimeout(() => { void clearOnExpiry().catch(failure => setError(failure instanceof Error ? failure.message : 'Unable to remove the expired session.')); }, Math.min(session.expiresAt - Date.now(), 2147483647));
    return () => clearTimeout(timer);
  }, [session]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      setForegroundActive(state === 'active');
      if (biometricEnabled && state === 'background') {
        const resumeWithoutScan = biometricGrace.current.background(!lockedRef.current, unlockRunning.current, sessionRef.current, Date.now());
        if (!resumeWithoutScan) biometricTokenRef.current = null;
        lock(true);
        if (!unlockRunning.current) setAutoUnlockPending(!resumeWithoutScan);
      } else if (biometricEnabled && state === 'active') {
        const resume = biometricGrace.current.foreground(sessionRef.current, Date.now());
        if (resume === 'resume') {
          setAutoUnlockPending(false);
          lock(false);
        } else if (resume === 'authenticate') {
          biometricTokenRef.current = null;
          setAutoUnlockPending(true);
        }
      }
    });
    setForegroundActive(AppState.currentState === 'active');
    return () => subscription.remove();
  }, [biometricEnabled]);

  async function enableBiometrics() {
    const active = sessionRef.current;
    if (!active) return;
    let foreground: ReturnType<typeof trackBiometricForeground> | undefined;
    setBusy(true); setError('');
    try {
      if (isExpoGo) throw new Error('Face ID requires an installed native development build, not Expo Go.');
      if (!await LocalAuthentication.hasHardwareAsync() || !await LocalAuthentication.isEnrolledAsync()) {
        throw new Error('Set up Face ID or Touch ID in iPhone Settings first.');
      }
      const result = await LocalAuthentication.authenticateAsync({ promptMessage: 'Enable biometric unlock', disableDeviceFallback: true });
      if (!result.success) throw new Error(`Biometric setup was not completed (${result.error}).`);
      const authenticatedAt = Date.now();
      if (sessionRef.current?.token !== active.token || active.expiresAt <= Date.now()) throw new Error('Sign in again before enabling biometric unlock.');
      if (!await waitForBiometricPromptReturn(AppState) || AppState.currentState !== 'active') throw new Error('Keep the app open and try enabling Face ID again.');
      foreground = trackBiometricForeground(AppState);
      const credential = await request<{ token: string }>('/api/auth/biometric/enroll', active.token, { method: 'POST' });
      try {
        if (!foreground.isActive() || sessionRef.current?.token !== active.token || active.expiresAt <= Date.now()) {
          throw new Error('Keep the app open and try enabling Face ID again.');
        }
        await SecureStore.setItemAsync(BIOMETRIC_SESSION_KEY, JSON.stringify({ kind: 'biometric', token: credential.token, origin: API_ORIGIN }), biometricOptions);
        await SecureStore.setItemAsync(BIOMETRIC_ENABLED_KEY, 'true');
      } catch (failure) {
        try { await request('/api/auth/biometric/revoke', credential.token, { method: 'POST' }); }
        catch { throw new Error('Face ID setup failed and the new credential could not be revoked. Sign in again and contact support.'); }
        throw failure;
      }
      biometricTokenRef.current = credential.token;
      setBiometricEnabled(true);
      try { await SecureStore.deleteItemAsync(SESSION_KEY); }
      finally {
        if (!await foreground.waitForActive() || !foreground.isActive()) { biometricTokenRef.current = null; lock(true); setAutoUnlockPending(true); }
        else biometricGrace.current.authenticated(authenticatedAt);
      }
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to enable biometric unlock.'); }
    finally { foreground?.dispose(); setBusy(false); }
  }

  async function unlockSession() {
    if (unlockRunning.current || !lockedRef.current || AppState.currentState !== 'active') return;
    unlockRunning.current = true;
    biometricGrace.current.clear();
    setAutoUnlockPending(false);
    setUnlockFailed(false);
    let foreground: ReturnType<typeof trackBiometricForeground> | undefined;
    setBusy(true); setError('');
    try {
      if (isExpoGo) throw new Error('Open the installed native app to use biometric unlock, or sign in with your password.');
      const stored = await SecureStore.getItemAsync(BIOMETRIC_SESSION_KEY, biometricOptions);
      if (!stored) throw new Error('Your saved biometric session is unavailable. Sign in with your password again.');
      const authenticatedAt = Date.now();
      const credential = readBiometricCredential(stored, API_ORIGIN);
      const legacy = credential ? null : readSession(stored, API_ORIGIN);
      if (!credential && !legacy) throw new Error('Your session expired. Sign in with your password again.');
      if (!await waitForBiometricPromptReturn(AppState) || AppState.currentState !== 'active') {
        throw new Error('Keep the app open and try Face ID / Touch ID again.');
      }
      foreground = trackBiometricForeground(AppState);
      let value: Session;
      if (credential) {
        const renewed = await request<Omit<Session, 'origin'>>('/api/auth/biometric/refresh', credential.token, { method: 'POST' });
        const parsed = readSession(JSON.stringify({ ...renewed, origin: API_ORIGIN }), API_ORIGIN);
        if (!parsed) throw new Error('The renewed session has expired. Sign in with your password again.');
        value = parsed;
      } else {
        if (!legacy) throw new Error('Your session expired. Sign in with your password again.');
        await request('/api/auth/me', legacy.token);
        value = legacy;
      }
      if (!await foreground.waitForActive() || !foreground.isActive()) {
        throw new Error('Keep the app open and try Face ID / Touch ID again.');
      }
      if (value.expiresAt <= Date.now()) throw new Error('Your session expired. Sign in with your password again.');
      if (credential) biometricTokenRef.current = credential.token;
      else {
        const enrolled = await request<{ token: string }>('/api/auth/biometric/enroll', value.token, { method: 'POST' });
        try {
          await SecureStore.setItemAsync(BIOMETRIC_SESSION_KEY, JSON.stringify({ kind: 'biometric', token: enrolled.token, origin: API_ORIGIN }), biometricOptions);
        } catch (failure) {
          try { await request('/api/auth/biometric/revoke', enrolled.token, { method: 'POST' }); }
          catch { throw new Error('Face ID upgrade failed and the new credential could not be revoked. Sign in again and contact support.'); }
          throw failure;
        }
        if (!foreground.isActive()) throw new Error('Keep the app open and try Face ID / Touch ID again.');
        biometricTokenRef.current = enrolled.token;
      }
      if (session && session.admin.id !== value.admin.id) setSnapshot(null);
      biometricGrace.current.authenticated(authenticatedAt);
      lock(false); acceptSession(value);
    } catch (failure) {
      setUnlockFailed(true);
      setError(failure instanceof Error ? failure.message : 'Unable to unlock the app.');
    } finally { foreground?.dispose(); unlockRunning.current = false; setBusy(false); }
  }

  const automaticUnlock = useEffectEvent(unlockSession);
  useEffect(() => {
    if (!starting && biometricEnabled && locked && foregroundActive && autoUnlockPending && !busy) {
      void automaticUnlock();
    }
  }, [starting, biometricEnabled, locked, foregroundActive, autoUnlockPending, busy]);

  async function signIn() {
    setBusy(true); setError('');
    try {
      const result = await request<Omit<Session, 'origin'>>('/api/auth/login', undefined, { method: 'POST', body: { email: email.trim(), password } });
      const next = { ...result, origin: API_ORIGIN };
      try { await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(next)); }
      catch (failure) { await request('/api/auth/logout', next.token, { method: 'POST' }).catch(() => {}); throw failure; }
      setPassword(''); acceptSession(next);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to sign in.'); }
    finally { setBusy(false); }
  }
  async function signOut() {
    const active = sessionRef.current;
    const biometricToken = biometricTokenRef.current;
    setBusy(true);
    try {
      if (biometricToken) await request('/api/auth/biometric/revoke', biometricToken, { method: 'POST' });
      if (active) await request('/api/auth/logout', active.token, { method: 'POST' });
    }
    catch { Alert.alert('Signed out on this phone', 'The server could not revoke your session or biometric credential. Change your password to revoke biometric access, or it will expire after 30 days of inactivity.'); }
    finally {
      try { await clearSession(); }
      catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to remove the saved session.'); }
      finally { setBusy(false); }
    }
  }
  async function sharePaymentLink(selected: Invoice) {
    setBusy(true);
    try {
      const result = await authenticated<{ url: string }>('/api/invoices/' + encodeURIComponent(selected.id) + '/payment-link', { method: 'POST' });
      await Share.share({ message: assertStripePaymentUrl(result.url) });
    } catch (failure) { Alert.alert('Payment link unavailable', failure instanceof Error ? failure.message : 'Try again later.'); }
    finally { setBusy(false); }
  }
  async function sharePdf(path: string, filename: string) {
    let shareDirectory: string | null = null;
    setBusy(true);
    try {
      const active = sessionRef.current;
      if (lockedRef.current || !active || active.expiresAt <= Date.now()) throw new Error('Unlock or sign in again before opening this document.');
      if (!path.startsWith('/api/')) throw new Error('Invalid document path.');
      if (!FileSystem.cacheDirectory || !(await Sharing.isAvailableAsync())) throw new Error('PDF sharing is unavailable on this device.');
      const directory = `${FileSystem.cacheDirectory}pdf-share-${Date.now()}-${++pdfShareSequence}/`;
      await FileSystem.makeDirectoryAsync(directory);
      shareDirectory = directory;
      const file = `${directory}${pdfShareFilename(filename)}`;
      if (lockedRef.current || sessionRef.current?.token !== active.token || active.expiresAt <= Date.now()) throw new Error('Unlock the app before downloading this document.');
      const result = await FileSystem.downloadAsync(`${API_ORIGIN}${path}`, file, { headers: { Authorization: `Bearer ${active.token}` } });
      if (result.status === 401) { if (sessionRef.current?.token === active.token) await expireSession(); throw new Error('Your session expired. Unlock or sign in again.'); }
      if (result.status !== 200) throw new Error('The document PDF could not be loaded.');
      if (lockedRef.current || sessionRef.current?.token !== active.token || active.expiresAt <= Date.now()) throw new Error('Unlock the app before sharing this document.');
      await Sharing.shareAsync(file, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf' });
    } finally {
      try { if (shareDirectory) await FileSystem.deleteAsync(shareDirectory, { idempotent: true }); }
      finally { setBusy(false); }
    }
  }
  async function uploadPdf(path: string, uri: string) {
    const active = sessionRef.current;
    if (lockedRef.current || !active || active.expiresAt <= Date.now()) throw new Error('Unlock or sign in again before uploading.');
    if (!path.startsWith('/api/contracts/')) throw new Error('Invalid upload path.');
    const result = await FileSystem.uploadAsync(`${API_ORIGIN}${path}`, uri, {
      httpMethod: 'POST', uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
      headers: { Authorization: `Bearer ${active.token}`, 'Content-Type': 'application/pdf' },
    });
    if (result.status === 401) { if (sessionRef.current?.token === active.token) await expireSession(); throw new Error('Your session expired. Unlock or sign in again.'); }
    if (result.status < 200 || result.status >= 300) {
      let message = `PDF upload failed (${result.status}).`;
      try { const payload = JSON.parse(result.body); if (typeof payload.error === 'string') message = payload.error; }
      catch { /* Non-JSON errors retain the HTTP status. */ }
      throw new Error(message);
    }
  }
  async function shareInvoicePdf(invoice: Invoice) {
    setBusy(true);
    try {
      await sharePdf(`/api/invoices/${encodeURIComponent(invoice.id)}/pdf`, invoicePdfDownloadName(invoice.invoiceNumber));
    } catch (failure) { Alert.alert('PDF unavailable', failure instanceof Error ? failure.message : 'Try again later.'); }
    finally { setBusy(false); }
  }

  const brand = <View><Text style={styles.brandName}>Stickman Handyman</Text><Text style={styles.caption}>ADMIN · {API_ORIGIN === 'https://api.stickman-handyman.com' ? 'LIVE ACCOUNT' : 'TEST ACCOUNT'}</Text></View>;
  let cover: ReactNode = null;
  if (showLoadingScreen(starting, locked, autoUnlockPending, unlockRunning.current)) {
    cover = <View style={styles.launch} accessibilityRole="progressbar" accessibilityLabel="Loading Stickman Handyman">
      <StatusBar style="dark" /><View style={styles.launchLogo}>
        <Image source={require('./assets/logo.png')} style={StyleSheet.absoluteFill} contentFit="contain" />
        <LoadingRing />
      </View>
    </View>;
  } else if (locked) cover = <SafeAreaView style={styles.screen}><View style={styles.login}>
    {brand}<Text style={styles.loginTitle}>Unlock admin access</Text>
    <Text style={styles.detail}>{autoUnlockPending || busy ? 'Unlocking with Face ID or Touch ID…' : 'Use Face ID or Touch ID to unlock your saved session.'}</Text>
    {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
    {!autoUnlockPending && !busy ? <Action label="Unlock with Face ID / Touch ID" icon="lock-closed-outline" onPress={() => { void unlockSession(); }} /> : null}
    {unlockFailed && !autoUnlockPending && !busy ? <><View style={styles.spacer} /><Action label="Use email and password" icon="log-in-outline" secondary onPress={() => {
      setBusy(true);
      void clearSession().catch(failure => setError(failure instanceof Error ? failure.message : 'Unable to clear the saved session.')).finally(() => setBusy(false));
    }} /></> : null}
    {busy ? <ActivityIndicator style={styles.loading} /> : null}
  </View></SafeAreaView>;
  else if (!session) cover = <SafeAreaView style={styles.screen}><StatusBar style="dark" /><ScrollView automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" contentContainerStyle={styles.login} keyboardShouldPersistTaps="handled">
    {brand}<Text style={styles.loginTitle}>Admin sign in</Text>
    <Text style={styles.label}>Email</Text><TextInput selectionColor="#444" cursorColor="#222" selectionHandleColor="#444" style={styles.input} value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" textContentType="username" accessibilityLabel="Admin email" />
    <Text style={styles.label}>Password</Text><TextInput selectionColor="#444" cursorColor="#222" selectionHandleColor="#444" style={styles.input} value={password} onChangeText={setPassword} secureTextEntry textContentType="password" autoCapitalize="none" accessibilityLabel="Admin password" />
    {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
    <Action label={busy ? 'Signing in…' : 'Sign in'} icon="log-in-outline" disabled={busy || !email.trim() || !password} onPress={() => { void signIn(); }} />
  </ScrollView></SafeAreaView>;

  return <View style={styles.root}>{session ? <View style={StyleSheet.absoluteFill}><StatusBar style="dark" /><AdminWorkspace key={session.admin.id} snapshot={snapshot} refreshing={refreshing} error={error} section={tab} request={authenticated} apiOrigin={API_ORIGIN} refresh={refresh} operationBusy={busy}
    locked={locked} lockScreen={locked ? cover : null}
    signOut={() => Alert.alert('Sign out?', session.admin.email, [{ text: 'Cancel', style: 'cancel' }, { text: 'Sign out', onPress: () => { void signOut(); } }])}
    shareDocument={sharePdf} uploadDocument={uploadPdf}
    settings={<><Text style={styles.caption}>{API_ORIGIN === 'https://api.stickman-handyman.com' ? 'LIVE ACCOUNT' : 'TEST ACCOUNT'}</Text>
      <Action label={biometricEnabled ? 'Lock app' : 'Enable Face ID / Touch ID'} icon="lock-closed-outline" secondary disabled={busy} onPress={() => { if (biometricEnabled) { biometricGrace.current.clear(); lock(true); } else void enableBiometrics(); }} />
      <Text style={styles.detail}>Tap to Pay: {terminalEnabled ? 'Open an unpaid invoice to connect and collect payment.' : 'Requires an entitled native build and Stripe Terminal setup.'}</Text></>}
    invoiceActions={invoice => <>
      <Action label="Share invoice PDF" icon="document-attach-outline" secondary disabled={busy} onPress={() => { void shareInvoicePdf(invoice); }} />
      <Action label="Share Stripe payment link" icon="link-outline" disabled={busy || !isPayable(invoice)} onPress={() => { void sharePaymentLink(invoice); }} />
      {terminalEnabled && isPayable(invoice) ? <Suspense fallback={<ActivityIndicator />}>
        <TapToPay key={invoice.id} invoice={invoice} request={authenticated} disabled={busy} onBusyChange={setBusy} onPaid={paid => { setSnapshot(previous => previous ? { ...previous, invoices: previous.invoices.map(item => item.id === paid.id ? paid : item) } : previous); void refresh(); }} />
      </Suspense> : tapToPayEnabled && isPayable(invoice) ? <Action label="Tap to Pay on iPhone" icon="card-outline" secondary disabled={busy} onPress={() => Alert.alert('Tap to Pay requires a native build', 'Open the entitled iPhone development build with Tap to Pay enabled and Stripe Terminal configured. Expo Go cannot collect contactless payments. You can share this invoice’s Stripe payment link in the meantime.')} /> : null}
      {busy ? <ActivityIndicator style={styles.loading} /> : null}
    </>} /></View> : null}{cover}</View>;
}

function LoadingRing() {
    const rotation = useRef(new Animated.Value(0)).current;
    useEffect(() => {
      const animation = Animated.loop(Animated.timing(rotation, { toValue: 1, duration: 900, easing: Easing.linear, useNativeDriver: true, isInteraction: false }));
      animation.start();
      return () => animation.stop();
    }, [rotation]);
    return <Animated.View style={[styles.launchSpinner, { transform: [{ rotate: rotation.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] }]} />;
}

export function AdminScreen() { return useContext(AdminContent); }

export default function App() {
  const content = useAdminContent();
  return <SafeAreaProvider><AdminContent value={content}><Slot /></AdminContent></SafeAreaProvider>;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  screen: { flex: 1, backgroundColor: '#f6f6f6' },
  launch: { flex: 1, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  launchLogo: { width: 200, height: 204 },
  launchSpinner: { position: 'absolute', top: 222, alignSelf: 'center', width: 22, height: 22, borderWidth: 2, borderColor: '#000', borderTopColor: 'transparent', borderRadius: 11 },
  brandName: { fontSize: 17, fontWeight: '700', color: '#202020' }, caption: { fontSize: 10, color: '#777', marginTop: 4 },
  login: { flexGrow: 1, padding: 26, justifyContent: 'center' }, loginTitle: { fontSize: 28, fontWeight: '700', marginTop: 40, marginBottom: 24, color: '#202020' },
  label: { fontSize: 13, fontWeight: '600', marginBottom: 8, color: '#444' }, input: { minHeight: 50, backgroundColor: '#fff', borderWidth: 1, borderColor: '#d3d3d3', borderRadius: 6, padding: 12, fontSize: 16, marginBottom: 20, color: '#202020' },
  action: { minHeight: 44, paddingVertical: 9, paddingHorizontal: 16, borderRadius: 10, backgroundColor: '#1f2937', flexDirection: 'row', gap: 10, justifyContent: 'center', alignItems: 'center' }, actionText: { color: '#fff', fontSize: 14, fontWeight: '600', flexShrink: 1 }, secondary: { backgroundColor: 'transparent', borderWidth: 1, borderColor: '#d7d7d7' }, secondaryText: { color: '#1f2937' }, disabled: { opacity: 0.45 },
  detail: { fontSize: 13, color: '#727272', marginTop: 5, lineHeight: 19 },
  error: { color: '#9e2929', fontSize: 14, marginBottom: 12, lineHeight: 20 }, loading: { marginTop: 20 }, spacer: { height: 16 },
});
