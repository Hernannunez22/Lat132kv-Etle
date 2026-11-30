import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import {
  getAuth,
  Auth,
  setPersistence,
  browserLocalPersistence,
} from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  Firestore,
  FirestoreSettings,
  doc,
  getDocFromServer,
  enableNetwork,
  onSnapshotsInSync,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

const configuredDatabaseId = (
  firebaseConfig as { firestoreDatabaseId?: string }
).firestoreDatabaseId?.trim();

export const FIREBASE_CONFIG_VALID = Boolean(
  firebaseConfig &&
    typeof firebaseConfig.projectId === 'string' &&
    firebaseConfig.projectId.trim().length > 0 &&
    typeof firebaseConfig.apiKey === 'string' &&
    firebaseConfig.apiKey.trim().length > 0
);

if (!FIREBASE_CONFIG_VALID) {
  console.error(
    '[Firebase] Configuración inválida en firebase-applet-config.json. Verifica projectId y apiKey.'
  );
}

export const firebaseApp: FirebaseApp =
  getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);

export const auth: Auth = getAuth(firebaseApp);

export const authPersistenceReady: Promise<void> = setPersistence(
  auth,
  browserLocalPersistence
).catch(err => {
  console.warn('[Auth] No se pudo configurar browserLocalPersistence explícitamente:', err);
});

export const db: Firestore = (() => {
  try {
    const settings = {
      experimentalForceLongPolling: true,
      useFetchStreams: false,
    } as FirestoreSettings;
    return configuredDatabaseId
      ? initializeFirestore(firebaseApp, settings, configuredDatabaseId)
      : initializeFirestore(firebaseApp, settings);
  } catch (err) {
    console.warn('[Firestore] Usando instancia existente de Firestore:', err);
    return configuredDatabaseId
      ? getFirestore(firebaseApp, configuredDatabaseId)
      : getFirestore(firebaseApp);
  }
})();

export type FirestoreConnectionStatus = 'connecting' | 'online' | 'offline' | 'cache';

export interface FirestoreConnectionState {
  status: FirestoreConnectionStatus;
  fromCache: boolean;
  hasPendingWrites: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
  projectId: string;
  databaseId: string;
}

const initialOnline =
  typeof navigator === 'undefined' || navigator.onLine !== false;

let firestoreConnectionState: FirestoreConnectionState = {
  status: initialOnline ? 'connecting' : 'offline',
  fromCache: !initialOnline,
  hasPendingWrites: false,
  lastSyncedAt: null,
  lastError: initialOnline ? null : 'Sin conexión de red en el navegador.',
  projectId: firebaseConfig.projectId || '',
  databaseId: configuredDatabaseId || '(default)',
};

const connectionListeners = new Set<(state: FirestoreConnectionState) => void>();

function emitConnectionState(patch: Partial<FirestoreConnectionState>) {
  firestoreConnectionState = {
    ...firestoreConnectionState,
    ...patch,
  };
  for (const listener of connectionListeners) {
    try {
      listener(firestoreConnectionState);
    } catch {}
  }
}

export function getFirestoreConnectionState(): FirestoreConnectionState {
  return firestoreConnectionState;
}

export function subscribeFirestoreConnectionState(
  listener: (state: FirestoreConnectionState) => void
): () => void {
  connectionListeners.add(listener);
  try {
    listener(firestoreConnectionState);
  } catch {}
  return () => {
    connectionListeners.delete(listener);
  };
}

export function isFirestoreSafeForWrite(): boolean {
  if (!FIREBASE_CONFIG_VALID) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  if (
    firestoreConnectionState.status === 'offline' ||
    firestoreConnectionState.status === 'cache' ||
    firestoreConnectionState.fromCache
  ) {
    return false;
  }
  return true;
}

export function isFirestoreOfflineError(error: unknown): boolean {
  const code = typeof (error as any)?.code === 'string' ? String((error as any).code).toLowerCase() : '';
  const msg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  return (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    msg.includes('the client is offline') ||
    msg.includes('could not reach cloud firestore backend') ||
    msg.includes('failed to get document because the client is offline') ||
    msg.includes('network error') ||
    msg.includes('firestore está sin conexión') ||
    msg.includes('firestore offline')
  );
}

export function isFirestoreQuotaError(error: unknown): boolean {
  const code =
    typeof (error as any)?.code === 'string'
      ? String((error as any).code).toLowerCase()
      : '';
  const msg = (
    error instanceof Error ? error.message : String(error || '')
  ).toLowerCase();
  return (
    code === 'resource-exhausted' ||
    msg.includes('quota exceeded') ||
    msg.includes('resource-exhausted') ||
    msg.includes('resource exhausted') ||
    msg.includes('free daily read units') ||
    msg.includes('free daily write units') ||
    msg.includes('daily quota')
  );
}

