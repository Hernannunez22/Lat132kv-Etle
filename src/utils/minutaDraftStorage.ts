import type { AudioMinutaResultado } from '../context/sharedTypes';

const DB_NAME = 'obras132kv_minutas_drafts_idb';
const DB_VERSION = 1;
const STORE_AUDIO_CHUNKS = 'audio_chunks';
const STORE_PENDING_BLOBS = 'pending_blobs';

export const PENDING_AUDIO_BLOB_ID = 'pending_audio_minuta';
export const PENDING_FILE_BLOB_ID = 'pending_file_minuta';

const DRAFT_TEXTO_KEY = 'draft_minuta_texto_132kv';
const DRAFT_AUDIO_KEY = 'draft_minuta_audio_132kv';

export interface AudioChunkRecord {
  id: string;
  draftId: string;
  index: number;
  chunk: Blob;
  createdAtMs: number;
}

export interface PendingBlobRecord {
  id: string;
  kind: 'audio' | 'minuta_file';
  nombre: string;
  mimeType: string;
  size: number;
  createdAtMs: number;
  blob: Blob;
}

export interface TextMinutaDraft {
  minCodigo: string;
  minTitulo: string;
  minFecha: string;
  minFrente: string;
  minParticipantes: string;
  minTexto: string;
  mostrarAltaMinuta: boolean;
  pendingFileName?: string | null;
  pendingFileSize?: number | null;
  pendingFileMime?: string | null;
  updatedAtMs: number;
}

export interface AudioMinutaDraft {
  activeRecordingDraftId: string | null;
  activeRecordingMimeType: string | null;
  recSegundos: number;
  recBytesAprox: number;
  pendingAudioBlobId: string | null;
  pendingAudioName: string | null;
  pendingAudioMime: string | null;
  pendingAudioSize: number | null;
  serverAudioJobId: string | null;
  audioModeloId: string;
  audioMotor: 'gratuito' | 'gemini';
  audioCodigo: string;
  audioFecha: string;
  audioFrente: string;
  audioTitulo: string;
  audioParticipantes: string;
  mostrarAudioMinuta: boolean;
  resultadoAudio: AudioMinutaResultado | null;
  borradorEditado: string;
  updatedAtMs: number;
}

function openDraftDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB no disponible'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_AUDIO_CHUNKS)) {
        const chunksStore = db.createObjectStore(STORE_AUDIO_CHUNKS, { keyPath: 'id' });
        chunksStore.createIndex('draftId', 'draftId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_PENDING_BLOBS)) {
        db.createObjectStore(STORE_PENDING_BLOBS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function appendAudioChunkIDB(
  draftId: string,
  index: number,
  chunk: Blob
): Promise<void> {
  if (!draftId || !chunk || chunk.size === 0) return;
  try {
    const db = await openDraftDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_AUDIO_CHUNKS, 'readwrite');
      const record: AudioChunkRecord = {
        id: `${draftId}__${String(index).padStart(6, '0')}`,
        draftId,
        index,
        chunk,
        createdAtMs: Date.now(),
      };
      tx.objectStore(STORE_AUDIO_CHUNKS).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (err) {
    console.warn('[MinutaDraftIDB] Error guardando fragmento de audio:', err);
  }
}

export async function assembleAudioChunksIDB(
  draftId: string,
  mimeType = 'audio/webm'
): Promise<{ blob: Blob; chunkCount: number; totalBytes: number } | null> {
  if (!draftId) return null;
  try {
    const db = await openDraftDB();
    const records = await new Promise<AudioChunkRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_AUDIO_CHUNKS, 'readonly');
      const idx = tx.objectStore(STORE_AUDIO_CHUNKS).index('draftId');
      const req = idx.getAll(IDBKeyRange.only(draftId));
      req.onsuccess = () => resolve((req.result as AudioChunkRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (records.length === 0) return null;
    records.sort((a, b) => a.index - b.index);
    const blobs = records.map(r => r.chunk).filter(Boolean);
    if (blobs.length === 0) return null;
    const combined = new Blob(blobs, { type: mimeType || blobs[0]?.type || 'audio/webm' });
    if (combined.size === 0) return null;
    return {
      blob: combined,
      chunkCount: blobs.length,
      totalBytes: combined.size,
    };
  } catch {
    return null;
  }
}

export async function clearAudioChunksIDB(draftId?: string | null): Promise<void> {
  try {
    const db = await openDraftDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_AUDIO_CHUNKS, 'readwrite');
      const store = tx.objectStore(STORE_AUDIO_CHUNKS);
      if (!draftId) {
        store.clear();
      } else {
        const idx = store.index('draftId');
        const req = idx.getAllKeys(IDBKeyRange.only(draftId));
        req.onsuccess = () => {
          const keys = req.result || [];
          for (const k of keys) {
            store.delete(k);
          }
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignorar error de limpieza
  }
}

export async function listOrphanAudioChunkDraftIdsIDB(): Promise<string[]> {
  try {
    const db = await openDraftDB();
    const records = await new Promise<AudioChunkRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_AUDIO_CHUNKS, 'readonly');
      const req = tx.objectStore(STORE_AUDIO_CHUNKS).getAll();
      req.onsuccess = () => resolve((req.result as AudioChunkRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    const ids = new Set<string>();
    for (const r of records) {
      if (r?.draftId) ids.add(r.draftId);
    }
    return Array.from(ids);
  } catch {
    return [];
  }
}

export async function savePendingBlobIDB(record: PendingBlobRecord): Promise<void> {
  try {
    const db = await openDraftDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PENDING_BLOBS, 'readwrite');
      tx.objectStore(STORE_PENDING_BLOBS).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (err) {
    console.warn('[MinutaDraftIDB] Error guardando blob pendiente:', err);
  }
}

export async function getPendingBlobIDB(id: string): Promise<PendingBlobRecord | null> {
  try {
    const db = await openDraftDB();
    const rec = await new Promise<PendingBlobRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_PENDING_BLOBS, 'readonly');
      const req = tx.objectStore(STORE_PENDING_BLOBS).get(id);
      req.onsuccess = () => resolve((req.result as PendingBlobRecord) || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return rec;
  } catch {
    return null;
  }
}

export async function deletePendingBlobIDB(id: string): Promise<void> {
  try {
    const db = await openDraftDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PENDING_BLOBS, 'readwrite');
      tx.objectStore(STORE_PENDING_BLOBS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignorar error de borrado
  }
}

export function loadTextMinutaDraft(): TextMinutaDraft | null {
  try {
    const raw = localStorage.getItem(DRAFT_TEXTO_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed as TextMinutaDraft;
  } catch {
    return null;
  }
}

export function saveTextMinutaDraft(draft: TextMinutaDraft): void {
  try {
    localStorage.setItem(DRAFT_TEXTO_KEY, JSON.stringify(draft));
  } catch {
    // Ignorar errores de cuota
  }
}

export function clearTextMinutaDraft(): void {
  try {
    localStorage.removeItem(DRAFT_TEXTO_KEY);
  } catch {
    // Ignorar
  }
}

export function hasSignificantTextDraft(draft: TextMinutaDraft | null): boolean {
  if (!draft) return false;
  return Boolean(
    draft.minCodigo?.trim() ||
      draft.minTitulo?.trim() ||
      draft.minTexto?.trim() ||
      draft.pendingFileName
  );
}

export function loadAudioMinutaDraft(): AudioMinutaDraft | null {
  try {
    const raw = localStorage.getItem(DRAFT_AUDIO_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed as AudioMinutaDraft;
  } catch {
    return null;
  }
}

export function saveAudioMinutaDraft(draft: AudioMinutaDraft): void {
  try {
    localStorage.setItem(DRAFT_AUDIO_KEY, JSON.stringify(draft));
  } catch {
    // Si resultadoAudio es demasiado grande para localStorage, guardar sin transcripcionMarcaTiempo
    try {
      if (draft.resultadoAudio) {
        const compact: AudioMinutaDraft = {
          ...draft,
          resultadoAudio: {
            ...draft.resultadoAudio,
            transcripcionMarcaTiempo: draft.resultadoAudio.transcripcionMarcaTiempo.slice(0, 40000),
            transcripcionLimpia: draft.resultadoAudio.transcripcionLimpia.slice(0, 40000),
          },
        };
        localStorage.setItem(DRAFT_AUDIO_KEY, JSON.stringify(compact));
      }
    } catch {
      // Ignorar
    }
  }
}

export function clearAudioMinutaDraft(): void {
  try {
    localStorage.removeItem(DRAFT_AUDIO_KEY);
  } catch {
    // Ignorar
  }
}

export function hasSignificantAudioDraft(draft: AudioMinutaDraft | null): boolean {
  if (!draft) return false;
  return Boolean(
    draft.activeRecordingDraftId ||
      draft.pendingAudioBlobId ||
      draft.serverAudioJobId ||
      draft.resultadoAudio ||
      draft.borradorEditado?.trim() ||
      draft.audioCodigo?.trim() ||
      draft.audioTitulo?.trim()
  );
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
