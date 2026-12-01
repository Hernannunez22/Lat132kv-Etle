import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
  ReactNode,
} from 'react';
import {
  MensajeChat,
  ChatThread,
  PrecisionNivelId,
  GeminiPrecisionState,
  GeminiPrecisionMeta,
} from '../types';
import { buscarYExtraerDePliegosReales } from '../data/pliegosContractuales';
import { apiFetch, tryReadJsonResponse } from '../utils/apiClient';
import {
  extraerDriveFolderId,
  getGoogleDriveAccessToken,
  setDriveExpiredNotice,
} from '../utils/googleAuth';
import {
  createChatThreadDoc,
  deleteChatThreadCascade,
  renameChatThreadDoc,
  saveChatMessageToThread,
  subscribeChatThreadMessages,
  subscribeChatThreads,
} from '../utils/firestoreSync';
import { useAuth } from './AuthContext';
import { useDrive } from './DriveContext';
import { usePliegos } from './PliegosContext';
import { useObra } from './ObraContext';
import { useMinutas } from './MinutasContext';
import { esDocumentoEquipamiento, esPlanoConciliadoEnDrive } from '../utils/planoAprobacion';

export interface ChatContextType {
  chatMessages: MensajeChat[];
  threads: ChatThread[];
  activeThreadId: string | null;
  isLoadingThreads: boolean;
  isLoadingMessages: boolean;
  subscribeToThreads: (uidOverride?: string) => () => void;
  createThread: (title?: string) => Promise<string | null>;
  selectThread: (threadId: string) => Promise<void>;
  renameThread: (threadId: string, title: string) => Promise<void>;
  deleteThread: (threadId: string) => Promise<void>;
  sendChatMessage: (texto: string, precisionOverride?: PrecisionNivelId) => Promise<void>;
  clearChat: () => void;
}

const ChatContext = createContext<ChatContextType | undefined>(undefined);

function buildWelcomeMessage(): MensajeChat {
  return {
    id: 'init-1',
    texto:
      '⚡ **Asistente Integral de Ingeniería Eléctrica 132 kV, Documentos de Obra y Auditoría**\n\n' +
      'Puedes consultarme cualquier tema técnico o documental:\n' +
      '- **Memorias Descriptivas, Estudios de Suelos y Docs de Drive:** conecta Google Drive con **"Docs Drive"** para buscar y leer archivos reales de cualquier carpeta (ej. `ET-LE-OC-MD-*`).\n' +
      '- **Libro de Comunicaciones / Notas de Libro:** lee NP, OS y NS diferenciando **Actores (UTE, TRANSNOA, Inspección)** para detectar discrepancias y contestaciones.\n' +
      '- **Pliegos, Planos PDF y Cálculos / Normativa:** contrasta cláusulas, hitos, interferencias o responde consultas técnicas abiertas (AEA, CIRSOC, IRAM, IEC).',
    esUsuario: false,
    fecha: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  };
}

