import React, { useMemo, useState } from 'react';
import type { ChatThread } from '../../types';
import {
  MessageSquarePlus,
  MessageSquare,
  Pencil,
  Trash2,
  Check,
  X,
  Search,
  PanelLeftClose,
  Cloud,
  Loader2,
} from 'lucide-react';

interface ChatHistorySidebarProps {
  isOpen: boolean;
  onCloseMobile: () => void;
  threads: ChatThread[];
  activeThreadId: string | null;
  isLoadingThreads: boolean;
  isAuthenticated: boolean;
  cloudUserEmail: string | null;
  onCreateThread: () => void;
  onSelectThread: (threadId: string) => void;
  onRenameThread: (threadId: string, title: string) => Promise<void>;
  onDeleteThread: (threadId: string) => Promise<void>;
  onConnectAccount: () => void;
}

type GrupoRecencia = 'Hoy' | 'Ayer' | 'Últimos 7 días' | 'Anteriores';

function obtenerGrupoRecencia(ms: number): GrupoRecencia {
  const ahora = new Date();
  const inicioHoy = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate()).getTime();
  const inicioAyer = inicioHoy - 24 * 60 * 60 * 1000;
  const inicio7Dias = inicioHoy - 7 * 24 * 60 * 60 * 1000;

  if (ms >= inicioHoy) return 'Hoy';
  if (ms >= inicioAyer) return 'Ayer';
  if (ms >= inicio7Dias) return 'Últimos 7 días';
  return 'Anteriores';
}

function formatearHoraCorta(ms: number): string {
  if (!ms) return '';
  const d = new Date(ms);
  const ahora = new Date();
  const inicioHoy = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate()).getTime();
  if (ms >= inicioHoy) {
    return d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' });
}

