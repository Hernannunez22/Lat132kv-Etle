import {
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import { auth } from '../firebase';

export const DEFAULT_DRIVE_ROOT_FOLDER_ID = '1hRZXHfqmcFdhiHj2Fbx1IV9gCCVX7edw';
export const DEFAULT_ELENCOS_FOLDER_ID = '1Dmg0tKE6glZR0EYrjujzD_iJCZJnljrj';
export const DRIVE_READONLY_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
export const GOOGLE_DRIVE_SCOPES: string[] = [
  'https://www.googleapis.com/auth/drive.metadata.readonly',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.meet.readonly',
  'https://www.googleapis.com/auth/drive.appdata',
  'https://www.googleapis.com/auth/drive.scripts',
  'https://www.googleapis.com/auth/drive.metadata',
  'https://www.googleapis.com/auth/drive.install',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.activity',
  'https://www.googleapis.com/auth/drive.activity.readonly',
  'https://www.googleapis.com/auth/drive.apps.readonly',
  'https://www.googleapis.com/auth/drive.photos.readonly',
  'https://www.googleapis.com/auth/drive',
];

// Almacenamiento estricto SOLO EN MEMORIA para el access token OAuth (nunca en localStorage/sessionStorage)
let cachedAccessToken: string | null = null;
let tokenExpiresAt = 0;
let cachedAccountEmail: string | null = null;
let cachedAccountName: string | null = null;
let needsExplicitConsent = false;
let driveNeedsReauth = false;
let currentDriveExpiredNotice: string | null = null;

const driveTokenListeners = new Set<(token: string | null) => void>();
const driveExpiredNoticeListeners = new Set<(notice: string | null) => void>();
const driveNeedsReauthListeners = new Set<(val: boolean) => void>();

export function subscribeDriveNeedsReauth(cb: (val: boolean) => void): () => void {
  driveNeedsReauthListeners.add(cb);
  cb(driveNeedsReauth);
  return () => {
    driveNeedsReauthListeners.delete(cb);
  };
}

export function setDriveNeedsReauth(val: boolean) {
  driveNeedsReauth = val;
  for (const cb of driveNeedsReauthListeners) {
    try {
      cb(val);
    } catch {}
  }
}

export function getDriveNeedsReauth(): boolean {
  return driveNeedsReauth;
}

function notifyDriveTokenListeners(token: string | null) {
  for (const cb of driveTokenListeners) {
    try {
      cb(token);
    } catch {}
  }
}

function notifyDriveExpiredNoticeListeners(notice: string | null) {
  currentDriveExpiredNotice = notice;
  for (const cb of driveExpiredNoticeListeners) {
    try {
      cb(notice);
    } catch {}
  }
}

export function subscribeDriveToken(cb: (token: string | null) => void): () => void {
  driveTokenListeners.add(cb);
  return () => {
    driveTokenListeners.delete(cb);
  };
}

export function subscribeDriveExpiredNotice(cb: (notice: string | null) => void): () => void {
  driveExpiredNoticeListeners.add(cb);
  cb(currentDriveExpiredNotice);
  return () => {
    driveExpiredNoticeListeners.delete(cb);
  };
}

export function clearDriveExpiredNotice() {
  if (currentDriveExpiredNotice !== null) {
    notifyDriveExpiredNoticeListeners(null);
  }
}

export function setDriveExpiredNotice(notice: string | null) {
  notifyDriveExpiredNoticeListeners(notice);
}

export interface GoogleDriveAuthState {
  isSignedIn: boolean;
  hasDriveToken: boolean;
  uid: string | null;
  email: string | null;
  emailVerified: boolean;
  displayName: string | null;
}

export interface GoogleDriveTokenInfo {
  hasToken: boolean;
  expiresAt: number;
  remainingMinutes: number;
  accountEmail: string | null;
  accountName: string | null;
  needsExplicitConsent: boolean;
}

export function getGoogleDriveAccessToken(): string | null {
  if (!cachedAccessToken) return null;
  if (Date.now() >= tokenExpiresAt) {
    cachedAccessToken = null;
    tokenExpiresAt = 0;
    notifyDriveTokenListeners(null);
    if (auth.currentUser) {
      notifyDriveExpiredNoticeListeners(
        'El permiso temporal de Google Drive venció, pero tu sesión en la app sigue activa. Haz clic en «Renovar Drive» cuando necesites consultar archivos.'
      );
    }
    return null;
  }
  return cachedAccessToken;
}

export function getGoogleDriveTokenInfo(): GoogleDriveTokenInfo {
  const token = getGoogleDriveAccessToken();
  const remainingMs = token ? Math.max(0, tokenExpiresAt - Date.now()) : 0;
  return {
    hasToken: Boolean(token),
    expiresAt: token ? tokenExpiresAt : 0,
    remainingMinutes: token ? Math.max(1, Math.round(remainingMs / 60000)) : 0,
    accountEmail: token ? cachedAccountEmail || auth.currentUser?.email || null : cachedAccountEmail,
    accountName: token ? cachedAccountName || auth.currentUser?.displayName || null : cachedAccountName,
    needsExplicitConsent,
  };
}

export function markDriveConsentNeeded(flag = true) {
  needsExplicitConsent = flag;
}

export function clearGoogleDriveAccessToken() {
  cachedAccessToken = null;
  tokenExpiresAt = 0;
  cachedAccountEmail = null;
  cachedAccountName = null;
  notifyDriveTokenListeners(null);
}

export function esErrorPopupBloqueado(err: unknown): boolean {
  const code = String((err as any)?.code || '').toLowerCase();
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return (
    code === 'auth/popup-blocked' ||
    msg.includes('popup-blocked') ||
    msg.includes('popup blocked') ||
    msg.includes('ventana emergente')
  );
}

export function esErrorPermisoOAuthDrive(err: unknown): boolean {
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return (
    msg.includes('401') ||
    msg.includes('unauthorized') ||
    msg.includes('invalid credentials') ||
    msg.includes('invalid_token') ||
    msg.includes('expir') ||
    msg.includes('autenticación') ||
    msg.includes('insufficient') ||
    msg.includes('permiso') ||
    msg.includes('scope') ||
    (msg.includes('403') && msg.includes('drive'))
  );
}

function normalizarErrorAuthGoogle(err: any): Error {
  const code = String(err?.code || '').toLowerCase();
  const rawMsg = String(err?.message || '');

  if (esErrorPopupBloqueado(err)) {
    const out = new Error(
      'El navegador o el visor embebido bloqueó la ventana emergente de Google (auth/popup-blocked). ' +
        'Permite las ventanas emergentes en la barra de direcciones o abre la app en una pestaña independiente y vuelve a intentarlo.'
    ) as Error & { code?: string };
    out.code = 'auth/popup-blocked';
    return out;
  }

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    const out = new Error(
      'Se cerró la ventana de Google antes de completar el inicio de sesión.'
    ) as Error & { code?: string };
    out.code = code;
    return out;
  }

  if (code === 'auth/unauthorized-domain') {
    const out = new Error(
      `Este dominio (${typeof window !== 'undefined' ? window.location.hostname : ''}) no está autorizado en Firebase Authentication -> Authorized domains.`
    ) as Error & { code?: string };
    out.code = code;
    return out;
  }

  if (
    rawMsg.toLowerCase().includes('access_denied') ||
    rawMsg.toLowerCase().includes('403') ||
    rawMsg.toLowerCase().includes('test')
  ) {
    const out = new Error(
      'Google bloqueó el acceso (Error 403: access_denied) porque la pantalla de consentimiento OAuth en Google Cloud está en modo "Prueba". El administrador debe agregar tu Gmail en Google Cloud Console → Pantalla de consentimiento OAuth → Usuarios de prueba (o publicar la app).'
    ) as Error & { code?: string };
    out.code = code || 'auth/access-denied';
    return out;
  }

  if (err instanceof Error) return err;
  return new Error(rawMsg || 'Error autenticando con Google.');
}

