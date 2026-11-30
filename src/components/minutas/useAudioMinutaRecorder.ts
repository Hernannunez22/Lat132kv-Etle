import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AudioMinutaResultado, SubidaProgresoInfo } from '../../context/AppContext';
import { CompromisoMinuta, MinutaReunion } from '../../types';
import { apiFetch, tryReadJsonResponse } from '../../utils/apiClient';
import {
  appendAudioChunkIDB,
  assembleAudioChunksIDB,
  clearAudioChunksIDB,
  clearAudioMinutaDraft,
  deletePendingBlobIDB,
  getPendingBlobIDB,
  hasSignificantAudioDraft,
  listOrphanAudioChunkDraftIdsIDB,
  loadAudioMinutaDraft,
  PENDING_AUDIO_BLOB_ID,
  saveAudioMinutaDraft,
  savePendingBlobIDB,
} from '../../utils/minutaDraftStorage';
import { AudioConfigStatus, FRENTES_OPCIONES, SubVistaMinutas } from './minutasHelpers';

export interface PendingAudioBackup {
  nombre: string;
  mimeType: string;
  size: number;
  blob: Blob;
  origen: 'grabacion_interrumpida' | 'pendiente_subida';
  createdAtMs: number;
}

interface UseAudioMinutaRecorderParams {
  hoyIso: string;
  mostrarAudioMinuta: boolean;
  puedeUsarModelosPagos: boolean;
  transcribirAudioMinuta: (
    archivo: File | Blob,
    meta: {
      nombreArchivo?: string;
      modeloMinutaId?: string;
      codigo?: string;
      titulo?: string;
      fechaReunion?: string;
      frente?: string;
      participantes?: string;
      motor?: 'gratuito' | 'gemini';
      onJobIdCreated?: (jobId: string) => void;
    },
    onProgress?: (info: SubidaProgresoInfo) => void
  ) => Promise<AudioMinutaResultado>;
  reanudarTranscripcionAudio: (
    jobId: string,
    onProgress?: (info: SubidaProgresoInfo) => void
  ) => Promise<AudioMinutaResultado>;
  registrarMinutaTexto: (params: {
    codigo?: string;
    titulo?: string;
    fechaReunion?: string;
    frente?: string;
    participantes?: string;
    contenidoTexto: string;
    extraerAutomaticamente?: boolean;
  }) => Promise<{
    minuta: MinutaReunion;
    compromisosExtraidos: CompromisoMinuta[];
  }>;
  limpiarMensajes: () => void;
  setErrorAccion: React.Dispatch<React.SetStateAction<string | null>>;
  setMensajeOk: React.Dispatch<React.SetStateAction<string | null>>;
  setMostrarAudioMinuta: React.Dispatch<React.SetStateAction<boolean>>;
  setSubVista: React.Dispatch<React.SetStateAction<SubVistaMinutas>>;
}

