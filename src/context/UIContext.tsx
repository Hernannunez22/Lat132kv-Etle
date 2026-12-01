import React, {
  createContext,
  useContext,
  useState,
  useMemo,
  useCallback,
  useTransition,
  ReactNode,
} from 'react';
import { FiltroEstadoPlano, PlanosSubVista, TabType } from '../types';

export interface UIContextType {
  activeTab: TabType;
  setActiveTab: (tab: TabType) => void;
  selectedFrenteFilter: string;
  setSelectedFrenteFilter: (filter: string) => void;
  selectedEstadoPlanoFilter: FiltroEstadoPlano;
  setSelectedEstadoPlanoFilter: (filter: FiltroEstadoPlano) => void;
  selectedPlanosSubVista: PlanosSubVista;
  setSelectedPlanosSubVista: (vista: PlanosSubVista) => void;
  connectionStatus: string;
  setConnectionStatus: (status: string) => void;
  isSyncing: boolean;
  setIsSyncing: (syncing: boolean) => void;
  isSettingsOpen: boolean;
  setIsSettingsOpen: (open: boolean) => void;
  isHitosModalOpen: boolean;
  setIsHitosModalOpen: (open: boolean) => void;
  isPliegosModalOpen: boolean;
  setIsPliegosModalOpen: (open: boolean) => void;
  isUiPending: boolean;
  invitedEmailHint: string;
}

const UIContext = createContext<UIContextType | undefined>(undefined);

export const UIProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [isUiPending, startTransition] = useTransition();
  const [activeTab, setActiveTabRaw] = useState<TabType>('dashboard');
  const [selectedFrenteFilter, setSelectedFrenteFilterRaw] = useState<string>('TODOS');
  const [selectedEstadoPlanoFilter, setSelectedEstadoPlanoFilterRaw] =
    useState<FiltroEstadoPlano>('todos');
  const [selectedPlanosSubVista, setSelectedPlanosSubVistaRaw] =
    useState<PlanosSubVista>('planos');
  const [connectionStatus, setConnectionStatus] = useState<string>('Conectado');
  const [isSyncing, setIsSyncing] = useState<boolean>(false);

  const [invitedEmailHint] = useState<string>(() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      const raw = sp.get('invitar') || sp.get('inviteEmail') || '';
      return raw.trim().toLowerCase();
    } catch {
      return '';
    }
  });

  const [isSettingsOpen, setIsSettingsOpenRaw] = useState<boolean>(() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      return Boolean((sp.get('invitar') || sp.get('inviteEmail') || '').trim());
    } catch {
      return false;
    }
  });
  const [isHitosModalOpen, setIsHitosModalOpenRaw] = useState<boolean>(false);
  const [isPliegosModalOpen, setIsPliegosModalOpenRaw] = useState<boolean>(false);

  const setActiveTab = useCallback((tab: TabType) => {
    startTransition(() => {
      setActiveTabRaw(tab);
    });
  }, []);

  const setSelectedFrenteFilter = useCallback((filter: string) => {
    startTransition(() => {
      setSelectedFrenteFilterRaw(filter);
    });
  }, []);

  const setSelectedEstadoPlanoFilter = useCallback((filter: FiltroEstadoPlano) => {
    startTransition(() => {
      setSelectedEstadoPlanoFilterRaw(filter);
    });
  }, []);

  const setSelectedPlanosSubVista = useCallback((vista: PlanosSubVista) => {
    startTransition(() => {
      setSelectedPlanosSubVistaRaw(vista);
    });
  }, []);

  const setIsSettingsOpen = useCallback((open: boolean) => {
    startTransition(() => {
      setIsSettingsOpenRaw(open);
    });
  }, []);

  const setIsHitosModalOpen = useCallback((open: boolean) => {
    startTransition(() => {
      setIsHitosModalOpenRaw(open);
    });
  }, []);

  const setIsPliegosModalOpen = useCallback((open: boolean) => {
    startTransition(() => {
      setIsPliegosModalOpenRaw(open);
    });
  }, []);

  const value = useMemo<UIContextType>(
    () => ({
      activeTab,
      setActiveTab,
      selectedFrenteFilter,
      setSelectedFrenteFilter,
      selectedEstadoPlanoFilter,
      setSelectedEstadoPlanoFilter,
      selectedPlanosSubVista,
      setSelectedPlanosSubVista,
      connectionStatus,
      setConnectionStatus,
      isSyncing,
      setIsSyncing,
      isSettingsOpen,
      setIsSettingsOpen,
      isHitosModalOpen,
      setIsHitosModalOpen,
      isPliegosModalOpen,
      setIsPliegosModalOpen,
      isUiPending,
      invitedEmailHint,
    }),
    [
      activeTab,
      setActiveTab,
      selectedFrenteFilter,
      setSelectedFrenteFilter,
      selectedEstadoPlanoFilter,
      setSelectedEstadoPlanoFilter,
      selectedPlanosSubVista,
      setSelectedPlanosSubVista,
      connectionStatus,
      isSyncing,
      isSettingsOpen,
      setIsSettingsOpen,
      isHitosModalOpen,
      setIsHitosModalOpen,
      isPliegosModalOpen,
      setIsPliegosModalOpen,
      isUiPending,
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