export async function signInWithGoogleDrive(options?: {
  forceConsent?: boolean;
  includeDriveScope?: boolean;
  loginHint?: string;
  silentPrompt?: boolean;
}): Promise<{
  user: User;
  accessToken: string | null;
}> {
  const provider = new GoogleAuthProvider();
  const wantDriveScope = options?.includeDriveScope !== false;
  if (wantDriveScope) {
    for (const scope of GOOGLE_DRIVE_SCOPES) {
      provider.addScope(scope);
    }
  }

  const shouldConsent = Boolean(options?.forceConsent || (wantDriveScope && needsExplicitConsent));
  const promptMode = options?.silentPrompt ? 'none' : shouldConsent ? 'consent' : 'select_account';
  const customParams: Record<string, string> = {
    prompt: promptMode,
    include_granted_scopes: 'true',
  };
  const hint = (
    options?.loginHint ||
    cachedAccountEmail ||
    (!shouldConsent ? auth.currentUser?.email || '' : '')
  ).trim();
  if (hint) {
    customParams.login_hint = hint;
  }
  provider.setCustomParameters(customParams);

  try {
    // Llamar SIEMPRE de forma directa sin esperas ni reintentos asíncronos previos para no perder el gesto del usuario (UserActivation).
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    const accessToken = credential?.accessToken || null;

    if (accessToken) {
      cachedAccessToken = accessToken;
      tokenExpiresAt = Date.now() + 50 * 60 * 1000;
      cachedAccountEmail = result.user.email || null;
      cachedAccountName = result.user.displayName || null;
      needsExplicitConsent = false;
      notifyDriveExpiredNoticeListeners(null);
      notifyDriveTokenListeners(accessToken);
    } else if (wantDriveScope) {
      needsExplicitConsent = true;
    }

    return {
      user: result.user,
      accessToken,
    };
  } catch (err: any) {
    throw normalizarErrorAuthGoogle(err);
  }
}

