import React, {
  createContext,
  useContext,
  useState,
  useMemo,
  useEffect,
  useCallback,
  useTransition,
  ReactNode,
} from 'react';
import { FiltroEstadoPlano, PlanosSubVista, TabType } from '../types';
import {
  FirestoreConnectionState,
  getFirestoreConnectionState,
  subscribeFirestoreConnectionState,
  verifyFirestoreServerReachable,
} from '../firebase';

export interface UIContextType {
  activeTab: TabType;
  renderedTab: TabType;
  isTabTransitionPending: boolean;
  setActiveTab: (tab: TabType) => void;
  selectedFrenteFilter: string;
  setSelectedFrenteFilter: (filter: string) => void;
  selectedEstadoPlanoFilter: FiltroEstadoPlano;
  setSelectedEstadoPlanoFilter: (filter: FiltroEstadoPlano) => void;
  selectedPlanosSubVista: PlanosSubVista;
  setSelectedPlanosSubVista: (vista: PlanosSubVista) => void;
  connectionStatus: string;
  setConnectionStatus: (status: string) => void;
  firestoreConnectionState: FirestoreConnectionState;
  reintentarConexionFirestore: () => Promise<boolean>;
  isSyncing: boolean;
  setIsSyncing: (syncing: boolean) => void;
  isSettingsOpen: boolean;
  setIsSettingsOpen: (open: boolean) => void;
  isHitosModalOpen: boolean;
  setIsHitosModalOpen: (open: boolean) => void;
  isPliegosModalOpen: boolean;
  setIsPliegosModalOpen: (open: boolean) => void;
  invitedEmailHint: string;
}

const UIContext = createContext<UIContextType | undefined>(undefined);

export const UIProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [activeTab, setActiveTabState] = useState<TabType>('dashboard');
  const [renderedTab, setRenderedTab] = useState<TabType>('dashboard');
  const [isTabTransitionPending, startTabTransition] = useTransition();
  const [selectedFrenteFilter, setSelectedFrenteFilter] = useState<string>('TODOS');
  const [selectedEstadoPlanoFilter, setSelectedEstadoPlanoFilter] =
    useState<FiltroEstadoPlano>('todos');
  const [selectedPlanosSubVista, setSelectedPlanosSubVista] =
    useState<PlanosSubVista>('planos');
  const [connectionStatus, setConnectionStatus] = useState<string>('Conectado');
  const [firestoreConnectionState, setFirestoreConnectionState] =
    useState<FirestoreConnectionState>(() => getFirestoreConnectionState());
  const [isSyncing, setIsSyncing] = useState<boolean>(false);

  const setActiveTab = useCallback((tab: TabType) => {
    setActiveTabState(prev => (prev === tab ? prev : tab));
    startTabTransition(() => {
      setRenderedTab(prev => (prev === tab ? prev : tab));
    });
  }, []);

  useEffect(() => {
    return subscribeFirestoreConnectionState(state => {
      setFirestoreConnectionState(state);
      if (state.status === 'offline') {
        setConnectionStatus('Sin conexión Firestore (Lectura protegida)');
      } else if (state.status === 'cache') {
        setConnectionStatus('Modo Caché Offline (Escritura bloqueada)');
      }
    });
  }, []);

  const reintentarConexionFirestore = useCallback(async () => {
    return verifyFirestoreServerReachable();
  }, []);

  const [invitedEmailHint] = useState<string>(() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      const raw = sp.get('invitar') || sp.get('inviteEmail') || '';
      return raw.trim().toLowerCase();
    } catch {
      return '';
    }
  });

  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      return Boolean((sp.get('invitar') || sp.get('inviteEmail') || '').trim());
    } catch {
      return false;
    }
  });
  const [isHitosModalOpen, setIsHitosModalOpen] = useState<boolean>(false);
  const [isPliegosModalOpen, setIsPliegosModalOpen] = useState<boolean>(false);

  const value = useMemo<UIContextType>(
    () => ({
      activeTab,
      renderedTab,
      isTabTransitionPending,
      setActiveTab,
      selectedFrenteFilter,
      setSelectedFrenteFilter,
      selectedEstadoPlanoFilter,
      setSelectedEstadoPlanoFilter,
      selectedPlanosSubVista,
      setSelectedPlanosSubVista,
      connectionStatus,
      setConnectionStatus,
      firestoreConnectionState,
      reintentarConexionFirestore,
      isSyncing,
      setIsSyncing,
      isSettingsOpen,
      setIsSettingsOpen,
      isHitosModalOpen,
      setIsHitosModalOpen,
      isPliegosModalOpen,
      setIsPliegosModalOpen,
      invitedEmailHint,
    }),
    [
      activeTab,
      renderedTab,
      isTabTransitionPending,
      setActiveTab,
      selectedFrenteFilter,
      selectedEstadoPlanoFilter,
      selectedPlanosSubVista,
      connectionStatus,
      firestoreConnectionState,
      reintentarConexionFirestore,
      isSyncing,
      isSettingsOpen,
      isHitosModalOpen,
      isPliegosModalOpen,
      invitedEmailHint,
    ]
  );

  return <UIContext.Provider value={value}>{children}</UIContext.Provider>;
};

export const useUI = () => {
  const context = useContext(UIContext);
  if (!context) throw new Error('useUI must be used within a UIProvider');
  return context;
};
