import React, { useState } from 'react';
import { WifiOff, RefreshCw } from 'lucide-react';
import { useOnlineStatus } from '../hooks/usePWAInstall';
import { useApp } from '../context/AppContext';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  const { firestoreConnectionState, reintentarConexionFirestore, elencosMeta, hasDriveToken } =
    useApp();
  const [retrying, setRetrying] = useState(false);

  const isDirectDriveActive = hasDriveToken || Boolean(elencosMeta?.ultimaSincronizacion);
  const isFirestoreOffline =
    !isDirectDriveActive &&
    (firestoreConnectionState.status === 'offline' ||
      firestoreConnectionState.status === 'cache' ||
      firestoreConnectionState.fromCache);

  if (isOnline && !isFirestoreOffline) return null;

  const handleRetry = async () => {
    setRetrying(true);
    try {
      await reintentarConexionFirestore();
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div className="fixed bottom-20 left-4 z-50 flex flex-wrap items-center gap-2 rounded-xl bg-amber-700/95 px-3.5 py-2 text-xs font-semibold text-white shadow-xl border border-amber-400/50 max-w-md backdrop-blur">
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span className="leading-snug">
        {!isOnline
          ? 'Modo sin conexión — Usando datos locales en caché (escritura en nube bloqueada)'
          : firestoreConnectionState.status === 'offline'
            ? 'Sin respuesta de Cloud Firestore — Operando con lectura protegida sin sobreescribir la nube'
            : 'Firestore en modo caché offline — Escritura automática deshabilitada hasta reconectar'}
      </span>
      {isOnline && (
        <button
          type="button"
          onClick={handleRetry}
          disabled={retrying}
          className="ml-auto inline-flex items-center gap-1 rounded-lg bg-slate-950/60 hover:bg-slate-950 px-2 py-1 text-[11px] font-bold text-amber-200 border border-amber-300/30 cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-3 h-3 ${retrying ? 'animate-spin' : ''}`} />
          <span>{retrying ? 'Reconectando...' : 'Reintentar'}</span>
        </button>
      )}
    </div>
  );
};
