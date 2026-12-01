import { FileUp, HardDrive, History, LayoutDashboard, Moon, RefreshCw, Sun } from 'lucide-react';
import type { BridgeConfig } from '../types/treasury';

export type AppTab = 'diario' | 'pdf' | 'drive' | 'historial';

interface TopNavProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  mode: BridgeConfig['mode'];
  isSyncing: boolean;
  onSyncClick: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

const NAV_ITEMS: { id: AppTab; label: string; mobileLabel: string }[] = [
  { id: 'diario', label: 'Control Diario', mobileLabel: 'Diario' },
  { id: 'pdf', label: 'Importar PDF', mobileLabel: 'PDF MP' },
  { id: 'drive', label: 'Google Drive', mobileLabel: 'Drive' },
  { id: 'historial', label: 'Historial', mobileLabel: 'Historial' },
];

export function TopNav({
  activeTab,
  onSelectTab,
  mode,
  isSyncing,
  onSyncClick,
  theme,
  onToggleTheme,
}: TopNavProps) {
  const isConnected = mode === 'sheets' || mode === 'drive_sheets';

  return (
    <>
      <header className="bg-white/95 dark:bg-[#091530]/95 backdrop-blur-xs border-b border-[#d4dff2] dark:border-[#1c2f57] sticky top-0 z-30 transition-colors duration-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4 sm:gap-8">
          {/* Zona 1: Brand mark */}
          <button
            type="button"
            onClick={() => onSelectTab('diario')}
            className="inline-flex items-center gap-2.5 text-lg font-bold tracking-tight text-[#081b4b] dark:text-[#f8fafc] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#c9971c] rounded"
          >
            <span
              aria-hidden="true"
              className="w-8 h-8 rounded-lg bg-[#081b4b] dark:bg-[#0f234d] border border-[#c9971c] text-[#e6b84d] flex items-center justify-center font-serif text-base font-bold leading-none shrink-0"
            >
              $
            </span>
            <span className="font-display">Control Caja</span>
          </button>

          {/* Zona 2: Enlaces de navegación en una línea */}
          <nav
            aria-label="Navegación principal"
            className="hidden md:flex items-center gap-7"
          >
            {NAV_ITEMS.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`py-2 text-sm font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#c9971c] ${
                    isActive
                      ? 'border-[#c9971c] text-[#081b4b] dark:text-white font-semibold'
                      : 'border-transparent text-slate-600 dark:text-slate-300 hover:text-[#081b4b] dark:hover:text-white hover:border-slate-300 dark:hover:border-[#2f477d]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zona 3: Toggle modo nocturno + acción principal */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo nocturno'}
              title={theme === 'dark' ? 'Modo claro' : 'Modo nocturno'}
              className="inline-flex items-center justify-center w-10 h-10 rounded-lg border border-slate-300 dark:border-[#2a4073] bg-white dark:bg-[#102045] text-slate-700 dark:text-[#e6b84d] hover:bg-slate-50 dark:hover:bg-[#162b59] transition-colors duration-150 cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9971c]"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {isConnected ? (
              <button
                type="button"
                onClick={onSyncClick}
                disabled={isSyncing}
                className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] text-sm font-medium text-white bg-[#081b4b] hover:bg-[#0d286b] dark:bg-[#13244a] dark:hover:bg-[#193061] dark:border dark:border-[#d4a22a] disabled:opacity-60 rounded-lg transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9971c]"
              >
                <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
                <span>{isSyncing ? 'Sincronizando' : 'Sincronizar'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onSelectTab('drive')}
                className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] text-sm font-medium text-white bg-[#081b4b] hover:bg-[#0d286b] dark:bg-[#13244a] dark:hover:bg-[#193061] dark:border dark:border-[#d4a22a] rounded-lg transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9971c]"
              >
                <HardDrive className="w-4 h-4" />
                <span>Conectar Drive</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Navegación móvil inferior compacta (<= 15% altura viewport) */}
      <nav
        aria-label="Navegación móvil"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white dark:bg-[#091530] border-t border-slate-200 dark:border-[#1c2f57] grid grid-cols-4 h-14"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          const Icon =
            item.id === 'diario'
              ? LayoutDashboard
              : item.id === 'pdf'
              ? FileUp
              : item.id === 'drive'
              ? HardDrive
              : History;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium whitespace-nowrap cursor-pointer ${
                isActive
                  ? 'text-[#081b4b] dark:text-[#e6b84d] font-semibold'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.mobileLabel}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
}