function isSecondaryMetadataFirestoreOp(
  operationType: OperationType,
  path: string | null
): boolean {
  if (!path) return false;
  const p = path.toLowerCase();
  if (
    p.includes('/private/profile') ||
    p.includes('/invites') ||
    p.includes('/members') ||
    p.includes('/config/ia_control') ||
    p === 'test/connection'
  ) {
    return true;
  }
  if (
    (operationType === OperationType.WRITE ||
      operationType === OperationType.UPDATE ||
      operationType === OperationType.CREATE) &&
    /^workspaces\/[^/]+$/.test(p)
  ) {
    return true;
  }
  return false;
}

export function reportFirestoreSnapshotState(meta: {
  fromCache: boolean;
  hasPendingWrites?: boolean;
}) {
  if (meta.fromCache) {
    emitConnectionState({
      status:
        typeof navigator !== 'undefined' && navigator.onLine === false
          ? 'offline'
          : 'cache',
      fromCache: true,
      hasPendingWrites: Boolean(meta.hasPendingWrites),
      lastError:
        'Firestore operando con caché local sin confirmación del servidor. Escrituras automáticas bloqueadas.',
    });
  } else {
    emitConnectionState({
      status: 'online',
      fromCache: false,
      hasPendingWrites: Boolean(meta.hasPendingWrites),
      lastSyncedAt: new Date().toISOString(),
      lastError: null,
    });
  }
}

export function reportFirestoreNetworkError(error: unknown, context?: string) {
  if (isFirestoreQuotaError(error)) {
    return;
  }
  const msg =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : 'Error de conexión con Cloud Firestore.';
  if (isFirestoreOfflineError(error)) {
    emitConnectionState({
      status: 'offline',
      fromCache: true,
      lastError: context ? `${context}: ${msg}` : msg,
    });
  } else {
    emitConnectionState({
      lastError: context ? `${context}: ${msg}` : msg,
    });
  }
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
  options?: { secondary?: boolean }
): void {
  const esCuota = isFirestoreQuotaError(error);
  const esSecundaria =
    Boolean(options?.secondary) ||
    isSecondaryMetadataFirestoreOp(operationType, path);

  if (esCuota) {
    console.warn(
      `[FirestoreQuota] Operación ${esSecundaria ? 'secundaria ' : ''}omitida por límite de cuota (${operationType} ${path || ''}):`,
      error instanceof Error ? error.message : String(error)
    );
    emitConnectionState({
      status: 'cache',
      fromCache: true,
      lastError: 'Cuota de Firestore agotada; operando en Modo Directo desde Google Drive.',
    });
    return;
  }

  reportFirestoreNetworkError(error, path || operationType);

  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map(provider => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let inSyncUnsub: (() => void) | null = null;
function attachGlobalSnapshotsInSyncMonitor() {
  if (inSyncUnsub) return;
  try {
    inSyncUnsub = onSnapshotsInSync(db, () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      emitConnectionState({
        status: 'online',
        fromCache: false,
        hasPendingWrites: false,
        lastSyncedAt: new Date().toISOString(),
        lastError: null,
      });
    });
  } catch (err) {
    console.warn('[Firestore] No se pudo adjuntar onSnapshotsInSync:', err);
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('offline', () => {
    emitConnectionState({
      status: 'offline',
      fromCache: true,
      lastError: 'El navegador perdió la conexión a Internet.',
    });
  });
  window.addEventListener('online', () => {
    emitConnectionState({
      status: 'connecting',
      lastError: null,
    });
    void verifyFirestoreServerReachable();
  });
}

export async function verifyFirestoreServerReachable(): Promise<boolean> {
  await authPersistenceReady.catch(() => {});
  attachGlobalSnapshotsInSyncMonitor();
  if (!FIREBASE_CONFIG_VALID) {
    emitConnectionState({
      status: 'offline',
      fromCache: true,
      lastError: 'Configuración de Firebase inválida en firebase-applet-config.json.',
    });
    return false;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    emitConnectionState({
      status: 'offline',
      fromCache: true,
      lastError: 'Sin conexión a Internet.',
    });
    return false;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    emitConnectionState({
      status: 'online',
      fromCache: false,
      lastSyncedAt: new Date().toISOString(),
      lastError: null,
    });
    return true;
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      try {
        await enableNetwork(db);
        await getDocFromServer(doc(db, 'test', 'connection'));
        emitConnectionState({
          status: 'online',
          fromCache: false,
          lastSyncedAt: new Date().toISOString(),
          lastError: null,
        });
        return true;
      } catch (retryErr) {
        reportFirestoreNetworkError(retryErr, 'Firestore backend no responde');
        if (retryErr instanceof Error && retryErr.message.includes('the client is offline')) {
          console.error('Please check your Firebase configuration.');
        }
        return false;
      }
    }
    // Permission denied / not-found sí confirma que el backend respondió en línea
    emitConnectionState({
      status: 'online',
      fromCache: false,
      lastSyncedAt: new Date().toISOString(),
      lastError: null,
    });
    return true;
  }
}

void verifyFirestoreServerReachable();