function buildProvisionalTitle(msg: string): string {
  const words = msg
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .slice(0, 5);
  const joined = words.join(' ').slice(0, 80).trim();
  if (!joined) return 'Nuevo chat';
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

export const ChatProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { firebaseUid, precisionNivel, puedeUsarModelosPagos, setGeminiPrecisionState } = useAuth();
  const { driveFolderId, setHasDriveToken, setDriveDocsCount } = useDrive();
  const {
    pliegosReales,
    planoCompararA,
    planoCompararB,
    chatAdjuntos,
    hidratarPliegoEnServidorLocal,
    resincronizarPliegosDesdeIDB,
  } = usePliegos();
  const {
    planos,
    hitos,
    interferencias,
    notasLibro,
    notasCampo,
    totalPlanificados,
    hidratarNotasLibroEnServidorLocal,
  } = useObra();
  const { minutas, compromisosMinutas, notasPedido } = useMinutas();

  const [chatMessages, setChatMessages] = useState<MensajeChat[]>(() => [buildWelcomeMessage()]);
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [isLoadingThreads, setIsLoadingThreads] = useState<boolean>(false);
  const [isLoadingMessages, setIsLoadingMessages] = useState<boolean>(false);

  const activeThreadIdRef = useRef<string | null>(null);
  const initialSelectionDoneForUidRef = useRef<string | null>(null);
  const streamingMsgRef = useRef<{ threadId: string; userMsg?: MensajeChat; aiMsg: MensajeChat } | null>(null);
  const manuallyRenamedThreadsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    activeThreadIdRef.current = activeThreadId;
    if (firebaseUid && activeThreadId) {
      try {
        localStorage.setItem(`last_active_chat_thread_${firebaseUid}`, activeThreadId);
      } catch {}
    }
  }, [activeThreadId, firebaseUid]);

  const subscribeToThreads = useCallback(
    (uidOverride?: string): (() => void) => {
      const targetUid = uidOverride || firebaseUid;
      if (!targetUid) {
        setThreads([]);
        setIsLoadingThreads(false);
        return () => {};
      }

      setIsLoadingThreads(true);
      return subscribeChatThreads(
        targetUid,
        lista => {
          setThreads(lista);
          setIsLoadingThreads(false);

          const currentId = activeThreadIdRef.current;
          const currentStillExists = currentId ? lista.some(t => t.id === currentId) : false;

          if (initialSelectionDoneForUidRef.current !== targetUid) {
            initialSelectionDoneForUidRef.current = targetUid;
            let savedId: string | null = null;
            try {
              savedId = localStorage.getItem(`last_active_chat_thread_${targetUid}`);
            } catch {}

            if (savedId && lista.some(t => t.id === savedId)) {
              activeThreadIdRef.current = savedId;
              setActiveThreadId(savedId);
            } else if (lista.length > 0) {
              activeThreadIdRef.current = lista[0].id;
              setActiveThreadId(lista[0].id);
            } else {
              activeThreadIdRef.current = null;
              setActiveThreadId(null);
              setChatMessages([buildWelcomeMessage()]);
            }
          } else if (currentId && !currentStillExists) {
            const nextId = lista[0]?.id || null;
            activeThreadIdRef.current = nextId;
            setActiveThreadId(nextId);
            if (!nextId) {
              setChatMessages([buildWelcomeMessage()]);
            }
          }
        },
        err => {
          console.warn('[ChatThreads] Error suscribiendo hilos:', err);
          setIsLoadingThreads(false);
        }
      );
    },
    [firebaseUid]
  );

  // Suscripción automática a hilos cuando Firebase Auth está autenticado
  useEffect(() => {
    if (!firebaseUid) {
      initialSelectionDoneForUidRef.current = null;
      activeThreadIdRef.current = null;
      setThreads([]);
      setActiveThreadId(null);
      setIsLoadingThreads(false);
      setIsLoadingMessages(false);
      setChatMessages([buildWelcomeMessage()]);
      return;
    }

    const unsub = subscribeToThreads(firebaseUid);
    return () => {
      unsub();
    };
  }, [firebaseUid, subscribeToThreads]);

  // Suscripción en tiempo real a los mensajes del hilo activo
  useEffect(() => {
    if (!firebaseUid || !activeThreadId) {
      setIsLoadingMessages(false);
      return;
    }

    setIsLoadingMessages(true);
    const currentThreadId = activeThreadId;
    const unsubMsgs = subscribeChatThreadMessages(
      firebaseUid,
      currentThreadId,
      remoteMsgs => {
        setIsLoadingMessages(false);
        if (activeThreadIdRef.current !== currentThreadId) return;

        const inFlight =
          streamingMsgRef.current && streamingMsgRef.current.threadId === currentThreadId
            ? streamingMsgRef.current
            : null;

        if (remoteMsgs.length === 0 && !inFlight) {
          setChatMessages([buildWelcomeMessage()]);
          return;
        }

        const merged: MensajeChat[] = [...remoteMsgs];
        if (inFlight) {
          if (inFlight.userMsg && !merged.some(m => m.id === inFlight.userMsg!.id)) {
            merged.push(inFlight.userMsg);
          }
          if (!merged.some(m => m.id === inFlight.aiMsg.id)) {
            merged.push(inFlight.aiMsg);
          }
        }
        setChatMessages(merged);
      },
      err => {
        console.warn('[ChatThreads] Error cargando mensajes del hilo:', err);
        setIsLoadingMessages(false);
      }
    );

    return () => {
      unsubMsgs();
    };
  }, [firebaseUid, activeThreadId]);

  const createThread = useCallback(
    async (title?: string): Promise<string | null> => {
      const cleanTitle = (title || '').trim() || 'Nuevo chat';
      const currentId = activeThreadIdRef.current;

      // Si ya estamos en un hilo vacío "Nuevo chat" sin mensajes de usuario y no se especificó un título nuevo, reutilizarlo
      if (
        !title &&
        firebaseUid &&
        currentId &&
        chatMessages.filter(m => m.esUsuario).length === 0 &&
        threads.some(t => t.id === currentId && t.messageCount === 0)
      ) {
        setChatMessages([buildWelcomeMessage()]);
        return currentId;
      }

      setChatMessages([buildWelcomeMessage()]);

      if (!firebaseUid) {
        activeThreadIdRef.current = null;
        setActiveThreadId(null);
        return null;
      }

      const newId = await createChatThreadDoc({
        uid: firebaseUid,
        title: cleanTitle,
        titleGenerated: Boolean(title?.trim()),
      });
      activeThreadIdRef.current = newId;
      setActiveThreadId(newId);
      return newId;
    },
    [firebaseUid, chatMessages, threads]
  );

  const selectThread = useCallback(
    async (threadId: string): Promise<void> => {
      if (!threadId || activeThreadIdRef.current === threadId) return;
      activeThreadIdRef.current = threadId;
      setActiveThreadId(threadId);
      setIsLoadingMessages(true);
    },
    []
  );

  const renameThread = useCallback(
    async (threadId: string, title: string): Promise<void> => {
      const clean = title.trim();
      if (!clean || !firebaseUid) return;
      manuallyRenamedThreadsRef.current.add(threadId);
      setThreads(prev =>
        prev.map(t => (t.id === threadId ? { ...t, title: clean, titleGenerated: true } : t))
      );
      await renameChatThreadDoc({
        uid: firebaseUid,
        threadId,
        title: clean,
        titleGenerated: true,
      });
    },
    [firebaseUid]
  );

  const deleteThread = useCallback(
    async (threadId: string): Promise<void> => {
      if (!firebaseUid || !threadId) return;
      const remaining = threads.filter(t => t.id !== threadId);
      setThreads(remaining);

      if (activeThreadIdRef.current === threadId) {
        const nextId = remaining[0]?.id || null;
        activeThreadIdRef.current = nextId;
        setActiveThreadId(nextId);
        if (!nextId) {
          setChatMessages([buildWelcomeMessage()]);
          try {
            localStorage.removeItem(`last_active_chat_thread_${firebaseUid}`);
          } catch {}
        }
      }

      await deleteChatThreadCascade(firebaseUid, threadId);
    },
    [firebaseUid, threads]
  );

  const generarTituloAutomaticoHilo = useCallback(
    async (uid: string, threadId: string, primerMensaje: string) => {
      try {
        const res = await apiFetch('/api/gemini/chat-title', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mensaje: primerMensaje.slice(0, 1200) }),
        });
        const data = await tryReadJsonResponse<{ exito?: boolean; title?: string }>(res);
        const tituloGenerado = typeof data?.title === 'string' ? data.title.trim() : '';
        if (!tituloGenerado || manuallyRenamedThreadsRef.current.has(threadId)) return;

        await renameChatThreadDoc({
          uid,
          threadId,
          title: tituloGenerado,
          titleGenerated: true,
        });
      } catch {
        // Mantener título provisional si falla la llamada de titulado
      }
    },
    []
  );

  const construirContextoObra = useCallback(
    (consulta?: string) => {
      const planosIngenieria = planos.filter(
        p => !esDocumentoEquipamiento(p.codigo, p.descripcion)
      );
      const planosEmitidos = planosIngenieria.filter(esPlanoConciliadoEnDrive);
      const apcCount = planosIngenieria.filter(
        p => Boolean(p.selloApc) && !/observ/i.test(p.estado || '')
      ).length;
      const resumenPorDisciplina: Record<string, { total: number; apc: number }> = {};
      for (const p of planosEmitidos) {
        const disc = p.disciplina || 'General';
        if (!resumenPorDisciplina[disc]) resumenPorDisciplina[disc] = { total: 0, apc: 0 };
        resumenPorDisciplina[disc].total += 1;
        if (p.selloApc && !/observ/i.test(p.estado || '')) resumenPorDisciplina[disc].apc += 1;
      }

      // Buscar sobre TODOS los planos de ingeniería los que coincidan con la consulta + completar hasta 120 representativos
      const tokensConsulta = (consulta || '')
        .toLowerCase()
        .split(/\s+/)
        .filter(t => t.length >= 2);
      const planosOrdenados = [...planosIngenieria]
        .map(p => {
          const txt = `${p.codigo} ${p.descripcion} ${p.disciplina} ${p.proyecto} ${p.estado || ''}`.toLowerCase();
          let sc = 0;
          for (const t of tokensConsulta) {
            if (txt.includes(t)) sc += 10;
          }
          if (esPlanoConciliadoEnDrive(p)) sc += 2;
          return { p, sc };
        })
        .sort((a, b) => b.sc - a.sc)
        .slice(0, 120)
        .map(({ p }) => ({
          codigo: p.codigo,
          descripcion: p.descripcion,
          disciplina: p.disciplina,
          revision: p.revision,
          proyecto: p.proyecto,
          estado: p.estado,
          selloApc: p.selloApc,
          conciliadoDrive: esPlanoConciliadoEnDrive(p),
        }));

      return {
        resumenPlanos: {
          totalPlanificados,
          emitidos: planosEmitidos.length,
          conSelloApc: apcCount,
          porDisciplina: resumenPorDisciplina,
          planosRelevantesYCatalogo: planosOrdenados,
        },
        hitos: hitos.map(h => ({
          codigo: h.codigo,
          nombre: h.nombre,
          frente: h.frente,
          fechaObjetivo: h.fechaObjetivo,
          pesoContractual: h.pesoContractual,
          responsable: h.responsable,
        })),
        interferencias: interferencias.map(i => ({
          empresa: i.empresa,
          tipoInterferencia: i.tipoInterferencia,
          estadoTramite: i.estadoTramite,
          vanosAfectados: i.vanosAfectados,
          fechaDocumento: i.fechaDocumento,
          resumenSolicitud: i.resumenSolicitud ? i.resumenSolicitud.slice(0, 350) : '',
        })),
        minutas: minutas.map(m => ({
          codigo: m.codigo,
          titulo: m.titulo,
          fechaReunion: m.fechaReunion,
          frente: m.frente,
          resumen: m.resumen ? m.resumen.slice(0, 350) : '',
        })),
        compromisosMinutas: compromisosMinutas.map(c => ({
          minutaCodigo: c.minutaCodigo,
          minutaFecha: c.minutaFecha,
          numeroItem: c.numeroItem,
          descripcion: c.descripcion ? c.descripcion.slice(0, 260) : '',
          responsable: c.responsable,
          frente: c.frente,
          fechaLimite: c.fechaLimite,
          estado: c.estado,
        })),
        notasPedido: notasPedido.map(n => ({
          numeroNota: n.numeroNota,
          fechaEmision: n.fechaEmision,
          emisor: n.emisor,
          destinatario: n.destinatario,
          frente: n.frente,
          asunto: n.asunto,
        })),
        notasLibroResumen: notasLibro.map(n => ({
          id: n.id,
          codigo: n.codigo,
          tipoNota: n.tipoNota,
          titulo: n.titulo,
          fecha: n.fecha,
          actorEmisor: n.actorEmisor,
          emisorDetalle: n.emisorDetalle,
          actorReceptor: n.actorReceptor,
          receptorDetalle: n.receptorDetalle,
          sentido: n.sentido,
          estadoRespuesta: n.estadoRespuesta,
          respondeANotas: n.respondeANotas,
          respondidaPorNotas: n.respondidaPorNotas,
          referenciasNotas: n.referenciasNotas,
          resumen: n.resumen ? n.resumen.slice(0, 240) : '',
        })),
        notasCampo: notasCampo ? notasCampo.slice(0, 6000) : '',
      };
    },
    [
      planos,
      totalPlanificados,
      hitos,
      interferencias,
      minutas,
      compromisosMinutas,
      notasPedido,
      notasLibro,
      notasCampo,
    ]
  );

  const ejecutarStreamChat = useCallback(
    async (
      msg: string,
      historial: string,
      historialMensajes: Array<{ rol: 'usuario' | 'asistente'; texto: string }>,
      pliegoIds: string[],
      contextoObra: Record<string, any>,
      idAi: string,
      targetThreadId: string | null,
      driveAccessToken?: string,
      driveFolderIdParam?: string,
      precisionOverride?: PrecisionNivelId
    ): Promise<{
      ok: boolean;
      needsSync?: boolean;
      limitReached?: boolean;
      errorMsg?: string;
      finalText?: string;
      precisionMeta?: GeminiPrecisionMeta;
    }> => {
      const res = await apiFetch('/api/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mensaje: msg,
          historial,
          historialMensajes,
          pliegoIds,
          contextoObra,
          driveAccessToken,
          driveFolderId: driveFolderIdParam,
          precisionNivel: puedeUsarModelosPagos ? precisionOverride || precisionNivel : 'gratuito',
        }),
      });

      const cType = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok || !res.body || cType.includes('text/html')) {
        let detail = `HTTP ${res.status}`;
        try {
          const errJson = await tryReadJsonResponse(res);
          if (errJson?.error) detail = `${detail}: ${String(errJson.error)}`;
        } catch {}
        return { ok: false, errorMsg: detail };
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let acumulado = '';
      let needsSync = false;
      let streamErr = '';
      let streamPrecisionMeta: GeminiPrecisionMeta | undefined;

      const updateAiUi = (updater: (m: MensajeChat) => MensajeChat) => {
        if (streamingMsgRef.current && streamingMsgRef.current.aiMsg.id === idAi) {
          streamingMsgRef.current = {
            ...streamingMsgRef.current,
            aiMsg: updater(streamingMsgRef.current.aiMsg),
          };
        }
        if (!targetThreadId || activeThreadIdRef.current === targetThreadId) {
          setChatMessages(prev => prev.map(m => (m.id === idAi ? updater(m) : m)));
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const eventos = buffer.split('\n\n');
        buffer = eventos.pop() || '';

        for (const evt of eventos) {
          const line = evt.trim();
          if (!line.startsWith('data:')) continue;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr) continue;
          try {
            const payload = JSON.parse(jsonStr);
            if (payload.needsSync) {
              needsSync = true;
            }
            if (typeof payload.driveDocsTotal === 'number') {
              setDriveDocsCount(payload.driveDocsTotal);
            }
            if (payload.driveTokenExpired) {
              setHasDriveToken(false);
              setDriveExpiredNotice(
                'El permiso temporal de Google Drive venció, pero tu sesión sigue activa. Renueva Drive si necesitas buscar archivos en línea.'
              );
            }
            if (payload.estadoPrecision) {
              setGeminiPrecisionState(payload.estadoPrecision as GeminiPrecisionState);
            }
            if (payload.precisionMeta) {
              streamPrecisionMeta = payload.precisionMeta as GeminiPrecisionMeta;
              updateAiUi(m => ({ ...m, precisionMeta: streamPrecisionMeta }));
            }
            if (payload.chunk) {
              acumulado += payload.chunk;
              const textoActual = acumulado;
              updateAiUi(m => ({
                ...m,
                texto: textoActual,
                ...(streamPrecisionMeta ? { precisionMeta: streamPrecisionMeta } : {}),
              }));
            }
            if (payload.error && !acumulado) {
              streamErr = String(payload.error);
              return {
                ok: false,
                limitReached: Boolean(payload.limitReached),
                errorMsg: streamErr,
              };
            }
          } catch {}
        }
      }

      if (needsSync) return { ok: false, needsSync: true };
      return {
        ok: acumulado.trim().length > 0,
        finalText: acumulado,
        precisionMeta: streamPrecisionMeta,
        errorMsg: streamErr || (!acumulado.trim() ? 'Stream vacío del servidor' : undefined),
      };
    },
    [puedeUsarModelosPagos, precisionNivel, setDriveDocsCount, setGeminiPrecisionState, setHasDriveToken]
  );

  const construirRespaldoLocalMultifuente = useCallback(
    (consulta: string, motivoErrorApi?: string): string => {
      const qNorm = consulta
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      const stop = new Set([
        'los', 'las', 'una', 'uno', 'con', 'sin', 'por', 'para', 'sobre', 'entre',
        'como', 'cual', 'que', 'hay', 'tiene', 'esta', 'este', 'del', 'algun', 'alguna',
      ]);
      const tokens = Array.from(
        new Set(
          qNorm
            .replace(/[^a-z0-9_-]+/g, ' ')
            .split(/\s+/)
            .filter(t => t.length >= 3 && !stop.has(t))
        )
      );

      const scoreTexto = (txt: string) => {
        const n = txt
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase();
        let s = 0;
        for (const t of tokens) {
          if (n.includes(t)) s += 10;
        }
        return s;
      };

      const notasCoinc = notasLibro
        .map(n => ({
          n,
          sc: scoreTexto(
            `${n.codigo} ${n.tipoNota} ${n.titulo} ${n.resumen} ${n.contenidoTexto || ''}`
          ),
        }))
        .filter(x => x.sc > 0)
        .sort((a, b) => b.sc - a.sc)
        .slice(0, 8);

      const npCoinc = notasPedido
        .map(np => ({
          np,
          sc: scoreTexto(`${np.numeroNota} ${np.asunto} ${np.contenidoMarkdown || ''}`),
        }))
        .filter(x => x.sc > 0)
        .sort((a, b) => b.sc - a.sc)
        .slice(0, 5);

      const minCoinc = minutas
        .map(m => ({
          m,
          sc: scoreTexto(`${m.codigo} ${m.titulo} ${m.resumen || ''} ${m.contenidoTexto || ''}`),
        }))
        .filter(x => x.sc > 0)
        .sort((a, b) => b.sc - a.sc)
        .slice(0, 5);

      const extraccionPliegos = buscarYExtraerDePliegosReales(consulta, pliegosReales);

      const partes: string[] = [];
      if (motivoErrorApi) {
        partes.push(
          `> ⚠️ **El motor IA Gemini del servidor no pudo completar esta respuesta (${motivoErrorApi}).** Mostrando búsqueda local directa en Notas, Minutas y Pliegos.`
        );
      }

      if (notasCoinc.length > 0) {
        partes.push(
          `### Notas de Libro / Comunicaciones coincidentes (${notasCoinc.length})\n` +
            notasCoinc
              .map(
                ({ n }) =>
                  `- **${n.codigo}** (${n.tipoNota} · ${n.fecha || 's/f'}) — *${n.actorEmisor} ➔ ${n.actorReceptor}* · **${n.estadoRespuesta}**\n  ${n.resumen || n.titulo}`
              )
              .join('\n')
        );
      }

      if (npCoinc.length > 0) {
        partes.push(
          `### Notas de Pedido generadas coincidentes (${npCoinc.length})\n` +
            npCoinc
              .map(({ np }) => `- **${np.numeroNota}** (${np.fechaEmision}): ${np.asunto}`)
              .join('\n')
        );
      }

      if (minCoinc.length > 0) {
        partes.push(
          `### Minutas coincidentes (${minCoinc.length})\n` +
            minCoinc
              .map(
                ({ m }) =>
                  `- **${m.codigo}** (${m.fechaReunion}): ${m.titulo}${m.resumen ? ` — ${m.resumen.slice(0, 180)}` : ''}`
              )
              .join('\n')
        );
      }

      if (
        extraccionPliegos.coincidencias.length > 0 ||
        partes.length === (motivoErrorApi ? 1 : 0)
      ) {
        partes.push(extraccionPliegos.resumen);
      }

      return partes.join('\n\n');
    },
    [notasLibro, notasPedido, minutas, pliegosReales]
  );

  const sendChatMessage = useCallback(
    async (msg: string, precisionOverride?: PrecisionNivelId) => {
      if (!msg.trim()) return;
      const nivelActivo: PrecisionNivelId = puedeUsarModelosPagos
        ? precisionOverride || precisionNivel
        : 'gratuito';

      const mensajesPrevios = chatMessages
        .filter(m => m.id !== 'init-1' && m.id !== 'init-reset' && m.texto.trim().length > 0)
        .slice(-14);

      const esPrimerMensaje = !chatMessages.some(m => m.esUsuario);

      const historialMensajes: Array<{ rol: 'usuario' | 'asistente'; texto: string }> =
        mensajesPrevios.map(m => ({
          rol: m.esUsuario ? 'usuario' : 'asistente',
          texto: m.texto.slice(0, 4000),
        }));

      const historialReciente = mensajesPrevios
        .slice(-8)
        .map(m => `${m.esUsuario ? 'Usuario' : 'Asistente'}: ${m.texto.slice(0, 1800)}`)
        .join('\n\n');

      const driveAccessToken = getGoogleDriveAccessToken() || undefined;
      setHasDriveToken(Boolean(driveAccessToken));
      const driveFolderResuelto = extraerDriveFolderId(driveFolderId);

      const nowMs = Date.now();
      const horaStr = new Date(nowMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const userMsg: MensajeChat = {
        id: `usr-${nowMs}`,
        texto: msg,
        esUsuario: true,
        fecha: horaStr,
        adjuntosNombres: chatAdjuntos.length > 0 ? chatAdjuntos.map(a => a.nombre) : undefined,
        createdAtMs: nowMs,
      };

      const idAi = `ai-${nowMs + 1}`;
      const loadingAi: MensajeChat = {
        id: idAi,
        texto: driveAccessToken
          ? 'Analizando tu consulta y revisando Google Drive, Pliegos y Libro de Notas...'
          : 'Analizando tu consulta, Pliegos, Notas de Libro e ingeniería de obra...',
        esUsuario: false,
        fecha: horaStr,
        createdAtMs: nowMs + 1,
      };

      let targetThreadId = activeThreadIdRef.current;

      // Mostrar inmediatamente en la UI
      setChatMessages(prev => [...prev, userMsg, loadingAi]);

      // Si hay sesión Firebase verificada, asegurar que existe el hilo en Firestore y guardar mensaje del usuario
      if (firebaseUid) {
        try {
          if (!targetThreadId) {
            targetThreadId = await createChatThreadDoc({
              uid: firebaseUid,
              title: buildProvisionalTitle(msg),
              titleGenerated: false,
            });
            activeThreadIdRef.current = targetThreadId;
            setActiveThreadId(targetThreadId);
          }

          streamingMsgRef.current = {
            threadId: targetThreadId,
            userMsg,
            aiMsg: loadingAi,
          };

          await saveChatMessageToThread({
            uid: firebaseUid,
            threadId: targetThreadId,
            message: userMsg,
          });

          if (esPrimerMensaje) {
            void generarTituloAutomaticoHilo(firebaseUid, targetThreadId, msg);
          }
        } catch (errThread) {
          console.warn('[ChatThreads] No se pudo persistir el inicio del hilo en Firestore:', errThread);
        }
      }

      const persistirRespuestaFinal = async (
        textoFinal: string,
        meta?: GeminiPrecisionMeta
      ) => {
        const finalAiMsg: MensajeChat = {
          ...loadingAi,
          texto: textoFinal,
          ...(meta ? { precisionMeta: meta } : {}),
        };
        if (!targetThreadId || activeThreadIdRef.current === targetThreadId) {
          setChatMessages(prev => prev.map(m => (m.id === idAi ? finalAiMsg : m)));
        }
        if (streamingMsgRef.current?.aiMsg.id === idAi) {
          streamingMsgRef.current = null;
        }
        if (firebaseUid && targetThreadId) {
          try {
            await saveChatMessageToThread({
              uid: firebaseUid,
              threadId: targetThreadId,
              message: finalAiMsg,
            });
          } catch (errSave) {
            console.warn('[ChatThreads] Error guardando respuesta IA en Firestore:', errSave);
          }
        }
      };

      const pliegoIds = pliegosReales.map(p => p.id);
      const contextoObra = construirContextoObra(msg);
      let ultimoErrorApi = '';

      try {
        if (notasLibro.length > 0) {
          void hidratarNotasLibroEnServidorLocal(notasLibro);
        }
        let streamRes = await ejecutarStreamChat(
          msg,
          historialReciente,
          historialMensajes,
          pliegoIds,
          contextoObra,
          idAi,
          targetThreadId,
          driveAccessToken,
          driveFolderResuelto,
          nivelActivo
        );
        if (streamRes.limitReached) {
          const msgLimite = `> ⚠️ **Límite diario de uso/costo alcanzado:** ${streamRes.errorMsg || 'Se alcanzó el límite configurado para este modelo.'}\n\nPuedes cambiar al nivel **Económico · Rápido** en el selector superior del chat o ampliar/reiniciar los límites diarios en **Límites y costos**.`;
          await persistirRespuestaFinal(msgLimite);
          return;
        }
        if (streamRes.needsSync) {
          if (!targetThreadId || activeThreadIdRef.current === targetThreadId) {
            setChatMessages(prev =>
              prev.map(m =>
                m.id === idAi ? { ...m, texto: 'Sincronizando índice de pliegos y notas...' } : m
              )
            );
          }
          for (const p of pliegosReales) {
            if (p.contenidoTexto) {
              await hidratarPliegoEnServidorLocal(p);
            }
          }
          await resincronizarPliegosDesdeIDB();
          streamRes = await ejecutarStreamChat(
            msg,
            historialReciente,
            historialMensajes,
            pliegoIds,
            contextoObra,
            idAi,
            targetThreadId,
            driveAccessToken,
            driveFolderResuelto,
            nivelActivo
          );
        }
        if (streamRes.limitReached) {
          const msgLimite = `> ⚠️ **Límite diario de uso/costo alcanzado:** ${streamRes.errorMsg || 'Se alcanzó el límite configurado para este modelo.'}\n\nPuedes cambiar al nivel **Económico · Rápido** en el selector superior del chat o ampliar/reiniciar los límites diarios en **Límites y costos**.`;
          await persistirRespuestaFinal(msgLimite);
          return;
        }
        if (streamRes.ok && streamRes.finalText) {
          await persistirRespuestaFinal(streamRes.finalText, streamRes.precisionMeta);
          return;
        }
        if (streamRes.errorMsg) ultimoErrorApi = streamRes.errorMsg;
      } catch (errStream: any) {
        ultimoErrorApi = errStream?.message || 'Error en stream';
        console.warn('Error en stream /api/chat/stream:', errStream);
      }

      try {
        const res = await apiFetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mensaje: msg,
            historial: historialReciente,
            historialMensajes,
            pliegoIds,
            contextoObra,
            driveAccessToken,
            driveFolderId: driveFolderResuelto,
            precisionNivel: nivelActivo,
          }),
        });
        const data = await tryReadJsonResponse(res);
        if (typeof data?.driveDocsTotal === 'number') {
          setDriveDocsCount(data.driveDocsTotal);
        }
        if (data?.estadoPrecision) {
          setGeminiPrecisionState(data.estadoPrecision as GeminiPrecisionState);
        }
        if (res.status === 429 || data?.limitReached) {
          const msgLimite = `> ⚠️ **Límite diario de uso/costo alcanzado:** ${data?.error || 'Se alcanzó el límite configurado para este modelo.'}\n\n${
            puedeUsarModelosPagos
              ? 'Puedes cambiar al nivel **Gratuito · $0** o **Económico · Rápido** en el selector superior del chat o ampliar/reiniciar los límites diarios en **Límites y costos**.'
              : 'Puedes ajustar el tope a 0 (sin límite) o reiniciar el contador hoy en **Límites y costos**.'
          }`;
          await persistirRespuestaFinal(msgLimite);
          return;
        }
        if (res.ok && data && data.exito && data.respuesta) {
          await persistirRespuestaFinal(
            data.respuesta,
            data.precisionMeta as GeminiPrecisionMeta | undefined
          );
          return;
        }
        ultimoErrorApi = data?.error ? String(data.error) : `HTTP ${res.status}`;
      } catch (errApi: any) {
        ultimoErrorApi = errApi?.message || ultimoErrorApi || 'Error de red';
        console.warn('API local /api/chat no respondió, usando respaldo local multifuente:', errApi);
      }

      const respaldo = construirRespaldoLocalMultifuente(msg, ultimoErrorApi);
      await persistirRespuestaFinal(respaldo);
    },
    [
      firebaseUid,
      puedeUsarModelosPagos,
      precisionNivel,
      chatMessages,
      setHasDriveToken,
      driveFolderId,
      chatAdjuntos,
      pliegosReales,
      construirContextoObra,
      notasLibro,
      hidratarNotasLibroEnServidorLocal,
      ejecutarStreamChat,
      hidratarPliegoEnServidorLocal,
      resincronizarPliegosDesdeIDB,
      setDriveDocsCount,
      setGeminiPrecisionState,
      construirRespaldoLocalMultifuente,
      generarTituloAutomaticoHilo,
    ]
  );

  const clearChat = useCallback(() => {
    if (firebaseUid) {
      void createThread();
      return;
    }
    setChatMessages([
      {
        id: 'init-reset',
        texto:
          '⚡ Chat reiniciado.\n\n' +
          `Activos en memoria: **${notasLibro.length} nota(s) de libro** · ` +
          `**${pliegosReales.length} pliego(s) real(es)** · ` +
          `**${[planoCompararA, planoCompararB].filter(Boolean).length} plano(s) PDF en comparador** · ` +
          `**${planos.length} planos en catálogo** · **${hitos.length} hitos** · **${interferencias.length} cruces**.`,
        esUsuario: false,
        fecha: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
    ]);
  }, [
    firebaseUid,
    createThread,
    notasLibro.length,
    pliegosReales.length,
    planoCompararA,
    planoCompararB,
    planos.length,
    hitos.length,
    interferencias.length,
  ]);

  const value = useMemo<ChatContextType>(
    () => ({
      chatMessages,
      threads,
      activeThreadId,
      isLoadingThreads,
      isLoadingMessages,
      subscribeToThreads,
      createThread,
      selectThread,
      renameThread,
      deleteThread,
      sendChatMessage,
      clearChat,
    }),
    [
      chatMessages,
      threads,
      activeThreadId,
      isLoadingThreads,
      isLoadingMessages,
      subscribeToThreads,
      createThread,
      selectThread,
      renameThread,
      deleteThread,
      sendChatMessage,
      clearChat,
    ]
  );

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
};

export const useChat = () => {
  const context = useContext(ChatContext);
  if (!context) throw new Error('useChat must be used within a ChatProvider');
  return context;
};
