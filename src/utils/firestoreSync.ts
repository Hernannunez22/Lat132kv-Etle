import {
  collection,
  deleteDoc,
  doc,
  enableNetwork,
  getDoc,
  getDocs,
  getDocsFromServer,
  increment,
  onSnapshot,
  onSnapshotsInSync,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  arrayUnion,
  Timestamp,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import {
  db,
  getFirestoreConnectionState,
  handleFirestoreError,
  isFirestoreOfflineError,
  isFirestoreQuotaError,
  isFirestoreSafeForWrite,
  OperationType,
  reportFirestoreNetworkError,
  reportFirestoreSnapshotState,
} from '../firebase';
import type {
  AppConfig,
  ChatAdjuntoPdf,
  ChatThread,
  CompromisoMinuta,
  FotoCampo,
  GeminiPrecisionMeta,
  Hito,
  Interferencia,
  MensajeChat,
  MinutaReunion,
  NotaAudio,
  NotaLibro,
  NotaPedidoIngenieria,
  Plano,
  PliegoReal,
} from '../types';
import { DEFAULT_DRIVE_ROOT_FOLDER_ID } from './googleAuth';

export const DEFAULT_WORKSPACE_ID = 'obra-132kv-principal';
export const BOOTSTRAP_ADMIN_EMAIL = 'hernannunez27@gmail.com';
export const FIRESTORE_AUTO_SYNC_WRITES = false;
const FIRESTORE_BOOTSTRAP_TIMEOUT_MS = 3000;
const CHUNK_CHAR_SIZE = 320000; // < 400KB limit in firestore.rules
const MAX_CHUNKS_PER_PLIEGO = 24; // Hasta ~7.6 MB de texto completo por pliego en Firestore

export function sanitizeFirestoreId(raw: string, prefix = 'doc'): string {
  const cleaned = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 110);
  if (cleaned && /^[a-zA-Z0-9_-]+$/.test(cleaned)) {
    return cleaned;
  }
  return `${prefix}_${Date.now().toString(36)}`;
}

function clampStr(val: unknown, maxLen: number): string {
  const s = typeof val === 'string' ? val : val == null ? '' : String(val);
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function clampStringArray(arr: unknown, maxItems: number, maxItemLen = 300): string[] {
  if (!Array.isArray(arr)) return [];
  return arr
    .map(item => clampStr(item, maxItemLen).trim())
    .filter(Boolean)
    .slice(0, maxItems);
}

function clampMemberUids(uids: string[], fallbackUid: string): string[] {
  const unique = Array.from(new Set([fallbackUid, ...uids.filter(Boolean)])).slice(0, 25);
  return unique.length > 0 ? unique : [fallbackUid];
}

export interface WorkspaceSessionInfo {
  workspaceId: string;
  uid: string;
  email: string;
  role: 'admin' | 'engineer';
  memberUids: string[];
  workspaceExists: boolean;
}

export function assertFirestoreWriteReady(operationLabel: string): void {
  if (!isFirestoreSafeForWrite()) {
    const conn = getFirestoreConnectionState();
    const motivo =
      typeof navigator !== 'undefined' && navigator.onLine === false
        ? 'el navegador está sin conexión'
        : conn.fromCache || conn.status === 'cache'
          ? 'la lectura activa proviene de caché offline'
          : 'Cloud Firestore no está conectado al servidor';
    const err = new Error(
      `Firestore offline (${operationLabel}): ${motivo}. Escritura bloqueada para proteger los datos.`
    );
    reportFirestoreNetworkError(err, operationLabel);
    throw err;
  }
}

async function withOfflineRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      if (!isFirestoreOfflineError(err) || attempt >= maxRetries) {
        throw err;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        throw err;
      }
      attempt++;
      await enableNetwork(db).catch(() => {});
      await new Promise(resolve => setTimeout(resolve, 900 * attempt));
    }
  }
}