export const ChatHistorySidebar: React.FC<ChatHistorySidebarProps> = ({
  isOpen,
  onCloseMobile,
  threads,
  activeThreadId,
  isLoadingThreads,
  isAuthenticated,
  cloudUserEmail,
  onCreateThread,
  onSelectThread,
  onRenameThread,
  onDeleteThread,
  onConnectAccount,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const threadsFiltrados = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter(
      t =>
        t.title.toLowerCase().includes(q) ||
        (t.lastMessagePreview || '').toLowerCase().includes(q)
    );
  }, [threads, searchQuery]);

  const grupos = useMemo(() => {
    const buckets: Record<GrupoRecencia, ChatThread[]> = {
      Hoy: [],
      Ayer: [],
      'Últimos 7 días': [],
      Anteriores: [],
    };
    for (const t of threadsFiltrados) {
      const grupo = obtenerGrupoRecencia(t.updatedAtMs || Date.now());
      buckets[grupo].push(t);
    }
    return (['Hoy', 'Ayer', 'Últimos 7 días', 'Anteriores'] as GrupoRecencia[])
      .map(label => ({ label, items: buckets[label] }))
      .filter(g => g.items.length > 0);
  }, [threadsFiltrados]);

  const iniciarEdicion = (t: ChatThread, e: React.MouseEvent) => {
    e.stopPropagation();
    setConfirmDeleteId(null);
    setEditingId(t.id);
    setEditTitle(t.title);
  };

  const guardarEdicion = async (threadId: string, e?: React.FormEvent | React.MouseEvent) => {
    e?.stopPropagation?.();
    const clean = editTitle.trim();
    if (!clean) {
      setEditingId(null);
      return;
    }
    setBusyId(threadId);
    try {
      await onRenameThread(threadId, clean);
      setEditingId(null);
    } finally {
      setBusyId(null);
    }
  };

  const ejecutarEliminacion = async (threadId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setBusyId(threadId);
    try {
      await onDeleteThread(threadId);
      setConfirmDeleteId(null);
    } finally {
      setBusyId(null);
    }
  };

  const sidebarBody = (
    <div className="flex flex-col h-full bg-slate-900/95 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
      {/* Cabecera del Historial */}
      <div className="p-3 border-b border-slate-800/90 space-y-2.5 bg-slate-950/60">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <MessageSquare className="w-4 h-4 text-sky-400 shrink-0" />
            <span className="text-xs font-bold text-white truncate">Historial de chats</span>
            {threads.length > 0 && (
              <span className="text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                {threads.length}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            className="p-1 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer transition-colors"
            title="Ocultar historial de conversaciones"
            aria-label="Ocultar historial de conversaciones"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            onCreateThread();
            if (typeof window !== 'undefined' && window.innerWidth < 1024) {
              onCloseMobile();
            }
          }}
          className="w-full px-3 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-sm"
        >
          <MessageSquarePlus className="w-4 h-4 shrink-0" />
          <span>+ Nuevo chat</span>
        </button>

        {threads.length > 5 && (
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Buscar conversación..."
              className="w-full bg-slate-900 border border-slate-800 rounded-lg pl-8 pr-7 py-1.5 text-[11px] text-slate-200 placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 cursor-pointer"
                aria-label="Limpiar búsqueda"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Lista de Hilos */}
      <div className="flex-1 overflow-y-auto p-2 space-y-3 min-h-[260px]">
        {!isAuthenticated ? (
          <div className="m-1 p-3 rounded-xl bg-slate-950/80 border border-slate-800 text-[11px] space-y-2.5 text-slate-300">
            <div className="font-semibold text-white flex items-center gap-1.5">
              <Cloud className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span>Guardado en la nube</span>
            </div>
            <p className="text-[10px] text-slate-400 leading-relaxed">
              Inicia sesión en la nube para conservar tus hilos de conversación sincronizados entre recargas y dispositivos.
            </p>
            <button
              type="button"
              onClick={onConnectAccount}
              className="w-full px-2.5 py-1.5 rounded-lg bg-sky-600/20 hover:bg-sky-600/35 border border-sky-500/40 text-sky-200 text-[11px] font-semibold cursor-pointer transition-colors"
            >
              Conectar cuenta
            </button>
          </div>
        ) : isLoadingThreads && threads.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
            <span>Cargando chats...</span>
          </div>
        ) : grupos.length === 0 ? (
          <div className="py-8 px-3 text-center text-[11px] text-slate-400 space-y-1.5">
            <p>
              {searchQuery
                ? 'No hay conversaciones que coincidan con tu búsqueda.'
                : 'Aún no tienes conversaciones guardadas.'}
            </p>
            {!searchQuery && (
              <p className="text-[10px] text-slate-500">
                Envía tu primera consulta para crear y titular automáticamente tu primer hilo.
              </p>
            )}
          </div>
        ) : (
          grupos.map(grupo => (
            <div key={grupo.label} className="space-y-1">
              <div className="px-2 pt-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                {grupo.label}
              </div>
              <div className="space-y-1">
                {grupo.items.map(t => {
                  const isActive = t.id === activeThreadId;
                  const isEditing = editingId === t.id;
                  const isConfirmingDelete = confirmDeleteId === t.id;
                  const isBusy = busyId === t.id;

                  return (
                    <div
                      key={t.id}
                      onClick={() => {
                        if (isEditing || isBusy) return;
                        onSelectThread(t.id);
                        if (typeof window !== 'undefined' && window.innerWidth < 1024) {
                          onCloseMobile();
                        }
                      }}
                      className={`group rounded-xl px-2.5 py-2 border transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-sky-600/20 border-sky-500/50 text-white shadow-sm'
                          : 'bg-slate-950/40 hover:bg-slate-800/70 border-transparent hover:border-slate-700/80 text-slate-300'
                      }`}
                    >
                      {isEditing ? (
                        <div
                          className="flex items-center gap-1"
                          onClick={e => e.stopPropagation()}
                        >
                          <input
                            type="text"
                            autoFocus
                            value={editTitle}
                            maxLength={80}
                            onChange={e => setEditTitle(e.target.value)}
                            onKeyDown={e => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void guardarEdicion(t.id);
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setEditingId(null);
                              }
                            }}
                            className="flex-1 min-w-0 bg-slate-900 border border-sky-500/60 rounded px-2 py-1 text-[11px] text-white focus:outline-none"
                            aria-label="Renombrar conversación"
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={e => void guardarEdicion(t.id, e)}
                            className="p-1 rounded bg-emerald-600/30 hover:bg-emerald-600/50 text-emerald-300 cursor-pointer shrink-0"
                            title="Guardar título"
                          >
                            {isBusy ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Check className="w-3 h-3" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              setEditingId(null);
                            }}
                            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer shrink-0"
                            title="Cancelar"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-1.5">
                          <div className="min-w-0 flex-1">
                            <div
                              className={`text-xs font-semibold truncate ${
                                isActive ? 'text-white' : 'text-slate-200 group-hover:text-white'
                              }`}
                              title={t.title}
                            >
                              {t.title}
                            </div>
                            {t.lastMessagePreview && (
                              <div className="text-[10px] text-slate-400 truncate mt-0.5">
                                {t.lastMessagePreview}
                              </div>
                            )}
                            <div className="flex items-center gap-2 mt-1 text-[9px] font-mono text-slate-500 tabular-nums">
                              <span>{formatearHoraCorta(t.updatedAtMs)}</span>
                              {t.messageCount > 0 && <span>· {t.messageCount} msgs</span>}
                            </div>
                          </div>

                          <div
                            className={`flex items-center gap-0.5 shrink-0 transition-opacity ${
                              isConfirmingDelete
                                ? 'opacity-100'
                                : 'opacity-80 lg:opacity-0 lg:group-hover:opacity-100 focus-within:opacity-100'
                            }`}
                          >
                            {isConfirmingDelete ? (
                              <>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={e => void ejecutarEliminacion(t.id, e)}
                                  className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white text-[9px] font-bold cursor-pointer"
                                  title="Confirmar eliminación"
                                >
                                  {isBusy ? '...' : 'Borrar'}
                                </button>
                                <button
                                  type="button"
                                  onClick={e => {
                                    e.stopPropagation();
                                    setConfirmDeleteId(null);
                                  }}
                                  className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
                                  title="Cancelar"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={e => iniciarEdicion(t, e)}
                                  className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-sky-300 cursor-pointer"
                                  title="Renombrar conversación"
                                  aria-label={`Renombrar ${t.title}`}
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={e => {
                                    e.stopPropagation();
                                    setEditingId(null);
                                    setConfirmDeleteId(t.id);
                                  }}
                                  className="p-1 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 cursor-pointer"
                                  title="Eliminar conversación"
                                  aria-label={`Eliminar ${t.title}`}
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Pie discreto con cuenta conectada */}
      {isAuthenticated && cloudUserEmail && (
        <div className="px-3 py-2 border-t border-slate-800/80 bg-slate-950/70 text-[10px] text-slate-400 flex items-center justify-between gap-2">
          <span className="truncate font-mono" title={cloudUserEmail}>
            {cloudUserEmail}
          </span>
          <span className="text-emerald-400 font-semibold shrink-0">Activa</span>
        </div>
      )}
    </div>
  );

  if (!isOpen) return null;

  return (
    <>
      {/* Drawer móvil (< lg) */}
      <div className="fixed inset-0 z-40 lg:hidden flex">
        <div
          className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs"
          onClick={onCloseMobile}
        />
        <aside className="relative z-10 w-72 max-w-[85vw] h-full p-2">
          {sidebarBody}
        </aside>
      </div>

      {/* Panel lateral colapsable en escritorio (>= lg) */}
      <aside className="hidden lg:block w-72 shrink-0 sticky top-4 max-h-[calc(100vh-7rem)]">
        <div className="h-[calc(100vh-8rem)] min-h-[520px] max-h-[820px]">
          {sidebarBody}
        </div>
      </aside>
    </>
  );
};
