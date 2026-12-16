import { rememberedMfaCopy } from '../../lib/remembered-mfa-copy';
import { readRememberedMfa, saveRememberedMfa } from './remembered-mfa';
import { authenticatorSetupUri } from '../../lib/authenticator-setup';
import { signInWithMicrosoft } from './entra-auth';
import { useEffect, useRef, useState } from 'react';
import { useMicrosoftLogin } from './use-microsoft-login';
import { fetch as nativeFetch } from 'expo/fetch';
import { AppState, Linking, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Redirect, router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { beginSignIn, assertAuthGeneration, completeInternalSignIn } from './auth';
import { useCompanyConnection, companyCopy } from './company-connection';
import { verifyCompanyServer } from './connection-probe';
import { config, configProblem, runtimeConnections } from './config';
import { internalAuthRequest, InternalSignInError, type InternalReply } from './internal-auth';
import { useSession } from './session';
import { Button, colors } from './ui';
import { appLocale } from './i18n';
import authCopy from './internal-auth-copy.json';

export function InternalSignIn() {
  const company = useCompanyConnection(), session = useSession();
  const passwordField = useRef<TextInput>(null);
  const workplaceOrganization = company?.organization ?? '';
  const copy = authCopy[appLocale()];
  const rememberedCopy = rememberedMfaCopy(appLocale());
  const [rememberDevice, setRememberDevice] = useState(false);
  const loginAccount = useRef<{organization: string; username: string} | null>(null);
  const [step, setStep] = useState<InternalReply | null>(null), [organization, setOrganization] = useState('');
  const [username, setUsername] = useState(''), [password, setPassword] = useState(''), [confirmation, setConfirmation] = useState(''), [code, setCode] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [microsoftFailed,setMicrosoftFailed]=useState(false);
  const [availabilityRefresh,setAvailabilityRefresh]=useState(0);
  useEffect(()=>{const subscription=AppState.addEventListener('change',state=>{if(state==='active')setAvailabilityRefresh(value=>value+1);});return ()=>subscription.remove();},[]);
  const microsoftEnabled=useMicrosoftLogin(!step&&session.status!=='signedIn'?(workplaceOrganization||organization):'',
    config.authProvider==='internal'&&!configProblem()&&(!runtimeConnections||company)?config.apiUrl:null,nativeFetch,availabilityRefresh);
  const pending = useRef(false), owner = useRef<number | null>(null);
  async function finish(result: InternalReply) {
    if (owner.current === null || !result.access_token || !result.refresh_token) return;
    assertAuthGeneration(owner.current);
    await completeInternalSignIn({ access_token: result.access_token, refresh_token: result.refresh_token, expires_in: result.expires_in }, owner.current);
    await session.markSignedIn(owner.current); router.replace('/');
  }
  async function submit() {
    if (pending.current) return;
    if (step?.step === 'password' && password !== confirmation) { setError('passwordMismatch'); return; }
    pending.current = true; setBusy(true); setError('');
    const body: Record<string, string> = step ? { challenge: step.challenge!, ...(step.step === 'password' ? { password } : { code, ...(rememberDevice ? { rememberDevice: 'true' } : {}) }) } : { organization: workplaceOrganization || organization, username, password };
    setPassword(''); setConfirmation(''); setCode('');
    try {
      if (!step) {
        owner.current = beginSignIn();
        if (runtimeConnections && !company) throw new InternalSignInError('unavailable');
        if (company) await verifyCompanyServer(company,nativeFetch);
        assertAuthGeneration(owner.current);
        loginAccount.current = { organization: body.organization, username: body.username };
        const generation = owner.current;
        const token = await readRememberedMfa(body.organization, body.username, () => assertAuthGeneration(generation));
        assertAuthGeneration(generation);
        if (token) body.remembered_device = token;
      }
      const result = await internalAuthRequest(!step ? 'login' : step.step === 'password' ? 'password' : 'mfa', body, owner.current!);
      assertAuthGeneration(owner.current!);
      if (result.step === 'complete' && result.remembered_device_token && result.remembered_device_expires_in && loginAccount.current) {
        const account = loginAccount.current, generation = owner.current!;
        await saveRememberedMfa(account.organization, account.username, result.remembered_device_token, result.remembered_device_expires_in, () => assertAuthGeneration(generation));
        assertAuthGeneration(generation);
      }
      setStep(result);
      if (result.step === 'complete' && !result.recoveryCodes?.length) await finish(result);
    } catch (e) { setError(e instanceof InternalSignInError ? e.code : 'unavailable'); }
    finally { pending.current = false; setBusy(false); }
  }
  if (session.status === 'signedIn') return <Redirect href="/"/>;
  const errorText = copy.errors[error as keyof typeof copy.errors] || copy.errors.unavailable;
  const state = step?.step || 'login';
  const hasRecoveryCodes = Boolean(step?.recoveryCodes?.length);
  return <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" contentContainerStyle={styles.wrap}>
    <Text style={styles.brand}>AI HR</Text><Text accessibilityRole="header" style={styles.title}>{state === 'complete' && hasRecoveryCodes ? copy.codesTitle : state === 'password' ? copy.passwordTitle : state === 'enroll' ? copy.enrollTitle : state === 'mfa' ? copy.mfaTitle : copy.loginTitle}</Text>
    {company && <Text style={styles.body}>{company.name} · {new URL(company.apiOrigin).hostname}</Text>}
    {microsoftFailed&&<Text accessibilityRole="alert" style={styles.error}>{copy.microsoftError}</Text>}
    {error && <Text accessibilityRole="alert" style={styles.error}>{errorText}</Text>}
    {state === 'complete' ? <View style={styles.fields}>
      {hasRecoveryCodes && <><Text style={styles.body}>{copy.codesHelp}</Text><Text selectable style={styles.codes}>{step?.recoveryCodes?.join('\n')}</Text></>}
      <Button title={busy ? copy.working : hasRecoveryCodes ? copy.codesSaved : copy.signIn} onPress={() => {
        if (pending.current) return;
        pending.current = true; setBusy(true); setError('');
        void finish(step!).catch(() => setError('unavailable')).finally(() => { pending.current = false; setBusy(false); });
      }} disabled={busy}/>
    </View> : <View style={styles.fields}>
      {state === 'login' && <>
        <Text style={styles.body}>{workplaceOrganization ? copy.workplaceLoginHelp : copy.loginHelp}</Text>
        {workplaceOrganization ? <Text style={styles.body}>{copy.organization}: {workplaceOrganization}</Text> :
          <><Text>{copy.organization}</Text><TextInput accessibilityLabel={copy.organization} autoCapitalize="none" autoCorrect={false} maxLength={64} value={organization} onChangeText={setOrganization} style={styles.input} editable={!busy}/></>}
        <Text>{copy.username}</Text><TextInput accessibilityLabel={copy.username} returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => passwordField.current?.focus()} autoCapitalize="none" autoCorrect={false} autoComplete="username" maxLength={64} value={username} onChangeText={setUsername} style={styles.input} editable={!busy}/>
      </>}
      {(state === 'login' || state === 'password') && <>
        <Text>{state === 'login' ? copy.password : copy.newPassword}</Text><TextInput ref={passwordField} accessibilityLabel={state === 'login' ? copy.password : copy.newPassword} secureTextEntry autoCapitalize="none" autoCorrect={false} maxLength={128} autoComplete={state === 'login' ? 'current-password' : 'new-password'} value={password} onChangeText={setPassword} style={styles.input} editable={!busy}/>
        {state === 'password' && <><Text style={styles.body}>{copy.passwordHelp}</Text><Text>{copy.confirmation}</Text><TextInput accessibilityLabel={copy.confirmation} secureTextEntry autoCapitalize="none" autoCorrect={false} maxLength={128} value={confirmation} onChangeText={setConfirmation} style={styles.input} editable={!busy}/></>}
      </>}
      {state === 'enroll' && <>
        <Text style={styles.body}>{copy.enrollHelp}</Text>
        {step?.secret && <>
          <Text style={styles.body}>{copy.samePhoneHelp}</Text>
          <Button title={copy.openAuthenticator} kind="quiet" disabled={busy} onPress={() => {
            if (pending.current || !step.secret) return;
            setError('');
            const generation = owner.current;
            void Linking.openURL(authenticatorSetupUri(step.secret, step.account)).catch(() => {
              if (owner.current === generation) setError('authenticatorUnavailable');
            });
          }}/>
        </>}
        {step?.qr && <Image accessibilityLabel={copy.qrAlt} source={{ uri: step.qr }} style={styles.qr}/>}
        <Text>{copy.manualKey}</Text><Text selectable style={styles.key}>{step?.secret}</Text>
      </>}
      {(state === 'enroll' || state === 'mfa') && <><Text>{state === 'enroll' ? copy.code : copy.codeOrRecovery}</Text><TextInput accessibilityLabel={state === 'enroll' ? copy.code : copy.codeOrRecovery} autoCapitalize="characters" autoCorrect={false} autoComplete="one-time-code" maxLength={64} value={code} onChangeText={setCode} style={styles.input} editable={!busy}/></>}
      {(state === 'enroll' || state === 'mfa') && !!step?.rememberDays && <View style={styles.fields}>
        <Pressable accessibilityRole="checkbox" accessibilityLabel={rememberedCopy.rememberNative.replace('{days}', String(step.rememberDays))} accessibilityState={{checked:rememberDevice,disabled:busy}} disabled={busy} onPress={() => setRememberDevice(value => !value)} style={{minHeight:48,flexDirection:'row',alignItems:'center',gap:12}}>
          <Text>{rememberDevice ? '☑' : '☐'}</Text><Text style={{flex:1}}>{rememberedCopy.rememberNative.replace('{days}', String(step.rememberDays))}</Text>
        </Pressable><Text style={styles.body}>{rememberedCopy.personalOnly}</Text>
      </View>}
      <Button title={busy ? copy.working : state === 'login' ? copy.signIn : copy.continue} onPress={() => void submit()} disabled={busy || (state === 'login' && (!(workplaceOrganization || organization) || !username || !password)) || (state === 'password' && (!password || !confirmation)) || ((state === 'enroll' || state === 'mfa') && !code)}/>
      {state==='login'&&microsoftEnabled&&<Button title={copy.microsoft} disabled={busy||!(workplaceOrganization||organization)} onPress={()=>{
        if(pending.current)return;pending.current=true;setBusy(true);setMicrosoftFailed(false);setError('');
        const generation=beginSignIn();owner.current=generation;
        void(async()=>{if(runtimeConnections&&!company)throw Error();if(company)await verifyCompanyServer(company,nativeFetch);
          assertAuthGeneration(generation);if(await signInWithMicrosoft(workplaceOrganization||organization,generation)){await session.markSignedIn(generation);router.replace('/');}
        })().catch(()=>setMicrosoftFailed(true)).finally(()=>{pending.current=false;setBusy(false);});
      }}/>}
      {state === 'login' && <Button title={copy.forgot} kind="quiet" disabled={busy} onPress={() => void WebBrowser.openBrowserAsync(config.apiUrl + '/reset-password')}/>}
      {step && <Button title={copy.back} kind="quiet" disabled={busy} onPress={() => { beginSignIn(); owner.current = null; setStep(null); setRememberDevice(false); loginAccount.current = null; setPassword(''); setCode(''); setError(''); }}/>}
    </View>}
    <Button title={companyCopy().change} kind="quiet" disabled={busy} onPress={() => router.push('/company')}/>
  </ScrollView>;
}
const styles = StyleSheet.create({ wrap: { flexGrow: 1, justifyContent: 'center', padding: 24, paddingTop: 56, gap: 16, backgroundColor: colors.bg },
  brand: { color: colors.accent, fontSize: 15, fontWeight: '700' }, title: { fontSize: 27, fontWeight: '700', color: colors.text },
  body: { color: colors.muted, fontSize: 15, lineHeight: 23 }, fields: { gap: 12 }, input: { minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: 10, backgroundColor: colors.card, padding: 12, color: colors.text, fontSize: 16 },
  error: { color: colors.danger, fontSize: 15 }, key: { fontFamily: 'monospace', fontSize: 15, padding: 12, backgroundColor: colors.card }, codes: { fontFamily: 'monospace', fontSize: 12, lineHeight: 28 }, qr: { width: 224, height: 224, alignSelf: 'center', backgroundColor: '#fff' } });