/**
 * Intenta renovar silenciosamente el token OAuth de Google Drive manteniendo intacta la sesión de Firebase.
 * Nunca cierra sesión de Firebase si el intento silencioso falla.
 */
export async function trySilentGoogleDriveRefresh(loginHint?: string): Promise<string | null> {
  const existing = getGoogleDriveAccessToken();
  if (existing) {
    setDriveNeedsReauth(false);
    return existing;
  }

  const user = auth.currentUser;
  const hasGoogleProvider = Boolean(
    user?.providerData?.some(p => p.providerId === 'google.com')
  );
  if (!user || !hasGoogleProvider) {
    return null;
  }

  try {
    const res = await signInWithGoogleDrive({
      silentPrompt: true,
      includeDriveScope: true,
      loginHint: loginHint || cachedAccountEmail || user.email || undefined,
    });
    if (res.accessToken) {
      setDriveNeedsReauth(false);
      return res.accessToken;
    }
    setDriveNeedsReauth(true);
    return null;
  } catch {
    setDriveNeedsReauth(true);
    return null;
  }
}

export async function ensureGoogleDriveAccessToken(forceConsent = false): Promise<string> {
  if (!forceConsent) {
    const current = getGoogleDriveAccessToken();
    if (current) {
      setDriveNeedsReauth(false);
      return current;
    }
  }

  // Un único popup directo en la cadena síncrona del clic: encadenar un segundo popup en catch() dispara auth/popup-blocked.
  try {
    const res = await signInWithGoogleDrive({
      forceConsent: forceConsent || needsExplicitConsent,
      includeDriveScope: true,
    });
    if (!res.accessToken) {
      needsExplicitConsent = true;
      setDriveNeedsReauth(true);
      throw new Error(
        'No se recibió el permiso de lectura de Google Drive. Vuelve a iniciar sesión y acepta la casilla de Google Drive.'
      );
    }
    setDriveNeedsReauth(false);
    return res.accessToken;
  } catch (err: any) {
    setDriveNeedsReauth(true);
    if (auth.currentUser && esErrorPopupBloqueado(err)) {
      notifyDriveExpiredNoticeListeners(
        'Tu sesión sigue activa, pero el acceso temporal a Google Drive requiere reautorización. Haz clic en «Reautorizar Drive».'
      );
    }
    throw err;
  }
}

/**
 * Ejecuta una operación contra Google Drive y, si falla por token expirado/HTTP 401 o falta de alcance (403),
 * intenta renovación silenciosa primero. Si requiere consentimiento interactivo (o es ejecución en segundo plano),
 * marca driveNeedsReauth = true sin intentar abrir popups automáticos.
 */