export function useAudioMinutaRecorder({
  hoyIso,
  mostrarAudioMinuta,
  puedeUsarModelosPagos,
  transcribirAudioMinuta,
  reanudarTranscripcionAudio,
  registrarMinutaTexto,
  limpiarMensajes,
  setErrorAccion,
  setMensajeOk,
  setMostrarAudioMinuta,
  setSubVista,
}: UseAudioMinutaRecorderParams) {
  const initialDraftRef = useRef(loadAudioMinutaDraft());
  const audioFileInputRef = useRef<HTMLInputElement>(null);

  const [audioConfig, setAudioConfig] = useState<AudioConfigStatus | null>(null);
  const [audioModeloId, setAudioModeloId] = useState<string>(
    () => initialDraftRef.current?.audioModeloId || ''
  );
  const [audioMotor, setAudioMotor] = useState<'gratuito' | 'gemini'>(
    () => (initialDraftRef.current?.audioMotor === 'gemini' ? 'gemini' : 'gratuito')
  );
  useEffect(() => {
    if (!puedeUsarModelosPagos && audioMotor !== 'gratuito') {
      setAudioMotor('gratuito');
    }
  }, [puedeUsarModelosPagos, audioMotor]);

  const [audioCodigo, setAudioCodigo] = useState(() => initialDraftRef.current?.audioCodigo || '');
  const [audioFecha, setAudioFecha] = useState(
    () => initialDraftRef.current?.audioFecha || hoyIso
  );
  const [audioFrente, setAudioFrente] = useState(
    () => initialDraftRef.current?.audioFrente || FRENTES_OPCIONES[0]
  );
  const [audioTitulo, setAudioTitulo] = useState(() => initialDraftRef.current?.audioTitulo || '');
  const [audioParticipantes, setAudioParticipantes] = useState(
    () =>
      initialDraftRef.current?.audioParticipantes ||
      'UTE · Ingeniería / Proyectista · Inspección'
  );
  const [recEstado, setRecEstado] = useState<'inactivo' | 'grabando' | 'pausado'>('inactivo');
  const [recSegundos, setRecSegundos] = useState(() => initialDraftRef.current?.recSegundos || 0);
  const [recBytesAprox, setRecBytesAprox] = useState(
    () => initialDraftRef.current?.recBytesAprox || 0
  );
  const [procesandoAudio, setProcesandoAudio] = useState(false);
  const [progresoAudio, setProgresoAudio] = useState<SubidaProgresoInfo | null>(null);
  const [resultadoAudio, setResultadoAudio] = useState<AudioMinutaResultado | null>(
    () => initialDraftRef.current?.resultadoAudio || null
  );
  const [borradorEditado, setBorradorEditado] = useState(
    () => initialDraftRef.current?.borradorEditado || ''
  );
  const [verTranscripcionLiteral, setVerTranscripcionLiteral] = useState(false);
  const [guardandoBorradorAudio, setGuardandoBorradorAudio] = useState(false);

  const [serverAudioJobId, setServerAudioJobId] = useState<string | null>(
    () => initialDraftRef.current?.serverAudioJobId || null
  );
  const [pendingAudioBackup, setPendingAudioBackup] = useState<PendingAudioBackup | null>(null);
  const [draftAudioRecuperadoNotice, setDraftAudioRecuperadoNotice] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const wakeLockRef = useRef<any>(null);
  const recTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const cancelRecFlagRef = useRef<boolean>(false);

  const activeRecordingDraftIdRef = useRef<string | null>(
    initialDraftRef.current?.activeRecordingDraftId || null
  );
  const activeRecordingMimeRef = useRef<string | null>(
    initialDraftRef.current?.activeRecordingMimeType || null
  );
  const chunkIndexRef = useRef<number>(0);
  const idbHydratedRef = useRef<boolean>(false);

  const persistirDraftSnapshot = useCallback(
    (overrides?: Partial<{
      activeRecordingDraftId: string | null;
      activeRecordingMimeType: string | null;
      recSegundos: number;
      recBytesAprox: number;
      pendingAudioBackup: PendingAudioBackup | null;
      serverAudioJobId: string | null;
      resultadoAudio: AudioMinutaResultado | null;
      borradorEditado: string;
      mostrarAudioMinuta: boolean;
    }>) => {
      const pBackup =
        overrides && 'pendingAudioBackup' in overrides
          ? overrides.pendingAudioBackup
          : pendingAudioBackup;
      const activeId =
        overrides && 'activeRecordingDraftId' in overrides
          ? overrides.activeRecordingDraftId
          : activeRecordingDraftIdRef.current;
      const activeMime =
        overrides && 'activeRecordingMimeType' in overrides
          ? overrides.activeRecordingMimeType
          : activeRecordingMimeRef.current;
      const jobId =
        overrides && 'serverAudioJobId' in overrides ? overrides.serverAudioJobId : serverAudioJobId;
      const resAud =
        overrides && 'resultadoAudio' in overrides ? overrides.resultadoAudio : resultadoAudio;
      const borrador =
        overrides && 'borradorEditado' in overrides ? overrides.borradorEditado : borradorEditado;
      const secs = overrides && 'recSegundos' in overrides ? overrides.recSegundos : recSegundos;
      const bytes = overrides && 'recBytesAprox' in overrides ? overrides.recBytesAprox : recBytesAprox;
      const visible =
        overrides && 'mostrarAudioMinuta' in overrides
          ? overrides.mostrarAudioMinuta
          : mostrarAudioMinuta;

      const draft = {
        activeRecordingDraftId: activeId || null,
        activeRecordingMimeType: activeMime || null,
        recSegundos: secs || 0,
        recBytesAprox: bytes || 0,
        pendingAudioBlobId: pBackup ? PENDING_AUDIO_BLOB_ID : null,
        pendingAudioName: pBackup?.nombre || null,
        pendingAudioMime: pBackup?.mimeType || null,
        pendingAudioSize: pBackup?.size || null,
        serverAudioJobId: jobId || null,
        audioModeloId,
        audioMotor,
        audioCodigo,
        audioFecha,
        audioFrente,
        audioTitulo,
        audioParticipantes,
        mostrarAudioMinuta: Boolean(visible),
        resultadoAudio: resAud || null,
        borradorEditado: borrador || '',
        updatedAtMs: Date.now(),
      };

      if (hasSignificantAudioDraft(draft)) {
        saveAudioMinutaDraft(draft);
      } else {
        clearAudioMinutaDraft();
      }
    },
    [
      pendingAudioBackup,
      serverAudioJobId,
      resultadoAudio,
      borradorEditado,
      recSegundos,
      recBytesAprox,
      mostrarAudioMinuta,
      audioModeloId,
      audioMotor,
      audioCodigo,
      audioFecha,
      audioFrente,
      audioTitulo,
      audioParticipantes,
    ]
  );

  // Persistir automáticamente metadata, borrador y resultado cuando cambian
  useEffect(() => {
    if (!idbHydratedRef.current) return;
    persistirDraftSnapshot();
  }, [persistirDraftSnapshot]);

  // Al montar: recuperar chunks huérfanos, audio pendiente de subida, job en curso o borrador editado
  useEffect(() => {
    let cancel = false;
    (async () => {
      const saved = initialDraftRef.current;
      try {
        let recoveredBackup: PendingAudioBackup | null = null;

        // 1. Revisar si quedó una grabación en vivo interrumpida por caída/recarga
        const orphanIds = await listOrphanAudioChunkDraftIdsIDB();
        const candidateDraftId =
          saved?.activeRecordingDraftId || (orphanIds.length > 0 ? orphanIds[0] : null);

        if (candidateDraftId) {
          const assembled = await assembleAudioChunksIDB(
            candidateDraftId,
            saved?.activeRecordingMimeType || 'audio/webm'
          );
          if (assembled && assembled.blob.size > 0) {
            const mime = assembled.blob.type || saved?.activeRecordingMimeType || 'audio/webm';
            const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
            const fechaBase = saved?.audioFecha || hoyIso;
            const nombre = `reunion_recuperada_${fechaBase}.${ext}`;
            await savePendingBlobIDB({
              id: PENDING_AUDIO_BLOB_ID,
              kind: 'audio',
              nombre,
              mimeType: mime,
              size: assembled.blob.size,
              createdAtMs: Date.now(),
              blob: assembled.blob,
            });
            recoveredBackup = {
              nombre,
              mimeType: mime,
              size: assembled.blob.size,
              blob: assembled.blob,
              origen: 'grabacion_interrumpida',
              createdAtMs: Date.now(),
            };
          }
          await clearAudioChunksIDB(candidateDraftId);
          activeRecordingDraftIdRef.current = null;
        }

        // 2. Si no hubo chunks huérfanos pero había un archivo/audio pendiente en IDB
        if (!recoveredBackup) {
          const pendingRec = await getPendingBlobIDB(PENDING_AUDIO_BLOB_ID);
          if (pendingRec && pendingRec.blob && pendingRec.blob.size > 0) {
            recoveredBackup = {
              nombre: pendingRec.nombre,
              mimeType: pendingRec.mimeType,
              size: pendingRec.size,
              blob: pendingRec.blob,
              origen: 'pendiente_subida',
              createdAtMs: pendingRec.createdAtMs,
            };
          }
        }

        if (cancel) return;

        if (recoveredBackup) {
          setPendingAudioBackup(recoveredBackup);
          setMostrarAudioMinuta(true);
          setDraftAudioRecuperadoNotice(
            recoveredBackup.origen === 'grabacion_interrumpida'
              ? `Se recuperó la grabación interrumpida "${recoveredBackup.nombre}" guardada localmente en el navegador.`
              : `Se recuperó el audio "${recoveredBackup.nombre}" pendiente de transcripción/subida.`
          );
        } else if (saved?.resultadoAudio || saved?.borradorEditado?.trim()) {
          setMostrarAudioMinuta(true);
          setDraftAudioRecuperadoNotice(
            'Se recuperó tu borrador de minuta de audio pendiente de guardar.'
          );
        }

        // 3. Si el servidor estaba procesando un job y no teníamos resultado todavía, intentar retomarlo
        if (saved?.serverAudioJobId && !saved?.resultadoAudio) {
          setMostrarAudioMinuta(true);
          if (typeof navigator === 'undefined' || navigator.onLine) {
            setProcesandoAudio(true);
            setProgresoAudio({
              fase: 'procesando',
              porcentaje: 10,
              detalle: 'Retomando seguimiento de transcripción en el servidor...',
            });
            try {
              const res = await reanudarTranscripcionAudio(saved.serverAudioJobId, info => {
                if (!cancel) setProgresoAudio(info);
              });
              if (cancel) return;
              setResultadoAudio(res);
              setBorradorEditado(res.borradorMarkdown);
              setServerAudioJobId(null);
              await deletePendingBlobIDB(PENDING_AUDIO_BLOB_ID);
              setPendingAudioBackup(null);
              setDraftAudioRecuperadoNotice(
                'La transcripción que había quedado en proceso finalizó y fue recuperada.'
              );
              setMensajeOk(
                `Transcripción retomada y completada en ${res.segmentosProcesados} tramo(s). Revisa y guarda la minuta.`
              );
            } catch (resumeErr: any) {
              if (cancel) return;
              const msg = String(resumeErr?.message || '');
              if (msg.includes('no encontrado') || msg.includes('404')) {
                setServerAudioJobId(null);
              }
              if (recoveredBackup) {
                setErrorAccion(
                  'El servidor reinició la tarea anterior, pero tu audio sigue guardado en el navegador. Pulsa "Reintentar transcripción".'
                );
              } else {
                setErrorAccion(
                  msg || 'No se pudo retomar el seguimiento de audio en el servidor.'
                );
              }
            } finally {
              if (!cancel) {
                setProcesandoAudio(false);
                setProgresoAudio(null);
              }
            }
          }
        }
      } finally {
        idbHydratedRef.current = true;
      }
    })();
    return () => {
      cancel = true;
    };
    // Solo al montar
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let cancel = false;
    (async () => {
      try {
        const res = await apiFetch('/api/minutas/audio/config');
        if (!res.ok || cancel) return;
        const data = await tryReadJsonResponse(res);
        if (data?.exito && !cancel) {
          setAudioConfig({
            groqConfigurado: Boolean(data.groqConfigurado),
            groqVistaSegura: data.groqVistaSegura || null,
            openRouterConfigurado: Boolean(data.openRouterConfigurado),
            geminiConfigurado: Boolean(data.geminiConfigurado),
          });
        }
      } catch {}
    })();
    return () => {
      cancel = true;
    };
  }, [mostrarAudioMinuta]);

  const liberarRecursosGrabacion = () => {
    if (recTimerRef.current) {
      clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    if (wakeLockRef.current) {
      try {
        wakeLockRef.current.release();
      } catch {}
      wakeLockRef.current = null;
    }
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
  };

  useEffect(() => {
    return () => {
      // No borrar los fragmentos de IndexedDB al desmontar: si se cambia de pestaña o recarga,
      // el audio grabado hasta ese segundo permanece recuperable.
      cancelRecFlagRef.current = true;
      liberarRecursosGrabacion();
    };
  }, []);

  useEffect(() => {
    if (recEstado === 'inactivo') return;
    const onBeforeUnload = (ev: BeforeUnloadEvent) => {
      ev.preventDefault();
      ev.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [recEstado]);

  const procesarBlobAudioHaciaMinuta = async (blob: Blob, nombreArchivo: string) => {
    limpiarMensajes();
    const mimeType = blob.type || 'audio/webm';
    const backup: PendingAudioBackup = {
      nombre: nombreArchivo,
      mimeType,
      size: blob.size,
      blob,
      origen: 'pendiente_subida',
      createdAtMs: Date.now(),
    };
    await savePendingBlobIDB({
      id: PENDING_AUDIO_BLOB_ID,
      kind: 'audio',
      nombre: nombreArchivo,
      mimeType,
      size: blob.size,
      createdAtMs: backup.createdAtMs,
      blob,
    });
    setPendingAudioBackup(backup);
    persistirDraftSnapshot({
      pendingAudioBackup: backup,
      activeRecordingDraftId: null,
      mostrarAudioMinuta: true,
    });

    setProcesandoAudio(true);
    setResultadoAudio(null);
    setBorradorEditado('');
    setVerTranscripcionLiteral(false);
    setProgresoAudio({
      fase: 'subiendo',
      porcentaje: 2,
      detalle: `Preparando "${nombreArchivo}" (${(blob.size / (1024 * 1024)).toFixed(1)} MB)...`,
    });

    try {
      const res = await transcribirAudioMinuta(
        blob,
        {
          nombreArchivo,
          modeloMinutaId: audioModeloId,
          codigo: audioCodigo.trim() || undefined,
          titulo: audioTitulo.trim() || undefined,
          fechaReunion: audioFecha || hoyIso,
          frente: audioFrente || undefined,
          participantes: audioParticipantes.trim() || undefined,
          motor: audioMotor,
          onJobIdCreated: jobId => {
            setServerAudioJobId(jobId);
            persistirDraftSnapshot({ serverAudioJobId: jobId, pendingAudioBackup: backup });
          },
        },
        info => setProgresoAudio(info)
      );
      setResultadoAudio(res);
      setBorradorEditado(res.borradorMarkdown);
      setServerAudioJobId(null);
      await deletePendingBlobIDB(PENDING_AUDIO_BLOB_ID);
      setPendingAudioBackup(null);
      setDraftAudioRecuperadoNotice(null);
      persistirDraftSnapshot({
        resultadoAudio: res,
        borradorEditado: res.borradorMarkdown,
        serverAudioJobId: null,
        pendingAudioBackup: null,
      });
      setMensajeOk(
        `Audio transcrito en ${res.segmentosProcesados} tramo(s) y borrador de minuta redactado. Revisa y guarda los compromisos.`
      );
    } catch (err: any) {
      setErrorAccion(
        `${err?.message || 'Error transcribiendo el audio de reunión.'} Tu audio sigue guardado localmente en el navegador para reintentar o descargar.`
      );
    } finally {
      setProcesandoAudio(false);
      setProgresoAudio(null);
    }
  };

  const handleIniciarGrabacionReunion = async () => {
    limpiarMensajes();
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setErrorAccion('Tu navegador no admite grabación de micrófono directa. Usa "Subir Audio".');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const mimeCandidates = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
      ];
      const selectedMime =
        typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function'
          ? mimeCandidates.find(m => MediaRecorder.isTypeSupported(m))
          : undefined;

      const recorder = new MediaRecorder(stream, {
        ...(selectedMime ? { mimeType: selectedMime } : {}),
        audioBitsPerSecond: 32000,
      });

      const draftId = `rec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      activeRecordingDraftIdRef.current = draftId;
      activeRecordingMimeRef.current = recorder.mimeType || selectedMime || 'audio/webm';
      chunkIndexRef.current = 0;

      audioChunksRef.current = [];
      cancelRecFlagRef.current = false;
      setRecSegundos(0);
      setRecBytesAprox(0);
      setDraftAudioRecuperadoNotice(null);
      persistirDraftSnapshot({
        activeRecordingDraftId: draftId,
        activeRecordingMimeType: activeRecordingMimeRef.current,
        recSegundos: 0,
        recBytesAprox: 0,
      });

      recorder.ondataavailable = ev => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
          const idx = chunkIndexRef.current++;
          void appendAudioChunkIDB(draftId, idx, ev.data);
          setRecBytesAprox(prev => prev + ev.data.size);
        }
      };

      recorder.onstop = () => {
        const mimeFinal = recorder.mimeType || selectedMime || 'audio/webm';
        const chunks = [...audioChunksRef.current];
        const fueCancelado = cancelRecFlagRef.current;
        const currentDraftId = activeRecordingDraftIdRef.current;
        liberarRecursosGrabacion();
        setRecEstado('inactivo');

        if (fueCancelado || chunks.length === 0) {
          return;
        }
        activeRecordingDraftIdRef.current = null;
        void clearAudioChunksIDB(currentDraftId);
        const ext = mimeFinal.includes('mp4') ? 'm4a' : mimeFinal.includes('ogg') ? 'ogg' : 'webm';
        const blobFinal = new Blob(chunks, { type: mimeFinal });
        void procesarBlobAudioHaciaMinuta(
          blobFinal,
          `reunion_${audioFecha || hoyIso}_${Date.now()}.${ext}`
        );
      };

      mediaRecorderRef.current = recorder;
      recorder.start(2000);
      setRecEstado('grabando');

      recTimerRef.current = setInterval(() => {
        setRecSegundos(prev => prev + 1);
      }, 1000);

      if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
        try {
          wakeLockRef.current = await (navigator as any).wakeLock.request('screen');
        } catch {}
      }
    } catch (err: any) {
      liberarRecursosGrabacion();
      setRecEstado('inactivo');
      activeRecordingDraftIdRef.current = null;
      setErrorAccion(
        err?.message || 'No se pudo acceder al micrófono. Verifica los permisos del navegador.'
      );
    }
  };

  const handlePausarReanudarGrabacion = () => {
    const rec = mediaRecorderRef.current;
    if (!rec) return;
    if (recEstado === 'grabando' && rec.state === 'recording') {
      rec.pause();
      if (recTimerRef.current) {
        clearInterval(recTimerRef.current);
        recTimerRef.current = null;
      }
      setRecEstado('pausado');
    } else if (recEstado === 'pausado' && rec.state === 'paused') {
      rec.resume();
      recTimerRef.current = setInterval(() => {
        setRecSegundos(prev => prev + 1);
      }, 1000);
      setRecEstado('grabando');
    }
  };

  const handleFinalizarGrabacion = () => {
    const rec = mediaRecorderRef.current;
    if (!rec) return;
    cancelRecFlagRef.current = false;
    if (rec.state !== 'inactive') {
      rec.stop();
    }
  };

  const handleDescartarGrabacion = () => {
    const rec = mediaRecorderRef.current;
    const currentDraftId = activeRecordingDraftIdRef.current;
    cancelRecFlagRef.current = true;
    activeRecordingDraftIdRef.current = null;
    audioChunksRef.current = [];
    setRecSegundos(0);
    setRecBytesAprox(0);
    void clearAudioChunksIDB(currentDraftId);
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    } else {
      liberarRecursosGrabacion();
      setRecEstado('inactivo');
    }
  };

  const handleSubirArchivoAudio = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await procesarBlobAudioHaciaMinuta(file, file.name);
  };

  const handleReintentarAudioPendiente = async () => {
    if (!pendingAudioBackup || procesandoAudio) return;
    await procesarBlobAudioHaciaMinuta(pendingAudioBackup.blob, pendingAudioBackup.nombre);
  };

  const handleDescargarAudioPendiente = () => {
    if (!pendingAudioBackup) return;
    const url = URL.createObjectURL(pendingAudioBackup.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = pendingAudioBackup.nombre;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const handleDescartarAudioPendiente = async () => {
    const currentDraftId = activeRecordingDraftIdRef.current;
    activeRecordingDraftIdRef.current = null;
    await deletePendingBlobIDB(PENDING_AUDIO_BLOB_ID);
    await clearAudioChunksIDB(currentDraftId);
    setPendingAudioBackup(null);
    setServerAudioJobId(null);
    setResultadoAudio(null);
    setBorradorEditado('');
    setDraftAudioRecuperadoNotice(null);
    clearAudioMinutaDraft();
  };

  const handleGuardarBorradorAudioComoMinuta = async () => {
    if (!borradorEditado.trim()) {
      setErrorAccion('El borrador de la minuta está vacío.');
      return;
    }
    limpiarMensajes();
    setGuardandoBorradorAudio(true);
    try {
      const res = await registrarMinutaTexto({
        codigo: audioCodigo.trim() || undefined,
        titulo: audioTitulo.trim() || undefined,
        fechaReunion: audioFecha || hoyIso,
        frente: audioFrente,
        participantes: audioParticipantes.trim() || undefined,
        contenidoTexto: borradorEditado.trim(),
        extraerAutomaticamente: true,
      });
      setMensajeOk(
        `Minuta ${res.minuta.codigo} guardada desde audio con ${res.compromisosExtraidos.length} compromiso(s) extraído(s).`
      );
      activeRecordingDraftIdRef.current = null;
      await deletePendingBlobIDB(PENDING_AUDIO_BLOB_ID);
      await clearAudioChunksIDB();
      clearAudioMinutaDraft();
      setPendingAudioBackup(null);
      setServerAudioJobId(null);
      setResultadoAudio(null);
      setBorradorEditado('');
      setAudioCodigo('');
      setAudioTitulo('');
      setRecSegundos(0);
      setRecBytesAprox(0);
      setDraftAudioRecuperadoNotice(null);
      setMostrarAudioMinuta(false);
      setSubVista('compromisos');
    } catch (err: any) {
      setErrorAccion(
        `${err?.message || 'Error guardando la minuta generada.'} Tu borrador sigue guardado localmente en el navegador.`
      );
    } finally {
      setGuardandoBorradorAudio(false);
    }
  };

  return {
    audioFileInputRef,
    audioConfig,
    audioModeloId,
    setAudioModeloId,
    audioMotor,
    setAudioMotor,
    audioCodigo,
    setAudioCodigo,
    audioFecha,
    setAudioFecha,
    audioFrente,
    setAudioFrente,
    audioTitulo,
    setAudioTitulo,
    audioParticipantes,
    setAudioParticipantes,
    recEstado,
    recSegundos,
    recBytesAprox,
    procesandoAudio,
    progresoAudio,
    resultadoAudio,
    setResultadoAudio,
    borradorEditado,
    setBorradorEditado,
    verTranscripcionLiteral,
    setVerTranscripcionLiteral,
    guardandoBorradorAudio,
    pendingAudioBackup,
    draftAudioRecuperadoNotice,
    handleIniciarGrabacionReunion,
    handlePausarReanudarGrabacion,
    handleFinalizarGrabacion,
    handleDescartarGrabacion,
    handleSubirArchivoAudio,
    handleReintentarAudioPendiente,
    handleDescargarAudioPendiente,
    handleDescartarAudioPendiente,
    handleGuardarBorradorAudioComoMinuta,
  };
}