export async function bootstrapWorkspaceForUser(user: User): Promise<WorkspaceSessionInfo | null> {
  if (!user?.uid || !user.emailVerified) return null;

  const uid = user.uid;
  const email = (user.email || '').toLowerCase().trim();
  const isBootAdmin = email === BOOTSTRAP_ADMIN_EMAIL;
  const fallbackSession: WorkspaceSessionInfo = {
    workspaceId: DEFAULT_WORKSPACE_ID,
    uid,
    email,
    role: isBootAdmin ? 'admin' : 'engineer',
    memberUids: [uid],
    workspaceExists: true,
  };

  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<WorkspaceSessionInfo>(resolve => {
    timer = setTimeout(() => {
      console.warn(
        `[FirestoreSync] Bootstrap de Firestore superó ${FIRESTORE_BOOTSTRAP_TIMEOUT_MS}ms; iniciando en Modo Directo Google Drive.`
      );
      resolve(fallbackSession);
    }, FIRESTORE_BOOTSTRAP_TIMEOUT_MS);
  });

  try {
    const result = await Promise.race([bootstrapWorkspaceForUserCore(user), timeoutPromise]);
    return result;
  } catch (err) {
    if (isFirestoreQuotaError(err) || isFirestoreOfflineError(err)) {
      console.warn(
        '[FirestoreSync] Firestore no disponible o con cuota excedida durante bootstrap; iniciando en Modo Directo Google Drive:',
        err instanceof Error ? err.message : String(err)
      );
      return fallbackSession;
    }
    console.warn('[FirestoreSync] Error no fatal en bootstrap; continuando con sesión activa:', err);
    return fallbackSession;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function bootstrapWorkspaceForUserCore(user: User): Promise<WorkspaceSessionInfo | null> {
  if (!user?.uid || !user.emailVerified) return null;

  const uid = user.uid;
  const email = (user.email || '').toLowerCase().trim();
  const displayName = clampStr(user.displayName || email.split('@')[0] || 'Ingeniero', 120);
  const isBootAdmin = email === BOOTSTRAP_ADMIN_EMAIL;

  // 1. Verificar perfil privado solo si las escrituras automáticas están habilitadas
  const profileRef = doc(db, 'users', uid, 'private', 'profile');
  if (FIRESTORE_AUTO_SYNC_WRITES) {
    try {
      await withOfflineRetry(async () => {
        const profSnap = await getDoc(profileRef);
        const deviceHint = clampStr(
          typeof navigator !== 'undefined' && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)
            ? 'Celular / PWA'
            : 'Notebook / Escritorio',
          120
        );
        const safeEmail = clampStr(email, 200);
        if (!profSnap.exists()) {
          await setDoc(profileRef, {
            uid,
            email: safeEmail,
            displayName,
            lastDevice: deviceHint,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          const existing = profSnap.data() || {};
          const requiereCambios =
            existing.uid !== uid ||
            String(existing.email || '').toLowerCase().trim() !== safeEmail ||
            String(existing.displayName || '') !== displayName;
          if (requiereCambios) {
            await updateDoc(profileRef, {
              email: safeEmail,
              displayName,
              lastDevice: deviceHint,
              updatedAt: serverTimestamp(),
            });
          }
        }
      });
    } catch (err) {
      if (isFirestoreQuotaError(err)) {
        console.warn(
          '[FirestoreSync] Límite de cuota alcanzado al verificar/guardar perfil privado (escritura omitida):',
          err instanceof Error ? err.message : String(err)
        );
      } else if (isFirestoreOfflineError(err)) {
        throw err;
      } else {
        console.warn(
          '[FirestoreSync] No se pudo actualizar el perfil privado; continuando bootstrap:',
          err instanceof Error ? err.message : String(err)
        );
      }
    }
  }

  const wsRef = doc(db, 'workspaces', DEFAULT_WORKSPACE_ID);
  const memberRef = doc(db, 'workspaces', DEFAULT_WORKSPACE_ID, 'members', uid);

  // 2. Verificar si usuario colaborador tiene invitación pendiente si aún no es miembro
  let invitesSkippedByQuota = false;
  if (!isBootAdmin) {
    let isMember = false;
    try {
      const mSnap = await withOfflineRetry(() => getDoc(memberRef));
      isMember = mSnap.exists();
    } catch (err) {
      if (isFirestoreQuotaError(err)) {
        invitesSkippedByQuota = true;
        console.warn(
          '[FirestoreSync] Límite de cuota alcanzado al consultar membresía; continuando con workspace:',
          err instanceof Error ? err.message : String(err)
        );
      } else if (isFirestoreOfflineError(err)) {
        throw err;
      } else {
        isMember = false;
      }
    }

    if (!isMember && !invitesSkippedByQuota && email) {
      try {
        const aceptado = await withOfflineRetry(async () => {
          const expectedInviteId = sanitizeFirestoreId(`inv_${email}`, 'inv');
          const expectedInviteRef = doc(
            db,
            'workspaces',
            DEFAULT_WORKSPACE_ID,
            'invites',
            expectedInviteId
          );
          const directInvSnap = await getDoc(expectedInviteRef);
          if (directInvSnap.exists()) {
            const directData = directInvSnap.data();
            if (directData?.status === 'accepted') {
              return true;
            }
            if (directData?.status === 'pending') {
              const memberCheck = await getDoc(memberRef);
              if (!memberCheck.exists()) {
                const batch = writeBatch(db);
                batch.set(memberRef, {
                  uid,
                  workspaceId: DEFAULT_WORKSPACE_ID,
                  role: 'engineer',
                  displayName,
                  addedBy: clampStr(directData.createdBy || uid, 128),
                  inviteId: directInvSnap.id,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
                batch.update(expectedInviteRef, {
                  status: 'accepted',
                  acceptedByUid: uid,
                  updatedAt: serverTimestamp(),
                });
                batch.update(wsRef, {
                  memberUids: arrayUnion(uid),
                  updatedAt: serverTimestamp(),
                });
                await batch.commit();
              }
              return true;
            }
          }

          const invQ = query(
            collection(db, 'workspaces', DEFAULT_WORKSPACE_ID, 'invites'),
            where('invitedEmail', '==', email),
            where('status', '==', 'pending')
          );
          const invSnap = await getDocs(invQ);
          if (!invSnap.empty) {
            const invDoc = invSnap.docs[0];
            const invData = invDoc.data();
            const memberCheck = await getDoc(memberRef);
            if (!memberCheck.exists()) {
              const batch = writeBatch(db);
              batch.set(memberRef, {
                uid,
                workspaceId: DEFAULT_WORKSPACE_ID,
                role: 'engineer',
                displayName,
                addedBy: clampStr(invData.createdBy || uid, 128),
                inviteId: invDoc.id,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
              batch.update(doc(db, 'workspaces', DEFAULT_WORKSPACE_ID, 'invites', invDoc.id), {
                status: 'accepted',
                acceptedByUid: uid,
                updatedAt: serverTimestamp(),
              });
              batch.update(wsRef, {
                memberUids: arrayUnion(uid),
                updatedAt: serverTimestamp(),
              });
              await batch.commit();
            }
            return true;
          }
          return false;
        });
        if (!aceptado) {
          return null; // Usuario no invitado aún
        }
      } catch (err) {
        if (isFirestoreQuotaError(err)) {
          invitesSkippedByQuota = true;
          console.warn(
            '[FirestoreSync] Límite de cuota alcanzado al verificar/aceptar invitación (continuando sin abortar):',
            err instanceof Error ? err.message : String(err)
          );
        } else if (isFirestoreOfflineError(err)) {
          throw err;
        } else {
          console.warn(
            '[FirestoreSync] Error secundario consultando invitaciones; continuando verificación de workspace:',
            err instanceof Error ? err.message : String(err)
          );
        }
      }
    }
  }

  // 3. Obtener workspace principal sin escrituras automáticas en modo Drive Directo
  try {
    const wsSnap = await withOfflineRetry(() => getDoc(wsRef));
    if (!wsSnap.exists()) {
      if (FIRESTORE_AUTO_SYNC_WRITES) {
        await setDoc(wsRef, {
          id: DEFAULT_WORKSPACE_ID,
          name: 'Obras 132 kV - LAT El Bracho - Villa Quinteros',
          ownerId: uid,
          memberUids: [uid],
          defaultDriveFolderId: DEFAULT_DRIVE_ROOT_FOLDER_ID,
          configApiUrl: '',
          configR2AccountId: 'e1d197bd1aa5e242733d883eab2a9322',
          configR2Bucket: 'backup-obra-132kv',
          notasCampo: '',
          ultimoInforme: '',
          megabytesR2: '0 MB',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        const mInitSnap = await getDoc(memberRef);
        if (!mInitSnap.exists()) {
          await setDoc(memberRef, {
            uid,
            workspaceId: DEFAULT_WORKSPACE_ID,
            role: 'admin',
            displayName,
            addedBy: uid,
            inviteId: '',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }

      return {
        workspaceId: DEFAULT_WORKSPACE_ID,
        uid,
        email,
        role: isBootAdmin ? 'admin' : 'engineer',
        memberUids: [uid],
        workspaceExists: false,
      };
    }

    const wsData = wsSnap.data();
    let memberUids = Array.isArray(wsData.memberUids)
      ? wsData.memberUids.map((x: any) => String(x)).filter(Boolean)
      : [];

    if (!memberUids.includes(uid)) {
      memberUids = clampMemberUids(memberUids, uid);
      if (FIRESTORE_AUTO_SYNC_WRITES) {
        try {
          await updateDoc(wsRef, {
            memberUids,
            updatedAt: serverTimestamp(),
          });
        } catch (updErr) {
          if (isFirestoreQuotaError(updErr)) {
            console.warn(
              '[FirestoreSync] Límite de cuota alcanzado al agregar memberUid al workspace (continuando):',
              updErr instanceof Error ? updErr.message : String(updErr)
            );
          } else {
            throw updErr;
          }
        }
      }
    }

    let role: 'admin' | 'engineer' = isBootAdmin ? 'admin' : 'engineer';
    try {
      const mSnap = await getDoc(memberRef);
      if (!mSnap.exists()) {
        if (FIRESTORE_AUTO_SYNC_WRITES) {
          await setDoc(memberRef, {
            uid,
            workspaceId: DEFAULT_WORKSPACE_ID,
            role,
            displayName,
            addedBy: clampStr(wsData.ownerId || uid, 128),
            inviteId: '',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } else {
        role = mSnap.data()?.role === 'admin' || isBootAdmin ? 'admin' : 'engineer';
      }
    } catch (memberErr) {
      if (isFirestoreQuotaError(memberErr)) {
        console.warn(
          '[FirestoreSync] Límite de cuota alcanzado al sincronizar registro de miembro (continuando):',
          memberErr instanceof Error ? memberErr.message : String(memberErr)
        );
      } else {
        throw memberErr;
      }
    }

    return {
      workspaceId: DEFAULT_WORKSPACE_ID,
      uid,
      email,
      role,
      memberUids,
      workspaceExists: true,
    };
  } catch (err) {
    if (isFirestoreQuotaError(err)) {
      console.warn(
        '[FirestoreSync] Límite de cuota alcanzado en workspace; retornando sesión activa sin interrumpir la app:',
        err instanceof Error ? err.message : String(err)
      );
      return {
        workspaceId: DEFAULT_WORKSPACE_ID,
        uid,
        email,
        role: isBootAdmin ? 'admin' : 'engineer',
        memberUids: [uid],
        workspaceExists: true,
      };
    }
    if (isFirestoreOfflineError(err)) throw err;
    handleFirestoreError(err, OperationType.WRITE, `workspaces/${DEFAULT_WORKSPACE_ID}`, {
      secondary: true,
    });
    return {
      workspaceId: DEFAULT_WORKSPACE_ID,
      uid,
      email,
      role: isBootAdmin ? 'admin' : 'engineer',
      memberUids: [uid],
      workspaceExists: true,
    };
  }
}

export interface WorkspaceInviteRecord {
  id: string;
  invitedEmail: string;
  role: 'admin' | 'engineer';
  status: 'pending' | 'accepted';
  createdBy: string;
  acceptedByUid: string;
}

export async function invitarColaboradorWorkspace(params: {
  session: WorkspaceSessionInfo;
  emailColaborador: string;
}): Promise<string> {
  const emailClean = params.emailColaborador.trim().toLowerCase();
  if (!emailClean || !emailClean.includes('@') || !emailClean.includes('.')) {
    throw new Error('Ingresa un correo electrónico válido (corporativo o Gmail).');
  }
  const inviteId = sanitizeFirestoreId(`inv_${emailClean}`, 'inv');
  const invPath = `workspaces/${params.session.workspaceId}/invites/${inviteId}`;
  try {
    await setDoc(doc(db, 'workspaces', params.session.workspaceId, 'invites', inviteId), {
      id: inviteId,
      workspaceId: params.session.workspaceId,
      invitedEmail: clampStr(emailClean, 200),
      role: 'engineer',
      status: 'pending',
      createdBy: params.session.uid,
      acceptedByUid: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return inviteId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, invPath, { secondary: true });
    return inviteId;
  }
}

export async function listarInvitacionesWorkspace(
  session: WorkspaceSessionInfo
): Promise<WorkspaceInviteRecord[]> {
  const invPath = `workspaces/${session.workspaceId}/invites`;
  try {
    const colRef = collection(db, 'workspaces', session.workspaceId, 'invites');
    const qRef =
      session.email === BOOTSTRAP_ADMIN_EMAIL
        ? colRef
        : query(colRef, where('createdBy', '==', session.uid));
    const snap = await getDocs(qRef);
    return snap.docs
      .map(d => {
        const data = d.data();
        return {
          id: d.id,
          invitedEmail: String(data.invitedEmail || ''),
          role: data.role === 'admin' ? ('admin' as const) : ('engineer' as const),
          status: data.status === 'accepted' ? ('accepted' as const) : ('pending' as const),
          createdBy: String(data.createdBy || ''),
          acceptedByUid: String(data.acceptedByUid || ''),
        };
      })
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'pending' ? -1 : 1;
        return a.invitedEmail.localeCompare(b.invitedEmail);
      });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, invPath, { secondary: true });
    return [];
  }
}

export async function revocarInvitacionWorkspace(
  session: WorkspaceSessionInfo,
  inviteId: string
): Promise<void> {
  const safeId = sanitizeFirestoreId(inviteId, 'inv');
  const invPath = `workspaces/${session.workspaceId}/invites/${safeId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', session.workspaceId, 'invites', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, invPath);
  }
}

export async function syncWorkspaceSettingsFields(
  session: WorkspaceSessionInfo,
  fields: {
    config?: AppConfig;
    notasCampo?: string;
    ultimoInforme?: string;
    megabytesR2?: string;
    defaultDriveFolderId?: string;
  }
) {
  assertFirestoreWriteReady('workspace settings');
  const wsPath = `workspaces/${session.workspaceId}`;
  const wsRef = doc(db, 'workspaces', session.workspaceId);
  const payload: Record<string, any> = {
    updatedAt: serverTimestamp(),
  };

  if (fields.config) {
    payload.configApiUrl = clampStr(fields.config.apiUrl, 500);
    payload.configR2AccountId = clampStr(fields.config.r2AccountId, 128);
    payload.configR2Bucket = clampStr(fields.config.r2Bucket, 128);
  }
  if (fields.notasCampo !== undefined) {
    payload.notasCampo = clampStr(fields.notasCampo, 50000);
  }
  if (fields.ultimoInforme !== undefined) {
    payload.ultimoInforme = clampStr(fields.ultimoInforme, 150000);
  }
  if (fields.megabytesR2 !== undefined) {
    payload.megabytesR2 = clampStr(fields.megabytesR2, 40);
  }
  if (fields.defaultDriveFolderId !== undefined) {
    payload.defaultDriveFolderId = clampStr(fields.defaultDriveFolderId, 200);
  }

  try {
    await updateDoc(wsRef, payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, wsPath);
  }
}

async function upsertDocCollection<T extends Record<string, any>>(params: {
  session: WorkspaceSessionInfo;
  subcollection: string;
  docId: string;
  dataFields: T;
  knownCreatedAt?: Map<string, Timestamp>;
}) {
  const { session, subcollection, docId, dataFields, knownCreatedAt } = params;
  assertFirestoreWriteReady(`upsert ${subcollection}`);
  const safeId = sanitizeFirestoreId(docId);
  const fullPath = `workspaces/${session.workspaceId}/${subcollection}/${safeId}`;
  const docRef = doc(db, 'workspaces', session.workspaceId, subcollection, safeId);
  const memberUids = clampMemberUids(session.memberUids, session.uid);

  const key = `${subcollection}/${safeId}`;
  const existingCreatedAt = knownCreatedAt?.get(key);

  try {
    if (existingCreatedAt) {
      await updateDoc(docRef, {
        ...dataFields,
        memberUids,
        updatedAt: serverTimestamp(),
      });
    } else {
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        await updateDoc(docRef, {
          ...dataFields,
          memberUids,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(docRef, {
          id: safeId,
          workspaceId: session.workspaceId,
          ownerId: session.uid,
          memberUids,
          ...dataFields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, fullPath);
  }
}

export async function deleteWorkspaceSubdoc(
  session: WorkspaceSessionInfo,
  subcollection: string,
  docId: string
) {
  assertFirestoreWriteReady(`delete ${subcollection}`);
  const safeId = sanitizeFirestoreId(docId);
  const fullPath = `workspaces/${session.workspaceId}/${subcollection}/${safeId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', session.workspaceId, subcollection, safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, fullPath);
  }
}

function buildHitoFields(h: Hito) {
  return {
    codigo: clampStr(h.codigo || '', 64),
    nombre: clampStr(h.nombre || 'Hito sin título', 300),
    frente: clampStr(h.frente || '', 120),
    fechaObjetivo: clampStr(h.fechaObjetivo || '', 32),
    pesoContractual: clampStr(h.pesoContractual || 'GENERAL', 80),
    responsable: clampStr(h.responsable || '', 160),
    requisitosCriticos: clampStringArray(h.requisitosCriticos, 40, 260),
    planosRequeridos: clampStringArray(h.planosRequeridos, 40, 260),
  };
}

function buildPlanoFields(p: Plano) {
  const estadoNormalizado =
    p.emitido === false && (!p.estado || !String(p.estado).trim())
      ? 'Pendiente de Emisión'
      : p.estado || '';
  return {
    codigo: clampStr(p.codigo || 'SIN-COD', 80),
    descripcion: clampStr(p.descripcion || '', 400),
    disciplina: clampStr(p.disciplina || '', 120),
    revision: clampStr(p.revision || '', 32),
    proyecto: clampStr(p.proyecto || '', 120),
    estado: clampStr(estadoNormalizado, 64),
    selloApc: p.emitido === false ? false : Boolean(p.selloApc),
    urlDrive: clampStr(p.urlDrive || '', 500),
    urlR2: clampStr(p.urlR2 || '', 500),
    fecha: clampStr(p.fecha || p.fechaDocumento || p.fechaSubida || '', 40),
  };
}

function buildInterferenciaFields(item: Interferencia) {
  return {
    empresa: clampStr(item.empresa || item.carpetaNombre || 'Organismo', 200),
    tipoInterferencia: clampStr(item.tipoInterferencia || '', 300),
    normativa: clampStr(item.normativa || '', 200),
    estadoTramite: clampStr(item.estadoTramite || 'SOLICITUD DETECTADA', 80),
    vanosAfectados: clampStr(item.vanosAfectados || '', 300),
    faltantes: clampStringArray(item.faltantes, 50, 260),
    carpetaNombre: clampStr(item.carpetaNombre || '', 200),
    carpetaDriveId: clampStr(item.carpetaDriveId || '', 128),
    archivoSolicitudNombre: clampStr(item.archivoSolicitudNombre || '', 260),
    archivoSolicitudId: clampStr(item.archivoSolicitudId || '', 128),
    archivoSolicitudUrl: clampStr(item.archivoSolicitudUrl || '', 500),
    fechaDocumento: clampStr(item.fechaDocumento || '', 64),
    resumenSolicitud: clampStr(item.resumenSolicitud || '', 4000),
    origen: clampStr(item.origen || 'drive', 40),
    archivosCarpetaCount: Number(item.archivosCarpetaCount || 0),
    documentosLeidos: clampStringArray(item.documentosLeidos, 20, 200),
  };
}

function buildMinutaFields(m: MinutaReunion) {
  const origenVal =
    m.origen === 'drive' || m.origen === 'archivo' || m.origen === 'texto' || m.origen === 'manual'
      ? m.origen
      : 'texto';
  return {
    codigo: clampStr(m.codigo || '', 80),
    titulo: clampStr(m.titulo || m.codigo || 'Minuta de Reunión', 300),
    fechaReunion: clampStr(m.fechaReunion || '', 32),
    frente: clampStr(m.frente || '', 120),
    participantes: clampStr(m.participantes || '', 600),
    origen: origenVal,
    nombreArchivo: clampStr(m.nombreArchivo || '', 260),
    driveFileId: clampStr(m.driveFileId || '', 128),
    driveUrl: clampStr(m.driveUrl || '', 500),
    driveRuta: clampStr(m.driveRuta || '', 400),
    driveModifiedTime: clampStr(m.driveModifiedTime || '', 64),
    resumen: clampStr(m.resumen || '', 4000),
    contenidoTexto: clampStr(m.contenidoTexto || '', 150000),
    fechaCarga: clampStr(m.fechaCarga || '', 64),
  };
}

function buildCompromisoFields(c: CompromisoMinuta) {
  const estadoVal =
    c.estado === 'PENDIENTE' || c.estado === 'EN_CURSO' || c.estado === 'CUMPLIDO' || c.estado === 'INCUMPLIDO'
      ? c.estado
      : 'PENDIENTE';
  return {
    minutaId: clampStr(c.minutaId || '', 128),
    minutaCodigo: clampStr(c.minutaCodigo || '', 80),
    minutaFecha: clampStr(c.minutaFecha || '', 32),
    numeroItem: clampStr(c.numeroItem || '', 40),
    descripcion: clampStr(c.descripcion || 'Compromiso de obra', 2000),
    responsable: clampStr(c.responsable || '', 160),
    area: clampStr(c.area || '', 120),
    frente: clampStr(c.frente || '', 120),
    fechaLimite: clampStr(c.fechaLimite || '', 32),
    estado: estadoVal,
    observaciones: clampStr(c.observaciones || '', 2000),
    documentosRelacionados: clampStringArray(c.documentosRelacionados, 30, 200),
    notasPedidoIds: clampStringArray(c.notasPedidoIds, 30, 120),
  };
}

function buildNotaPedidoFields(n: NotaPedidoIngenieria) {
  return {
    numeroNota: clampStr(n.numeroNota || 'NP-ING', 80),
    fechaEmision: clampStr(n.fechaEmision || '', 32),
    emisor: clampStr(n.emisor || '', 200),
    destinatario: clampStr(n.destinatario || '', 200),
    frente: clampStr(n.frente || '', 120),
    asunto: clampStr(n.asunto || '', 400),
    plazoDescargoDias: Math.max(1, Number(n.plazoDescargoDias) || 5),
    compromisoIds: clampStringArray(n.compromisoIds, 50, 128),
    minutasReferenciadas: clampStringArray(n.minutasReferenciadas, 30, 128),
    contenidoMarkdown: clampStr(n.contenidoMarkdown || 'Sin contenido', 150000),
    fuenteGeneracion: clampStr(n.fuenteGeneracion || '', 80),
  };
}

function buildNotaLibroFields(n: NotaLibro) {
  const sentidoVal =
    n.sentido === 'pregunta_solicitud' ||
    n.sentido === 'respuesta_devolucion' ||
    n.sentido === 'intimacion_observacion' ||
    n.sentido === 'informativa'
      ? n.sentido
      : 'informativa';

  const estadoVal =
    n.estadoRespuesta === 'CONTESTADA' ||
    n.estadoRespuesta === 'PARCIALMENTE_CONTESTADA' ||
    n.estadoRespuesta === 'SIN_RESPUESTA' ||
    n.estadoRespuesta === 'CON_DISCREPANCIA' ||
    n.estadoRespuesta === 'INFORMATIVA'
      ? n.estadoRespuesta
      : 'SIN_RESPUESTA';

  const origenVal =
    n.origen === 'drive' || n.origen === 'archivo' || n.origen === 'texto' ? n.origen : 'archivo';

  return {
    codigo: clampStr(n.codigo || 'LIB-001', 80),
    tipoNota: clampStr(n.tipoNota || 'Comunicación', 60),
    titulo: clampStr(n.titulo || n.codigo || 'Nota de Libro', 300),
    fecha: clampStr(n.fecha || '', 32),
    actorEmisor: clampStr(n.actorEmisor || 'Otro', 80),
    emisorDetalle: clampStr(n.emisorDetalle || '', 200),
    actorReceptor: clampStr(n.actorReceptor || 'Otro', 80),
    receptorDetalle: clampStr(n.receptorDetalle || '', 200),
    sentido: sentidoVal,
    frente: clampStr(n.frente || '', 120),
    referenciasNotas: clampStringArray(n.referenciasNotas, 40, 80),
    respondeANotas: clampStringArray(n.respondeANotas, 40, 80),
    respondidaPorNotas: clampStringArray(n.respondidaPorNotas, 40, 80),
    estadoRespuesta: estadoVal,
    preguntasOPuntos: clampStringArray(n.preguntasOPuntos, 40, 300),
    respuestasODescargos: clampStringArray(n.respuestasODescargos, 40, 300),
    resumen: clampStr(n.resumen || '', 4000),
    contenidoTexto: clampStr(n.contenidoTexto || '', 150000),
    origen: origenVal,
    nombreArchivo: clampStr(n.nombreArchivo || '', 260),
    driveFileId: clampStr(n.driveFileId || '', 128),
    driveUrl: clampStr(n.driveUrl || '', 500),
    driveRuta: clampStr(n.driveRuta || '', 400),
    driveModifiedTime: clampStr(n.driveModifiedTime || '', 64),
    fechaCarga: clampStr(n.fechaCarga || '', 64),
    manualOverride: Boolean(n.manualOverride),
  };
}

export async function syncHitosCollectionToFirestore(
  session: WorkspaceSessionInfo,
  nuevosHitos: Hito[],
  anterioresHitos: Hito[]
) {
  assertFirestoreWriteReady('hitos');
  if (!Array.isArray(nuevosHitos) || nuevosHitos.length === 0) return;
  const newIds = new Set(nuevosHitos.map(h => sanitizeFirestoreId(h.id)));
  for (const h of nuevosHitos) {
    await upsertDocCollection({
      session,
      subcollection: 'hitos',
      docId: h.id,
      dataFields: buildHitoFields(h),
    });
  }
  for (const prev of anterioresHitos) {
    const prevSafeId = sanitizeFirestoreId(prev.id);
    if (!newIds.has(prevSafeId)) {
      await deleteWorkspaceSubdoc(session, 'hitos', prevSafeId);
    }
  }
}

export async function syncPlanosCollectionToFirestore(
  session: WorkspaceSessionInfo,
  planos: Plano[],
  options?: { manual?: boolean }
) {
  if (!FIRESTORE_AUTO_SYNC_WRITES && !options?.manual) {
    return;
  }
  assertFirestoreWriteReady('planos');
  if (!Array.isArray(planos) || planos.length === 0) {
    console.warn('[FirestoreSync] Se omitió sync de planos porque la lista recibida está vacía.');
    return;
  }

  const planosValidos = planos.filter(
    p => p && typeof p.codigo === 'string' && p.codigo.trim().length > 0
  );
  if (planosValidos.length === 0) {
    console.warn('[FirestoreSync] Se omitió sync de planos porque no hay códigos válidos.');
    return;
  }

  const memberUids = clampMemberUids(session.memberUids, session.uid);
  // Leer únicamente desde el servidor antes de permitir eliminaciones o sobrescrituras
  let existentesSnap: Awaited<ReturnType<typeof getDocsFromServer>> | null = null;
  try {
    existentesSnap = await getDocsFromServer(
      query(
        collection(db, 'workspaces', session.workspaceId, 'planos'),
        where('memberUids', 'array-contains', session.uid)
      )
    );
  } catch (err) {
    reportFirestoreNetworkError(err, 'planos server check');
    if (isFirestoreOfflineError(err)) {
      throw err;
    }
    existentesSnap = null;
  }

  if (existentesSnap && existentesSnap.metadata.fromCache) {
    reportFirestoreSnapshotState({ fromCache: true });
    throw new Error(
      'Lectura de planos provino de caché offline; escritura automática en Firestore bloqueada.'
    );
  }

  const existentesIds = new Set<string>(existentesSnap ? existentesSnap.docs.map(d => d.id) : []);

  const targetIds = new Set<string>();
  let batch = writeBatch(db);
  let ops = 0;

  const commitIfNeeded = async () => {
    if (ops >= 200) {
      await batch.commit();
      batch = writeBatch(db);
      ops = 0;
    }
  };

  for (const p of planosValidos) {
    const safeId = sanitizeFirestoreId(p.codigo || p.descripcion, 'plano');
    targetIds.add(safeId);
    const docRef = doc(db, 'workspaces', session.workspaceId, 'planos', safeId);
    const fields = buildPlanoFields(p);
    if (existentesIds.has(safeId)) {
      batch.update(docRef, {
        ...fields,
        memberUids,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(docRef, {
        id: safeId,
        workspaceId: session.workspaceId,
        ownerId: session.uid,
        memberUids,
        ...fields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    ops++;
    await commitIfNeeded();
  }

  // Solo eliminar huérfanos si la lectura previa del servidor fue confirmada y no vacía
  if (existentesSnap && !existentesSnap.metadata.fromCache) {
    for (const oldId of existentesIds) {
      if (!targetIds.has(oldId)) {
        const oldRef = doc(db, 'workspaces', session.workspaceId, 'planos', oldId);
        batch.delete(oldRef);
        ops++;
        await commitIfNeeded();
      }
    }
  }

  if (ops > 0) {
    await batch.commit();
  }
}

export async function syncInterferenciasCollectionToFirestore(
  session: WorkspaceSessionInfo,
  nuevas: Interferencia[],
  anteriores: Interferencia[],
  options?: { manual?: boolean }
) {
  if (!FIRESTORE_AUTO_SYNC_WRITES && !options?.manual) {
    return;
  }
  assertFirestoreWriteReady('interferencias');
  if (!Array.isArray(nuevas)) return;
  const newIds = new Set<string>();
  for (let i = 0; i < nuevas.length; i++) {
    const item = nuevas[i];
    const safeId = sanitizeFirestoreId(item.id || item.carpetaDriveId || item.empresa || `int_${i + 1}`, 'int');
    newIds.add(safeId);
    await upsertDocCollection({
      session,
      subcollection: 'interferencias',
      docId: safeId,
      dataFields: buildInterferenciaFields(item),
    });
  }

  if (nuevas.length > 0) {
    for (const prev of anteriores) {
      const prevId = sanitizeFirestoreId(prev.id || prev.carpetaDriveId || prev.empresa || '', 'int');
      if (prevId && !newIds.has(prevId)) {
        await deleteWorkspaceSubdoc(session, 'interferencias', prevId);
      }
    }
  }
}

export async function syncPliegoToFirestore(session: WorkspaceSessionInfo, pliego: PliegoReal) {
  const safeId = sanitizeFirestoreId(pliego.id, 'pliego');
  const textoCompleto = pliego.contenidoTexto || '';
  const chunks: string[] = [];
  for (let i = 0; i < textoCompleto.length && chunks.length < MAX_CHUNKS_PER_PLIEGO; i += CHUNK_CHAR_SIZE) {
    chunks.push(textoCompleto.slice(i, i + CHUNK_CHAR_SIZE));
  }

  await upsertDocCollection({
    session,
    subcollection: 'pliegos',
    docId: safeId,
    dataFields: {
      nombre: clampStr(pliego.nombre, 260),
      tipoMime: clampStr(pliego.tipoMime || 'application/pdf', 160),
      tamanioBytes: Number(pliego.tamanioBytes || 0),
      tamanioTexto: clampStr(pliego.tamanioTexto || '0 KB', 40),
      fechaSubida: clampStr(pliego.fechaSubida || '', 64),
      resumen: clampStr(pliego.resumen || '', 2000),
      paginas: Number(pliego.paginas || 0),
      caracteresTexto: Number(pliego.caracteresTexto || textoCompleto.length),
      esEscaneado: Boolean(pliego.esEscaneado),
      tiempoProcesoMs: Number(pliego.tiempoProcesoMs || 0),
      contenidoTextoPreview: clampStr(textoCompleto, 150000),
      chunkCount: chunks.length,
    },
  });

  for (let idx = 0; idx < chunks.length; idx++) {
    const chunkId = `${safeId}_c${idx}`;
    await upsertDocCollection({
      session,
      subcollection: 'pliego_chunks',
      docId: chunkId,
      dataFields: {
        pliegoId: safeId,
        chunkIndex: idx,
        contenidoTexto: chunks[idx],
      },
    });
  }
}

export async function deletePliegoFromFirestore(session: WorkspaceSessionInfo, pliegoId: string, chunkCount = 6) {
  const safeId = sanitizeFirestoreId(pliegoId);
  await deleteWorkspaceSubdoc(session, 'pliegos', safeId);
  for (let i = 0; i < Math.max(chunkCount, MAX_CHUNKS_PER_PLIEGO); i++) {
    try {
      await deleteDoc(doc(db, 'workspaces', session.workspaceId, 'pliego_chunks', `${safeId}_c${i}`));
    } catch {
      // Ignorar si chunk no existe
    }
  }
}

export async function syncMinutaToFirestore(session: WorkspaceSessionInfo, m: MinutaReunion) {
  await upsertDocCollection({
    session,
    subcollection: 'minutas',
    docId: m.id,
    dataFields: buildMinutaFields(m),
  });
}

export async function syncCompromisoToFirestore(session: WorkspaceSessionInfo, c: CompromisoMinuta) {
  await upsertDocCollection({
    session,
    subcollection: 'compromisos',
    docId: c.id,
    dataFields: buildCompromisoFields(c),
  });
}

export async function syncNotaPedidoToFirestore(session: WorkspaceSessionInfo, n: NotaPedidoIngenieria) {
  await upsertDocCollection({
    session,
    subcollection: 'notas_pedido',
    docId: n.id,
    dataFields: buildNotaPedidoFields(n),
  });
}

export async function syncFotoCampoToFirestore(session: WorkspaceSessionInfo, f: FotoCampo) {
  // Solo sincronizar fotos <= 440 KB en DataURL para cumplir límite Firestore
  if (!f.dataUrl || f.dataUrl.length > 440000) {
    return;
  }
  await upsertDocCollection({
    session,
    subcollection: 'fotos_campo',
    docId: f.id,
    dataFields: {
      nombre: clampStr(f.nombre || 'Foto campo', 200),
      fecha: clampStr(f.fecha || '', 64),
      dataUrl: f.dataUrl,
      analisisIA: clampStr(f.analisisIA || '', 4000),
      frente: clampStr(f.frente || '', 120),
      interferenciaId: clampStr(f.interferenciaId || '', 128),
    },
  });
}

export async function syncAudioCampoToFirestore(session: WorkspaceSessionInfo, a: NotaAudio) {
  if (!a.dataUrl || a.dataUrl.length > 440000) {
    return;
  }
  await upsertDocCollection({
    session,
    subcollection: 'audios_campo',
    docId: a.id,
    dataFields: {
      fecha: clampStr(a.fecha || '', 64),
      duracion: clampStr(a.duracion || '0:00', 32),
      dataUrl: a.dataUrl,
      transcripcion: clampStr(a.transcripcion || '', 10000),
    },
  });
}

export async function syncChatAdjuntoToFirestore(
  session: WorkspaceSessionInfo,
  adj: ChatAdjuntoPdf
) {
  await upsertDocCollection({
    session,
    subcollection: 'chat_adjuntos',
    docId: adj.id,
    dataFields: {
      nombre: clampStr(adj.nombre || 'Documento PDF', 260),
      tipoMime: clampStr(adj.tipoMime || 'application/pdf', 160),
      tamanioBytes: Number(adj.tamanioBytes || 0),
      tamanioTexto: clampStr(adj.tamanioTexto || '0 KB', 40),
      fechaSubida: clampStr(adj.fechaSubida || '', 64),
      paginas: Number(adj.paginas || 0),
      caracteresTexto: Number(adj.caracteresTexto || 0),
      esEscaneado: Boolean(adj.esEscaneado),
      tiempoProcesoMs: Number(adj.tiempoProcesoMs || 0),
      metricasDetectadas: clampStringArray(adj.metricasDetectadas, 40, 200),
      contenidoTexto: clampStr(adj.contenidoTexto || '', 150000),
    },
  });
}

const BACKFILL_SUBCOLLECTIONS = [
  'hitos',
  'planos',
  'interferencias',
  'pliegos',
  'pliego_chunks',
  'minutas',
  'compromisos',
  'notas_pedido',
  'fotos_campo',
  'audios_campo',
  'chat_adjuntos',
  'notas_libro',
] as const;

export async function backfillWorkspaceMemberUids(
  session: WorkspaceSessionInfo,
  latestMemberUids: string[]
): Promise<number> {
  if (!FIRESTORE_AUTO_SYNC_WRITES) return 0;
  if (!isFirestoreSafeForWrite()) return 0;
  const targetUids = clampMemberUids(latestMemberUids, session.uid);
  if (targetUids.length <= 1) return 0;

  let actualizados = 0;
  for (const sub of BACKFILL_SUBCOLLECTIONS) {
    if (!isFirestoreSafeForWrite()) break;
    try {
      const snap = await getDocs(
        query(
          collection(db, 'workspaces', session.workspaceId, sub),
          where('memberUids', 'array-contains', session.uid)
        )
      );
      if (snap.empty || snap.metadata.fromCache) continue;

      let batch = writeBatch(db);
      let ops = 0;
      for (const d of snap.docs) {
        const currentUids: string[] = Array.isArray(d.data()?.memberUids)
          ? d.data().memberUids.map((x: unknown) => String(x))
          : [];
        const faltante = targetUids.some(u => !currentUids.includes(u));
        if (!faltante) continue;

        const merged = clampMemberUids([...currentUids, ...targetUids], session.uid);
        batch.update(d.ref, {
          memberUids: merged,
          updatedAt: serverTimestamp(),
        });
        ops++;
        actualizados++;
        if (ops >= 200) {
          await batch.commit();
          batch = writeBatch(db);
          ops = 0;
        }
      }
      if (ops > 0) {
        await batch.commit();
      }
    } catch (err) {
      console.warn(`[FirestoreSync] Backfill memberUids omitido en ${sub}:`, err);
    }
  }
  return actualizados;
}

export async function syncNotaLibroToFirestore(session: WorkspaceSessionInfo, nota: NotaLibro) {
  await upsertDocCollection({
    session,
    subcollection: 'notas_libro',
    docId: nota.id,
    dataFields: buildNotaLibroFields(nota),
  });
}

export async function syncNotasLibroCollectionToFirestore(
  session: WorkspaceSessionInfo,
  nuevas: NotaLibro[],
  anteriores: NotaLibro[],
  options?: { manual?: boolean }
) {
  if (!FIRESTORE_AUTO_SYNC_WRITES && !options?.manual) {
    return;
  }
  assertFirestoreWriteReady('notas_libro');
  if (!Array.isArray(nuevas) || nuevas.length === 0) return;
  const newIds = new Set<string>();
  for (const item of nuevas) {
    const safeId = sanitizeFirestoreId(item.id, 'nl');
    newIds.add(safeId);
    await upsertDocCollection({
      session,
      subcollection: 'notas_libro',
      docId: safeId,
      dataFields: buildNotaLibroFields(item),
    });
  }
  for (const prev of anteriores) {
    const prevId = sanitizeFirestoreId(prev.id, 'nl');
    if (prevId && !newIds.has(prevId)) {
      await deleteWorkspaceSubdoc(session, 'notas_libro', prevId);
    }
  }
}

export interface SnapshotSyncMeta {
  fromCache: boolean;
  hasPendingWrites: boolean;
}

export interface WorkspaceSyncCallbacks {
  onWorkspaceFields: (
    data: {
      config: Partial<AppConfig>;
      notasCampo: string;
      ultimoInforme: string;
      megabytesR2: string;
      defaultDriveFolderId: string;
      memberUids: string[];
    },
    meta?: SnapshotSyncMeta
  ) => void;
  onHitos: (items: Hito[], meta?: SnapshotSyncMeta) => void;
  onPlanos: (items: Plano[], meta?: SnapshotSyncMeta) => void;
  onInterferencias: (items: Interferencia[], meta?: SnapshotSyncMeta) => void;
  onPliegos: (items: PliegoReal[]) => void;
  onMinutas: (items: MinutaReunion[]) => void;
  onCompromisos: (items: CompromisoMinuta[]) => void;
  onNotasPedido: (items: NotaPedidoIngenieria[]) => void;
  onFotosCampo: (items: FotoCampo[]) => void;
  onAudiosCampo?: (items: NotaAudio[]) => void;
  onChatAdjuntos?: (items: ChatAdjuntoPdf[]) => void;
  onNotasLibro: (items: NotaLibro[], meta?: SnapshotSyncMeta) => void;
}

export function subscribeWorkspaceRealtime(
  session: WorkspaceSessionInfo,
  callbacks: WorkspaceSyncCallbacks
): () => void {
  const { workspaceId, uid } = session;
  const unsubscribers: Array<() => void> = [];

  // Monitor oficial de sincronización de snapshots contra el servidor Firestore
  try {
    unsubscribers.push(
      onSnapshotsInSync(db, () => {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
        reportFirestoreSnapshotState({ fromCache: false, hasPendingWrites: false });
      })
    );
  } catch (err) {
    console.warn('[FirestoreSync] No se pudo suscribir a onSnapshotsInSync:', err);
  }

  // Reconstruir pliegos + chunks en tiempo real
  let latestPliegoDocs: any[] = [];
  let latestChunksByPliego = new Map<string, Array<{ idx: number; text: string }>>();

  const emitPliegosCombinados = () => {
    const combinados: PliegoReal[] = latestPliegoDocs.map(p => {
      const chunks = latestChunksByPliego.get(p.id);
      let fullText = p.contenidoTextoPreview || '';
      if (chunks && chunks.length > 0) {
        const ordered = [...chunks].sort((a, b) => a.idx - b.idx);
        fullText = ordered.map(c => c.text).join('');
      }
      return {
        id: p.id,
        nombre: p.nombre,
        tipoMime: p.tipoMime,
        tamanioBytes: p.tamanioBytes,
        tamanioTexto: p.tamanioTexto,
        fechaSubida: p.fechaSubida,
        resumen: p.resumen,
        paginas: p.paginas,
        caracteresTexto: p.caracteresTexto,
        esEscaneado: p.esEscaneado,
        tiempoProcesoMs: p.tiempoProcesoMs,
        contenidoTexto: fullText,
      };
    });
    callbacks.onPliegos(combinados);
  };

  // 1. Documento principal del workspace
  const wsPath = `workspaces/${workspaceId}`;
  unsubscribers.push(
    onSnapshot(
      doc(db, 'workspaces', workspaceId),
      { includeMetadataChanges: true },
      snap => {
        const meta: SnapshotSyncMeta = {
          fromCache: snap.metadata.fromCache,
          hasPendingWrites: snap.metadata.hasPendingWrites,
        };
        reportFirestoreSnapshotState(meta);
        if (!snap.exists()) return;
        const d = snap.data();
        callbacks.onWorkspaceFields(
          {
            config: {
              apiUrl: d.configApiUrl || '',
              r2AccountId: d.configR2AccountId || 'e1d197bd1aa5e242733d883eab2a9322',
              r2Bucket: d.configR2Bucket || 'backup-obra-132kv',
            },
            notasCampo: typeof d.notasCampo === 'string' ? d.notasCampo : '',
            ultimoInforme: typeof d.ultimoInforme === 'string' ? d.ultimoInforme : '',
            megabytesR2: typeof d.megabytesR2 === 'string' ? d.megabytesR2 : '0 MB',
            defaultDriveFolderId: typeof d.defaultDriveFolderId === 'string' ? d.defaultDriveFolderId : '',
            memberUids: Array.isArray(d.memberUids) ? d.memberUids : [uid],
          },
          meta
        );
      },
      error => {
        if (isFirestoreQuotaError(error)) {
          console.warn(`[FirestoreSync] Listener en espera por límite de cuota (${wsPath})`);
          reportFirestoreSnapshotState({ fromCache: true, hasPendingWrites: false });
          return;
        }
        reportFirestoreNetworkError(error, wsPath);
        if (isFirestoreOfflineError(error)) {
          console.warn(`[FirestoreSync] Listener pausado sin red (${wsPath})`);
          return;
        }
        handleFirestoreError(error, OperationType.GET, wsPath);
      }
    )
  );

  // Helper genérico para subcolecciones con query filtrada por memberUids
  const listenSubcollection = (
    sub: string,
    handler: (docs: Array<Record<string, any>>, meta: SnapshotSyncMeta) => void
  ) => {
    const pathStr = `workspaces/${workspaceId}/${sub}`;
    const qRef = query(
      collection(db, 'workspaces', workspaceId, sub),
      where('memberUids', 'array-contains', uid)
    );
    unsubscribers.push(
      onSnapshot(
        qRef,
        { includeMetadataChanges: true },
        snap => {
          const meta: SnapshotSyncMeta = {
            fromCache: snap.metadata.fromCache,
            hasPendingWrites: snap.metadata.hasPendingWrites,
          };
          reportFirestoreSnapshotState(meta);
          handler(
            snap.docs.map(d => ({ ...d.data(), id: d.id })),
            meta
          );
        },
        error => {
          if (isFirestoreQuotaError(error)) {
            console.warn(`[FirestoreSync] Listener en espera por límite de cuota (${pathStr})`);
            reportFirestoreSnapshotState({ fromCache: true, hasPendingWrites: false });
            return;
          }
          reportFirestoreNetworkError(error, pathStr);
          if (isFirestoreOfflineError(error)) {
            console.warn(`[FirestoreSync] Listener pausado sin red (${pathStr})`);
            return;
          }
          handleFirestoreError(error, OperationType.LIST, pathStr);
        }
      )
    );
  };

  listenSubcollection('hitos', (docs, meta) => {
    if (docs.length === 0) return;
    const hitos: Hito[] = docs
      .map(d => ({
        id: d.id,
        codigo: d.codigo || '',
        nombre: d.nombre || '',
        frente: d.frente || '',
        fechaObjetivo: d.fechaObjetivo || '',
        pesoContractual: d.pesoContractual || '',
        responsable: d.responsable || '',
        requisitosCriticos: Array.isArray(d.requisitosCriticos) ? d.requisitosCriticos : [],
        planosRequeridos: Array.isArray(d.planosRequeridos) ? d.planosRequeridos : [],
      }))
      .sort((a, b) => (a.fechaObjetivo || '').localeCompare(b.fechaObjetivo || ''));
    callbacks.onHitos(hitos, meta);
  });

  listenSubcollection('planos', (docs, meta) => {
    if (docs.length === 0) return;
    const planos: Plano[] = docs.map(d => {
      const est = String(d.estado || '').trim();
      const estNorm = est.toLowerCase();
      const esPend =
        estNorm.includes('pendiente de emisi') ||
        estNorm.includes('sin emitir') ||
        estNorm.includes('no emitido') ||
        estNorm.includes('a emitir') ||
        estNorm.includes('por emitir');
      return {
        codigo: d.codigo || d.id,
        descripcion: d.descripcion || '',
        disciplina: d.disciplina || '',
        revision: d.revision || '',
        proyecto: d.proyecto || '',
        estado: est,
        selloApc: esPend ? false : Boolean(d.selloApc),
        emitido: esPend ? false : undefined,
        urlDrive: d.urlDrive || '',
        urlR2: d.urlR2 || '',
        fecha: d.fecha || '',
      };
    });
    callbacks.onPlanos(planos, meta);
  });

  listenSubcollection('interferencias', (docs, meta) => {
    if (docs.length === 0 && meta.fromCache) return;
    const lista: Interferencia[] = docs.map(d => ({
      id: d.id,
      empresa: d.empresa || '',
      tipoInterferencia: d.tipoInterferencia || '',
      normativa: d.normativa || '',
      estadoTramite: d.estadoTramite || '',
      vanosAfectados: d.vanosAfectados || '',
      faltantes: Array.isArray(d.faltantes) ? d.faltantes : [],
      carpetaNombre: d.carpetaNombre || '',
      carpetaDriveId: d.carpetaDriveId || '',
      archivoSolicitudNombre: d.archivoSolicitudNombre || '',
      archivoSolicitudId: d.archivoSolicitudId || '',
      archivoSolicitudUrl: d.archivoSolicitudUrl || '',
      fechaDocumento: d.fechaDocumento || '',
      resumenSolicitud: d.resumenSolicitud || '',
      origen: d.origen === 'manual' ? 'manual' : 'drive',
      archivosCarpetaCount: Number(d.archivosCarpetaCount || 0),
      documentosLeidos: Array.isArray(d.documentosLeidos) ? d.documentosLeidos : [],
    }));
    callbacks.onInterferencias(lista, meta);
  });

  listenSubcollection('pliegos', docs => {
    latestPliegoDocs = docs;
    emitPliegosCombinados();
  });

  listenSubcollection('pliego_chunks', docs => {
    const nextMap = new Map<string, Array<{ idx: number; text: string }>>();
    for (const d of docs) {
      const pId = String(d.pliegoId || '');
      if (!pId) continue;
      const arr = nextMap.get(pId) || [];
      arr.push({ idx: Number(d.chunkIndex || 0), text: String(d.contenidoTexto || '') });
      nextMap.set(pId, arr);
    }
    latestChunksByPliego = nextMap;
    emitPliegosCombinados();
  });

  listenSubcollection('minutas', docs => {
    const minutas: MinutaReunion[] = docs
      .map(d => ({
        id: d.id,
        codigo: d.codigo || '',
        titulo: d.titulo || '',
        fechaReunion: d.fechaReunion || '',
        frente: d.frente || '',
        participantes: d.participantes || '',
        origen: d.origen || 'texto',
        nombreArchivo: d.nombreArchivo || '',
        driveFileId: d.driveFileId || '',
        driveUrl: d.driveUrl || '',
        driveRuta: d.driveRuta || '',
        driveModifiedTime: d.driveModifiedTime || '',
        resumen: d.resumen || '',
        contenidoTexto: d.contenidoTexto || '',
        fechaCarga: d.fechaCarga || '',
      }))
      .sort((a, b) => (b.fechaReunion || '').localeCompare(a.fechaReunion || ''));
    callbacks.onMinutas(minutas);
  });

  listenSubcollection('compromisos', docs => {
    const comps: CompromisoMinuta[] = docs.map(d => ({
      id: d.id,
      minutaId: d.minutaId || '',
      minutaCodigo: d.minutaCodigo || '',
      minutaFecha: d.minutaFecha || '',
      numeroItem: d.numeroItem || '',
      descripcion: d.descripcion || '',
      responsable: d.responsable || '',
      area: d.area || '',
      frente: d.frente || '',
      fechaLimite: d.fechaLimite || '',
      estado: d.estado || 'PENDIENTE',
      observaciones: d.observaciones || '',
      documentosRelacionados: Array.isArray(d.documentosRelacionados) ? d.documentosRelacionados : [],
      notasPedidoIds: Array.isArray(d.notasPedidoIds) ? d.notasPedidoIds : [],
    }));
    callbacks.onCompromisos(comps);
  });

  listenSubcollection('notas_pedido', docs => {
    const notas: NotaPedidoIngenieria[] = docs
      .map(d => ({
        id: d.id,
        numeroNota: d.numeroNota || '',
        fechaEmision: d.fechaEmision || '',
        emisor: d.emisor || '',
        destinatario: d.destinatario || '',
        frente: d.frente || '',
        asunto: d.asunto || '',
        plazoDescargoDias: Number(d.plazoDescargoDias || 5),
        compromisoIds: Array.isArray(d.compromisoIds) ? d.compromisoIds : [],
        minutasReferenciadas: Array.isArray(d.minutasReferenciadas) ? d.minutasReferenciadas : [],
        contenidoMarkdown: d.contenidoMarkdown || '',
        fuenteGeneracion: d.fuenteGeneracion || '',
      }))
      .sort((a, b) => (b.fechaEmision || '').localeCompare(a.fechaEmision || ''));
    callbacks.onNotasPedido(notas);
  });

  listenSubcollection('fotos_campo', docs => {
    const fotos: FotoCampo[] = docs.map(d => ({
      id: d.id,
      nombre: d.nombre || '',
      fecha: d.fecha || '',
      dataUrl: d.dataUrl || '',
      analisisIA: d.analisisIA || '',
      frente: d.frente || '',
      interferenciaId: d.interferenciaId || '',
    }));
    callbacks.onFotosCampo(fotos);
  });

  if (callbacks.onAudiosCampo) {
    listenSubcollection('audios_campo', docs => {
      const audios: NotaAudio[] = docs.map(d => ({
        id: d.id,
        fecha: d.fecha || '',
        duracion: d.duracion || '0:00',
        dataUrl: d.dataUrl || '',
        transcripcion: d.transcripcion || '',
      }));
      callbacks.onAudiosCampo?.(audios);
    });
  }

  if (callbacks.onChatAdjuntos) {
    listenSubcollection('chat_adjuntos', docs => {
      const adjuntos: ChatAdjuntoPdf[] = docs.map(d => ({
        id: d.id,
        nombre: d.nombre || '',
        tipoMime: d.tipoMime || 'application/pdf',
        tamanioBytes: Number(d.tamanioBytes || 0),
        tamanioTexto: d.tamanioTexto || '0 KB',
        fechaSubida: d.fechaSubida || '',
        paginas: Number(d.paginas || 0),
        caracteresTexto: Number(d.caracteresTexto || 0),
        esEscaneado: Boolean(d.esEscaneado),
        tiempoProcesoMs: Number(d.tiempoProcesoMs || 0),
        metricasDetectadas: Array.isArray(d.metricasDetectadas) ? d.metricasDetectadas : [],
        contenidoTexto: d.contenidoTexto || '',
      }));
      callbacks.onChatAdjuntos?.(adjuntos);
    });
  }

  listenSubcollection('notas_libro', (docs, meta) => {
    if (docs.length === 0 && meta.fromCache) return;
    const notasLibro: NotaLibro[] = docs
      .map(d => ({
        id: d.id,
        codigo: d.codigo || '',
        tipoNota: d.tipoNota || 'Comunicación',
        titulo: d.titulo || '',
        fecha: d.fecha || '',
        actorEmisor: d.actorEmisor || 'Otro',
        emisorDetalle: d.emisorDetalle || '',
        actorReceptor: d.actorReceptor || 'Otro',
        receptorDetalle: d.receptorDetalle || '',
        sentido: d.sentido || 'informativa',
        frente: d.frente || '',
        referenciasNotas: Array.isArray(d.referenciasNotas) ? d.referenciasNotas : [],
        respondeANotas: Array.isArray(d.respondeANotas) ? d.respondeANotas : [],
        respondidaPorNotas: Array.isArray(d.respondidaPorNotas) ? d.respondidaPorNotas : [],
        estadoRespuesta: d.estadoRespuesta || 'SIN_RESPUESTA',
        preguntasOPuntos: Array.isArray(d.preguntasOPuntos) ? d.preguntasOPuntos : [],
        respuestasODescargos: Array.isArray(d.respuestasODescargos) ? d.respuestasODescargos : [],
        resumen: d.resumen || '',
        contenidoTexto: d.contenidoTexto || '',
        origen: d.origen || 'archivo',
        nombreArchivo: d.nombreArchivo || '',
        driveFileId: d.driveFileId || '',
        driveUrl: d.driveUrl || '',
        driveRuta: d.driveRuta || '',
        driveModifiedTime: d.driveModifiedTime || '',
        fechaCarga: d.fechaCarga || '',
        manualOverride: Boolean(d.manualOverride),
      }))
      .sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
    callbacks.onNotasLibro(notasLibro, meta);
  });

  return () => {
    for (const unsub of unsubscribers) {
      unsub();
    }
  };
}

export interface WorkspaceIAControlState {
  modelosPagosHabilitados: boolean;
  usuariosPagosAutorizados: string[];
  limitesPorUsuarioUsd?: Record<string, number>;
}

function normalizeAuthorizedEmailsList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().toLowerCase();
    if (!clean || clean.length < 3 || clean.length > 200 || !clean.includes('@') || !clean.includes('.')) {
      continue;
    }
    seen.add(clean);
    if (seen.size >= 50) break;
  }
  return Array.from(seen).sort();
}

function normalizeUserUsdLimitsMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const clean = k.trim().toLowerCase();
    if (!clean || clean.length < 3 || clean.length > 200 || !clean.includes('@') || !clean.includes('.')) {
      continue;
    }
    const num = Number(v);
    if (Number.isFinite(num) && num >= 0) {
      out[clean] = Math.min(1000, Number(num.toFixed(4)));
    }
    if (Object.keys(out).length >= 50) break;
  }
  return out;
}

export function subscribeWorkspaceIAControl(
  workspaceId: string,
  onChange: (state: WorkspaceIAControlState | null) => void
): () => void {
  const safeWsId = sanitizeFirestoreId(workspaceId, 'ws');
  const controlRef = doc(db, 'workspaces', safeWsId, 'config', 'ia_control');
  return onSnapshot(
    controlRef,
    snap => {
      if (!snap.exists()) {
        onChange(null);
        return;
      }
      const data = snap.data();
      onChange({
        modelosPagosHabilitados: Boolean(data?.modelosPagosHabilitados),
        usuariosPagosAutorizados: normalizeAuthorizedEmailsList(data?.usuariosPagosAutorizados),
        limitesPorUsuarioUsd: normalizeUserUsdLimitsMap(data?.limitesPorUsuarioUsd),
      });
    },
    error => {
      console.warn(
        `[FirestoreSync] No se pudo suscribir a workspaces/${safeWsId}/config/ia_control:`,
        error?.message || error
      );
      onChange(null);
    }
  );
}

export async function setWorkspaceIAControl(
  session: WorkspaceSessionInfo,
  state: WorkspaceIAControlState
): Promise<void> {
  assertFirestoreWriteReady('ia_control');
  const safeWsId = sanitizeFirestoreId(session.workspaceId, 'ws');
  const controlPath = `workspaces/${safeWsId}/config/ia_control`;
  const controlRef = doc(db, 'workspaces', safeWsId, 'config', 'ia_control');
  const cleanUsers = normalizeAuthorizedEmailsList(state.usuariosPagosAutorizados);
  const cleanLimits = normalizeUserUsdLimitsMap(state.limitesPorUsuarioUsd);

  try {
    const snap = await getDoc(controlRef);
    const updatedByEmail = clampStr(session.email || '', 200);
    const updatedByUid = clampStr(session.uid, 128);
    if (!snap.exists()) {
      await setDoc(controlRef, {
        id: 'ia_control',
        workspaceId: safeWsId,
        modelosPagosHabilitados: Boolean(state.modelosPagosHabilitados),
        usuariosPagosAutorizados: cleanUsers,
        limitesPorUsuarioUsd: cleanLimits,
        updatedByEmail,
        updatedByUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(controlRef, {
        modelosPagosHabilitados: Boolean(state.modelosPagosHabilitados),
        usuariosPagosAutorizados: cleanUsers,
        limitesPorUsuarioUsd: cleanLimits,
        updatedByEmail,
        updatedByUid,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, controlPath);
  }
}

// ============================================================================
// Multi-Thread Chat History Sync (users/{userId}/chatThreads/{threadId})
// ============================================================================

function timestampToMs(val: unknown, fallbackId?: string): number {
  if (val && typeof (val as Timestamp).toMillis === 'function') {
    return (val as Timestamp).toMillis();
  }
  if (fallbackId) {
    const m = /^(?:usr|ai)-(\d+)$/.exec(fallbackId);
    if (m) return Number(m[1]);
  }
  return Date.now();
}

export async function createChatThreadDoc(params: {
  uid: string;
  threadId?: string;
  title?: string;
  titleGenerated?: boolean;
}): Promise<string> {
  const safeUid = sanitizeFirestoreId(params.uid, 'usr');
  const safeThreadId = sanitizeFirestoreId(
    params.threadId || `thr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    'thr'
  );
  const pathStr = `users/${safeUid}/chatThreads/${safeThreadId}`;
  const ref = doc(db, 'users', safeUid, 'chatThreads', safeThreadId);

  try {
    await setDoc(ref, {
      id: safeThreadId,
      ownerId: safeUid,
      title: clampStr(params.title || 'Nuevo chat', 160) || 'Nuevo chat',
      lastMessagePreview: '',
      messageCount: 0,
      titleGenerated: Boolean(params.titleGenerated),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return safeThreadId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, pathStr);
    return safeThreadId;
  }
}

export function subscribeChatThreads(
  uid: string,
  onChange: (threads: ChatThread[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const safeUid = sanitizeFirestoreId(uid, 'usr');
  const pathStr = `users/${safeUid}/chatThreads`;
  const qRef = query(
    collection(db, 'users', safeUid, 'chatThreads'),
    where('ownerId', '==', safeUid)
  );

  return onSnapshot(
    qRef,
    snap => {
      const threads: ChatThread[] = snap.docs
        .map(d => {
          const data = d.data();
          return {
            id: d.id,
            title: clampStr(data.title || 'Nuevo chat', 160) || 'Nuevo chat',
            lastMessagePreview: clampStr(data.lastMessagePreview || '', 240),
            messageCount: typeof data.messageCount === 'number' ? data.messageCount : 0,
            titleGenerated: Boolean(data.titleGenerated),
            createdAtMs: timestampToMs(data.createdAt),
            updatedAtMs: timestampToMs(data.updatedAt),
          };
        })
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs || b.createdAtMs - a.createdAtMs);
      onChange(threads);
    },
    err => {
      if (isFirestoreOfflineError(err) || isFirestoreQuotaError(err)) {
        if (onError) onError(err);
        return;
      }
      try {
        handleFirestoreError(err, OperationType.LIST, pathStr);
      } catch (wrapped) {
        if (onError) onError(wrapped);
      }
    }
  );
}

export function subscribeChatThreadMessages(
  uid: string,
  threadId: string,
  onChange: (messages: MensajeChat[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const safeUid = sanitizeFirestoreId(uid, 'usr');
  const safeThreadId = sanitizeFirestoreId(threadId, 'thr');
  const pathStr = `users/${safeUid}/chatThreads/${safeThreadId}/messages`;
  const qRef = query(
    collection(db, 'users', safeUid, 'chatThreads', safeThreadId, 'messages'),
    where('ownerId', '==', safeUid)
  );

  return onSnapshot(
    qRef,
    snap => {
      const msgs: MensajeChat[] = snap.docs
        .map(d => {
          const data = d.data();
          let precisionMeta: GeminiPrecisionMeta | undefined;
          if (typeof data.precisionMetaJson === 'string' && data.precisionMetaJson.trim()) {
            try {
              precisionMeta = JSON.parse(data.precisionMetaJson) as GeminiPrecisionMeta;
            } catch {}
          }
          const adjNombres = Array.isArray(data.adjuntosNombres)
            ? data.adjuntosNombres.filter((x: unknown): x is string => typeof x === 'string' && x.length > 0)
            : [];
          return {
            id: d.id,
            texto: typeof data.texto === 'string' ? data.texto : '',
            esUsuario: Boolean(data.esUsuario),
            fecha: typeof data.fecha === 'string' ? data.fecha : '',
            ...(adjNombres.length > 0 ? { adjuntosNombres: adjNombres } : {}),
            ...(precisionMeta ? { precisionMeta } : {}),
            createdAtMs: timestampToMs(data.createdAt, d.id),
          };
        })
        .sort(
          (a, b) =>
            (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0) || a.id.localeCompare(b.id)
        );
      onChange(msgs);
    },
    err => {
      if (isFirestoreOfflineError(err) || isFirestoreQuotaError(err)) {
        if (onError) onError(err);
        return;
      }
      try {
        handleFirestoreError(err, OperationType.LIST, pathStr);
      } catch (wrapped) {
        if (onError) onError(wrapped);
      }
    }
  );
}

export async function saveChatMessageToThread(params: {
  uid: string;
  threadId: string;
  message: MensajeChat;
  updateThreadPreview?: boolean;
}): Promise<void> {
  const safeUid = sanitizeFirestoreId(params.uid, 'usr');
  const safeThreadId = sanitizeFirestoreId(params.threadId, 'thr');
  const safeMsgId = sanitizeFirestoreId(params.message.id, 'msg');
  const msgPath = `users/${safeUid}/chatThreads/${safeThreadId}/messages/${safeMsgId}`;
  const msgRef = doc(db, 'users', safeUid, 'chatThreads', safeThreadId, 'messages', safeMsgId);
  const threadRef = doc(db, 'users', safeUid, 'chatThreads', safeThreadId);

  const textoFinal = clampStr(params.message.texto || '...', 150000) || '...';
  const fechaFinal = clampStr(params.message.fecha || '', 64);
  const adjuntosNombres = clampStringArray(params.message.adjuntosNombres, 20, 260);
  let precisionMetaJson = '';
  if (params.message.precisionMeta) {
    try {
      precisionMetaJson = clampStr(JSON.stringify(params.message.precisionMeta), 2000);
    } catch {
      precisionMetaJson = '';
    }
  }

  try {
    const existingSnap = await getDoc(msgRef);
    const batch = writeBatch(db);
    if (!existingSnap.exists()) {
      batch.set(msgRef, {
        id: safeMsgId,
        threadId: safeThreadId,
        ownerId: safeUid,
        texto: textoFinal,
        esUsuario: Boolean(params.message.esUsuario),
        fecha: fechaFinal,
        adjuntosNombres,
        precisionMetaJson,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.update(threadRef, {
        lastMessagePreview: clampStr(textoFinal.replace(/\s+/g, ' ').trim(), 240),
        messageCount: increment(1),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(msgRef, {
        texto: textoFinal,
        fecha: fechaFinal,
        adjuntosNombres,
        precisionMetaJson,
        updatedAt: serverTimestamp(),
      });
      if (params.updateThreadPreview !== false) {
        batch.update(threadRef, {
          lastMessagePreview: clampStr(textoFinal.replace(/\s+/g, ' ').trim(), 240),
          updatedAt: serverTimestamp(),
        });
      }
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, msgPath);
  }
}

export async function renameChatThreadDoc(params: {
  uid: string;
  threadId: string;
  title: string;
  titleGenerated?: boolean;
}): Promise<void> {
  const safeUid = sanitizeFirestoreId(params.uid, 'usr');
  const safeThreadId = sanitizeFirestoreId(params.threadId, 'thr');
  const pathStr = `users/${safeUid}/chatThreads/${safeThreadId}`;
  const threadRef = doc(db, 'users', safeUid, 'chatThreads', safeThreadId);
  const cleanTitle = clampStr(params.title.trim() || 'Nuevo chat', 160) || 'Nuevo chat';

  const payload: Record<string, any> = {
    title: cleanTitle,
    updatedAt: serverTimestamp(),
  };
  if (typeof params.titleGenerated === 'boolean') {
    payload.titleGenerated = params.titleGenerated;
  }

  try {
    await updateDoc(threadRef, payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, pathStr);
  }
}

export async function deleteChatThreadCascade(uid: string, threadId: string): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid, 'usr');
  const safeThreadId = sanitizeFirestoreId(threadId, 'thr');
  const pathStr = `users/${safeUid}/chatThreads/${safeThreadId}`;

  try {
    const msgsSnap = await getDocs(
      query(
        collection(db, 'users', safeUid, 'chatThreads', safeThreadId, 'messages'),
        where('ownerId', '==', safeUid)
      )
    );
    let batch = writeBatch(db);
    let ops = 0;
    for (const d of msgsSnap.docs) {
      batch.delete(d.ref);
      ops++;
      if (ops >= 350) {
        await batch.commit();
        batch = writeBatch(db);
        ops = 0;
      }
    }
    batch.delete(doc(db, 'users', safeUid, 'chatThreads', safeThreadId));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, pathStr);
  }
}