export async function runWithDriveToken<T>(
  fn: (token: string) => Promise<T>,
  initialToken?: string,
  isBackground = false
): Promise<T> {
  const firstToken = initialToken || getGoogleDriveAccessToken();
  if (!firstToken && isBackground) {
    const silent = await trySilentGoogleDriveRefresh();
    if (silent) {
      return await fn(silent);
    }
    setDriveNeedsReauth(true);
    const bgErr = new Error('Token de Google Drive expirado en segundo plano (requiere reautorización).');
    (bgErr as any).code = 'auth/drive-needs-reauth';
    throw bgErr;
  }

  const tokenToUse = firstToken || (isBackground ? null : await ensureGoogleDriveAccessToken(false));
  if (!tokenToUse) {
    setDriveNeedsReauth(true);
    const bgErr = new Error('No hay token activo de Google Drive.');
    (bgErr as any).code = 'auth/drive-needs-reauth';
    throw bgErr;
  }

  try {
    return await fn(tokenToUse);
  } catch (err: any) {
    if (!esErrorPermisoOAuthDrive(err)) {
      throw err;
    }
    const msg = String(err?.message || err || '').toLowerCase();
    const isScopeIssue =
      msg.includes('403') || msg.includes('scope') || msg.includes('insufficient') || msg.includes('permiso');
    if (isScopeIssue) {
      needsExplicitConsent = true;
    }
    const hintEmail = cachedAccountEmail || auth.currentUser?.email || undefined;
    clearGoogleDriveAccessToken();

    // Intentar renovación silenciosa primero sin popup
    const silentToken = await trySilentGoogleDriveRefresh(hintEmail);
    if (silentToken) {
      setDriveNeedsReauth(false);
      return await fn(silentToken);
    }

    // Si es lectura automática en segundo plano (o navegador bloquea popup / sin gesto de usuario), marcar driveNeedsReauth = true sin popup
    if (isBackground || esErrorPopupBloqueado(err) || !(navigator as any).userActivation?.hasActivated) {
      setDriveNeedsReauth(true);
      notifyDriveExpiredNoticeListeners(
        'El acceso temporal a Google Drive expiró en segundo plano y requiere reautorización interactiva. Haz clic en «Reautorizar Drive».'
      );
      const bgErr = new Error('Token de Google Drive expirado en segundo plano. Requiere reautorización manual.');
      (bgErr as any).code = 'auth/drive-needs-reauth';
      throw bgErr;
    }

    try {
      const retryRes = await signInWithGoogleDrive({
        forceConsent: true,
        includeDriveScope: true,
        loginHint: hintEmail,
      });
      if (!retryRes.accessToken) {
        setDriveNeedsReauth(true);
        throw err;
      }
      setDriveNeedsReauth(false);
      return await fn(retryRes.accessToken);
    } catch (popupErr: any) {
      setDriveNeedsReauth(true);
      if (auth.currentUser) {
        notifyDriveExpiredNoticeListeners(
          'Tu sesión en la app sigue activa, pero el permiso de Google Drive expiró y requiere renovación manual («Reautorizar Drive»).'
        );
      }
      if (esErrorPopupBloqueado(popupErr) || !(navigator as any).userActivation?.hasActivated) {
        const out = new Error(
          'Tu sesión de Google Drive venció y el navegador bloqueó el popup automático (auth/popup-blocked). Presiona «Reautorizar Drive».'
        ) as Error & { code?: string };
        out.code = 'auth/popup-blocked';
        throw out;
      }
      throw popupErr;
    }
  }
}

export async function signOutGoogleDrive(): Promise<void> {
  needsExplicitConsent = false;
  clearGoogleDriveAccessToken();
  try {
    await signOut(auth);
  } catch {
    // Ignorar error si aún no había sesión activa
  }
}

export function subscribeGoogleAuthState(
  callback: (state: GoogleDriveAuthState) => void
): () => void {
  try {
    return onAuthStateChanged(auth, user => {
      callback({
        isSignedIn: Boolean(user),
        hasDriveToken: Boolean(getGoogleDriveAccessToken()),
        uid: user?.uid || null,
        email: user?.email || null,
        emailVerified: Boolean(user?.emailVerified),
        displayName: user?.displayName || null,
      });
    });
  } catch {
    callback({
      isSignedIn: false,
      hasDriveToken: false,
      uid: null,
      email: null,
      emailVerified: false,
      displayName: null,
    });
    return () => {};
  }
}

export function extraerDriveFolderId(
  rawInput?: string,
  fallbackId = DEFAULT_DRIVE_ROOT_FOLDER_ID
): string {
  const s = (rawInput || '').trim();
  if (!s) return fallbackId;
  const urlMatch = s.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (urlMatch) return urlMatch[1];
  const idParamMatch = s.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idParamMatch) return idParamMatch[1];
  return s.replace(/[^a-zA-Z0-9_-]/g, '') || fallbackId;
}
