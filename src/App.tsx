import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Download, ExternalLink, Folder, X } from 'lucide-react';
import type { User } from 'firebase/auth';
import { DailyControlView } from './components/DailyControlView';
import { GoogleDriveView } from './components/GoogleDriveView';
import { HistoryView } from './components/HistoryView';
import { MpPdfImportView } from './components/MpPdfImportView';
import { TopNav, type AppTab } from './components/TopNav';
import {
  clearAccessToken,
  googleSignIn,
  initAuth,
  logoutGoogle,
} from './services/googleAuth';
import {
  DRIVE_BACKUP_FOLDER_NAME,
  DriveAuthError,
  ensureBackupFolder,
  uploadFileToDrive,
  type DriveFileItem,
} from './services/googleDrive';
import {
  createDriveWorkspace,
  findWorkspaceFolderAndSheet,
  WORKSPACE_FOLDER_NAME,
  WORKSPACE_SHEET_NAME,
} from './services/googleSheetsDirect';
import {
  createEmptyDailyState,
  deleteDayClosure,
  fetchBridgeState,
  loadBridgeConfig,
  saveBridgeConfig,
  saveCashChanges,
  saveDayClosure,
  saveMpImport,
  startNewDay,
} from './services/sheetsBridge';
import type {
  AccessRole,
  BridgeConfig,
  ClosureRecord,
  DailyControlState,
  MpSummary,
} from './types/treasury';

interface FeedbackBanner {
  type: 'success' | 'error';
  message: string;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const THEME_STORAGE_KEY = 'control_caja_theme_v1';

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'dark' || saved === 'light') return saved;
    } catch {
      // Ignorar
    }
    return 'light';
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignorar
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const [activeTab, setActiveTab] = useState<AppTab>('diario');
  const [config, setConfig] = useState<BridgeConfig>(() => loadBridgeConfig());
  const [daily, setDaily] = useState<DailyControlState>(() => createEmptyDailyState());
  const [history, setHistory] = useState<ClosureRecord[]>([]);
  const [source, setSource] = useState<BridgeConfig['mode']>('local');
  const [accessRole, setAccessRole] = useState<AccessRole>('owner');

  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [isBusy, setIsBusy] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackBanner | null>(null);

  // Estado en memoria para Google Drive (nunca se guarda el token en localStorage)
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [driveAccessToken, setDriveAccessToken] = useState<string | null>(null);
  const [needsDriveAuth, setNeedsDriveAuth] = useState(true);
  const [isLoggingInDrive, setIsLoggingInDrive] = useState(false);
  const [pendingDrivePdfFile, setPendingDrivePdfFile] = useState<File | null>(null);

  // Auto-creación de carpeta + Google Sheet en Google Drive del usuario (con confirmación)
  const [showProvisionModal, setShowProvisionModal] = useState(false);
  const [isProvisioningWorkspace, setIsProvisioningWorkspace] = useState(false);
  const [createdFolderLink, setCreatedFolderLink] = useState<string | null>(null);

  // Prompt nativo de instalación PWA en Android / Chrome
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installBannerDismissed, setInstallBannerDismissed] = useState(false);

  useEffect(() => {
    const onBeforeInstall = (ev: Event) => {
      ev.preventDefault();
      setInstallPrompt(ev as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setInstallPrompt(null);
      setInstallBannerDismissed(true);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  const handleInstallAppClick = useCallback(async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    try {
      await installPrompt.userChoice;
    } finally {
      setInstallPrompt(null);
    }
  }, [installPrompt]);

  const showSuccess = useCallback((message: string) => {
    setFeedback({ type: 'success', message });
  }, []);

  const showError = useCallback((err: unknown) => {
    const message =
      err instanceof Error ? err.message : 'Ocurrió un error al operar con la planilla.';
    setFeedback({ type: 'error', message });
  }, []);

  useEffect(() => {
    const unsubscribe = initAuth(
      (user, token) => {
        setGoogleUser(user);
        setDriveAccessToken(token);
        setNeedsDriveAuth(false);
      },
      (user) => {
        setGoogleUser(user);
        setDriveAccessToken(null);
        setNeedsDriveAuth(true);
      }
    );
    return unsubscribe;
  }, []);

  const loadState = useCallback(
    async (
      targetConfig: BridgeConfig,
      showToastOnSuccess = false,
      tokenOverride?: string | null
    ) => {
      setIsBusy(true);
      try {
        const effectiveToken =
          tokenOverride !== undefined ? tokenOverride : driveAccessToken;
        const result = await fetchBridgeState(targetConfig, effectiveToken);
        setDaily(result.daily);
        setHistory(result.history);
        setSource(result.source);
        setAccessRole(result.source === 'sheets' ? result.role ?? 'owner' : 'owner');
        if (showToastOnSuccess) {
          showSuccess('Datos sincronizados correctamente desde Google Sheets.');
        }
      } catch (err) {
        if (err instanceof DriveAuthError) {
          clearAccessToken();
          setDriveAccessToken(null);
          setNeedsDriveAuth(true);
        }
        showError(err);
      } finally {
        setIsInitialLoading(false);
        setIsBusy(false);
      }
    },
    [driveAccessToken, showError, showSuccess]
  );

  const handleActivateExistingWorkspace = useCallback(
    async (
      folder: DriveFileItem | null,
      spreadsheet: DriveFileItem,
      tokenOverride?: string
    ) => {
      const token = tokenOverride ?? driveAccessToken;
      if (!token) return;
      const nextConfig: BridgeConfig = {
        ...config,
        mode: 'drive_sheets',
        spreadsheetId: spreadsheet.id,
        folderId: folder?.id || '',
        folderName: folder?.name || WORKSPACE_FOLDER_NAME,
        spreadsheetName: spreadsheet.name || WORKSPACE_SHEET_NAME,
        lastTestedAt: new Date().toISOString(),
      };
      saveBridgeConfig(nextConfig);
      setConfig(nextConfig);
      setCreatedFolderLink(folder?.webViewLink || spreadsheet.webViewLink || null);
      await loadState(nextConfig, false, token);
      showSuccess(
        `Conectado automáticamente a "${nextConfig.spreadsheetName}" en tu Google Drive.`
      );
    },
    [config, driveAccessToken, loadState, showSuccess]
  );

  const handleConfirmProvisionWorkspace = useCallback(async () => {
    if (!driveAccessToken) {
      setShowProvisionModal(false);
      return;
    }
    setIsProvisioningWorkspace(true);
    try {
      const { folder, spreadsheet } = await createDriveWorkspace(
        driveAccessToken,
        daily
      );
      const nextConfig: BridgeConfig = {
        ...config,
        mode: 'drive_sheets',
        spreadsheetId: spreadsheet.id,
        folderId: folder.id,
        folderName: folder.name || WORKSPACE_FOLDER_NAME,
        spreadsheetName: spreadsheet.name || WORKSPACE_SHEET_NAME,
        lastTestedAt: new Date().toISOString(),
      };
      saveBridgeConfig(nextConfig);
      setConfig(nextConfig);
      setCreatedFolderLink(folder.webViewLink || spreadsheet.webViewLink || null);
      setShowProvisionModal(false);
      await loadState(nextConfig, false, driveAccessToken);
      setActiveTab('diario');
      showSuccess(
        `Carpeta "${folder.name}" y hoja "${spreadsheet.name}" creadas y vinculadas en tu Google Drive.`
      );
    } catch (err) {
      if (err instanceof DriveAuthError) {
        clearAccessToken();
        setDriveAccessToken(null);
        setNeedsDriveAuth(true);
        setShowProvisionModal(false);
      }
      showError(err);
    } finally {
      setIsProvisioningWorkspace(false);
    }
  }, [config, daily, driveAccessToken, loadState, showError, showSuccess]);

  const handleGoogleSignIn = useCallback(async () => {
    setIsLoggingInDrive(true);
    try {
      const result = await googleSignIn();
      setGoogleUser(result.user);
      setDriveAccessToken(result.accessToken);
      setNeedsDriveAuth(false);

      // Buscar si el usuario ya tiene su carpeta y hoja Control_Movimientos_Internos en Drive
      const existing = await findWorkspaceFolderAndSheet(result.accessToken);
      if (existing.spreadsheet) {
        await handleActivateExistingWorkspace(
          existing.folder,
          existing.spreadsheet,
          result.accessToken
        );
      } else {
        setShowProvisionModal(true);
      }
    } catch (err) {
      showError(err);
    } finally {
      setIsLoggingInDrive(false);
    }
  }, [handleActivateExistingWorkspace, showError]);

  const handleGoogleLogout = useCallback(async () => {
    await logoutGoogle();
    setGoogleUser(null);
    setDriveAccessToken(null);
    setNeedsDriveAuth(true);
    showSuccess('Sesión de Google Drive cerrada.');
  }, [showSuccess]);

  const handleDriveAuthExpired = useCallback(() => {
    clearAccessToken();
    setDriveAccessToken(null);
    setNeedsDriveAuth(true);
  }, []);

  const handleBackupPdfToDrive = useCallback(
    async (file: File) => {
      let token = driveAccessToken;
      if (!token) {
        try {
          const res = await googleSignIn();
          token = res.accessToken;
          setGoogleUser(res.user);
          setDriveAccessToken(token);
          setNeedsDriveAuth(false);
        } catch (err) {
          showError(err);
          return;
        }
      }

      try {
        const folder = await ensureBackupFolder(token);
        await uploadFileToDrive(token, {
          name: file.name,
          mimeType: 'application/pdf',
          content: file,
          parentFolderId: folder.id,
          description: `Resumen PDF Mercado Pago (${daily.fecha})`,
        });
        showSuccess(
          `PDF "${file.name}" respaldado en Google Drive (${DRIVE_BACKUP_FOLDER_NAME}).`
        );
      } catch (err) {
        if (err instanceof DriveAuthError) {
          handleDriveAuthExpired();
        }
        showError(err);
      }
    },
    [daily.fecha, driveAccessToken, handleDriveAuthExpired, showError, showSuccess]
  );

  useEffect(() => {
    void loadState(config, false);
    // Solo recargar automáticamente cuando cambia el modo o planilla configurada
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.mode, config.scriptUrl, config.spreadsheetId]);

  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => {
      setFeedback(null);
    }, 6000);
    return () => clearTimeout(timer);
  }, [feedback]);

  const handleUpdateConfig = useCallback(
    async (nextConfig: BridgeConfig) => {
      saveBridgeConfig(nextConfig);
      setConfig(nextConfig);
      await loadState(nextConfig, nextConfig.mode !== 'local');
    },
    [loadState]
  );

  const handleSaveCash = async (updated: DailyControlState) => {
    setIsBusy(true);
    try {
      const result = await saveCashChanges(config, updated, driveAccessToken);
      setDaily(result.daily);
      setHistory(result.history);
      setSource(result.source);
      showSuccess(
        result.source === 'local'
          ? 'Cambios en efectivo guardados localmente.'
          : 'Efectivo actualizado en Control_Diario.'
      );
    } catch (err) {
      if (err instanceof DriveAuthError) {
        handleDriveAuthExpired();
      }
      showError(err);
    } finally {
      setIsBusy(false);
    }
  };

  const handleConfirmMpImport = async (mpSummary: MpSummary) => {
    setIsBusy(true);
    try {
      const result = await saveMpImport(config, mpSummary, driveAccessToken);
      setDaily(result.daily);
      setHistory(result.history);
      setSource(result.source);
      setActiveTab('diario');
      showSuccess(
        result.source === 'local'
          ? 'Resumen de Mercado Pago importado en Modo Local.'
          : 'PDF de Mercado Pago guardado en Importacion_PDF_MP y Control_Diario.'
      );
    } catch (err) {
      if (err instanceof DriveAuthError) {
        handleDriveAuthExpired();
      }
      showError(err);
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveClosure = async (stateToClose: DailyControlState) => {
    setIsBusy(true);
    try {
      await saveCashChanges(config, stateToClose, driveAccessToken);
      const result = await saveDayClosure(config, stateToClose, driveAccessToken);
      setDaily(result.daily);
      setHistory(result.history);
      setSource(result.source);
      showSuccess(
        result.source === 'local'
          ? `Cierre del ${stateToClose.fecha} guardado en el historial local.`
          : `Cierre del ${stateToClose.fecha} guardado en Historial_Cierres.`
      );
    } catch (err) {
      if (err instanceof DriveAuthError) {
        handleDriveAuthExpired();
      }
      showError(err);
    } finally {
      setIsBusy(false);
    }
  };

  const handleStartNewDay = async (
    newDate: string,
    stateBeforeCarry: DailyControlState
  ) => {
    setIsBusy(true);
    try {
      const result = await startNewDay(
        config,
        stateBeforeCarry,
        newDate,
        driveAccessToken
      );
      setDaily(result.daily);
      setHistory(result.history);
      setSource(result.source);
      showSuccess(
        `Nuevo Día (${newDate}) iniciado con arrastre automático de saldos iniciales.`
      );
    } catch (err) {
      if (err instanceof DriveAuthError) {
        handleDriveAuthExpired();
      }
      showError(err);
    } finally {
      setIsBusy(false);
    }
  };

  const handleDeleteClosure = async (closure: ClosureRecord) => {
    setIsBusy(true);
    try {
      const result = await deleteDayClosure(config, closure.id, driveAccessToken);
      setDaily(result.daily);
      setHistory(result.history);
      setSource(result.source);
      showSuccess(
        result.source === 'local'
          ? `Cierre del ${closure.fecha} eliminado del historial local.`
          : `Cierre del ${closure.fecha} eliminado de Historial_Cierres.`
      );
    } catch (err) {
      if (err instanceof DriveAuthError) {
        handleDriveAuthExpired();
      }
      showError(err);
    } finally {
      setIsBusy(false);
    }
  };

  const alreadyClosedForDate = useMemo(
    () => history.some((item) => item.fecha === daily.fecha),
    [history, daily.fecha]
  );

  return (
    <div className="min-h-screen bg-[#dbe4f5] dark:bg-[#071127] text-slate-900 dark:text-slate-100 flex flex-col transition-colors duration-200">
      <TopNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        mode={config.mode}
        isSyncing={isBusy}
        onSyncClick={() => void loadState(config, true)}
        theme={theme}
        onToggleTheme={toggleTheme}
      />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-20 md:pb-10 space-y-5">
        {installPrompt && !installBannerDismissed && (
          <div
            role="region"
            aria-label="Instalar aplicación"
            className="bg-white dark:bg-[#0c1936] border border-[#c9971c] dark:border-[#d4a22a] rounded-xl px-4 py-3 flex items-center justify-between gap-3 shadow-sm"
          >
            <div className="flex items-center gap-3 min-w-0">
              <img
                src="/icon-192.png"
                alt="Control Caja"
                className="w-9 h-9 rounded-lg border border-[#c9971c] shrink-0"
              />
              <div className="min-w-0">
                <div className="text-sm font-bold text-[#081b4b] dark:text-white truncate">
                  Instalá Control Caja en tu celular
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-300 truncate">
                  Acceso directo a pantalla completa como app nativa.
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleInstallAppClick()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-semibold text-white bg-[#081b4b] hover:bg-[#0d286b] dark:bg-[#13244a] dark:hover:bg-[#193061] dark:border dark:border-[#d4a22a] rounded-lg cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-[#e6b84d]" />
                <span>Instalar</span>
              </button>
              <button
                type="button"
                onClick={() => setInstallBannerDismissed(true)}
                aria-label="Ocultar aviso de instalación"
                className="p-1.5 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {feedback && (
          <div
            role="status"
            className={`px-4 py-3 rounded-xl border text-sm flex items-center justify-between gap-3 ${
              feedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900 dark:bg-emerald-950/60 dark:border-emerald-700/60 dark:text-emerald-200'
                : 'bg-red-50 border-red-200 text-red-900 dark:bg-red-950/60 dark:border-red-700/60 dark:text-red-200'
            }`}
          >
            <div className="flex flex-wrap items-center gap-2.5">
              {feedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 text-red-700 dark:text-red-400" />
              )}
              <span>{feedback.message}</span>
              {feedback.type === 'success' && createdFolderLink && (
                <a
                  href={createdFolderLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold underline underline-offset-2 text-emerald-900 dark:text-emerald-200"
                >
                  <span>Abrir en Google Drive</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              aria-label="Cerrar aviso"
              className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {isInitialLoading ? (
          <div className="space-y-6" aria-busy="true">
            <div className="h-28 bg-white dark:bg-[#0c1936] border border-slate-200 dark:border-[#1f325c] rounded-xl animate-pulse" />
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-7 h-96 bg-white dark:bg-[#0c1936] border border-slate-200 dark:border-[#1f325c] rounded-xl animate-pulse" />
              <div className="lg:col-span-5 h-96 bg-white dark:bg-[#0c1936] border border-slate-200 dark:border-[#1f325c] rounded-xl animate-pulse" />
            </div>
          </div>
        ) : (
          <>
            {activeTab === 'diario' && (
              <DailyControlView
                daily={daily}
                source={source}
                mode={config.mode}
                needsDriveAuth={needsDriveAuth}
                isLoggingInDrive={isLoggingInDrive}
                isBusy={isBusy}
                alreadyClosedForDate={alreadyClosedForDate}
                canStartNewDay={source !== 'sheets' || accessRole === 'owner'}
                onGoogleSignIn={handleGoogleSignIn}
                onSaveCash={handleSaveCash}
                onSaveClosure={handleSaveClosure}
                onStartNewDay={handleStartNewDay}
                onGoToPdfImport={() => setActiveTab('pdf')}
              />
            )}

            {activeTab === 'pdf' && (
              <MpPdfImportView
                currentDate={daily.fecha}
                isBusy={isBusy}
                externalPdfFile={pendingDrivePdfFile}
                onExternalPdfConsumed={() => setPendingDrivePdfFile(null)}
                onOpenDriveTab={() => setActiveTab('drive')}
                onBackupPdfToDrive={handleBackupPdfToDrive}
                onConfirmImport={handleConfirmMpImport}
                onCancelToDaily={() => setActiveTab('diario')}
              />
            )}

            {activeTab === 'drive' && (
              <GoogleDriveView
                config={config}
                daily={daily}
                history={history}
                googleUser={googleUser}
                accessToken={driveAccessToken}
                needsAuth={needsDriveAuth}
                isLoggingIn={isLoggingInDrive}
                isProvisioningWorkspace={isProvisioningWorkspace}
                onGoogleSignIn={handleGoogleSignIn}
                onGoogleLogout={handleGoogleLogout}
                onAuthExpired={handleDriveAuthExpired}
                onRequestProvisionWorkspace={() => setShowProvisionModal(true)}
                onUseExistingWorkspace={(folder, sheet) =>
                  handleActivateExistingWorkspace(folder, sheet)
                }
                onImportPdfFromDrive={async (file) => {
                  setPendingDrivePdfFile(file);
                  setActiveTab('pdf');
                }}
                onUpdateConfig={handleUpdateConfig}
                onNotifySuccess={showSuccess}
                onNotifyError={showError}
              />
            )}

            {activeTab === 'historial' && (
              <HistoryView
                history={history}
                isBusy={isBusy}
                onDeleteClosure={
                  source !== 'sheets' || accessRole === 'owner'
                    ? handleDeleteClosure
                    : undefined
                }
                onGoToDaily={() => setActiveTab('diario')}
              />
            )}
          </>
        )}
      </main>

      {/* Modal de confirmación para crear carpeta y hoja Control_Movimientos_Internos en Drive */}
      {showProvisionModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-provision-title"
          className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-black/70 flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-[#0c1936] border border-slate-200 dark:border-[#243a6b] border-t-2 border-t-[#c9971c] dark:border-t-[#d4a22a] rounded-xl max-w-lg w-full p-6 space-y-5">
            <div className="flex items-start gap-3">
              <div className="p-2.5 bg-[#f3f6fc] dark:bg-[#112246] border border-[#c9971c]/50 text-[#081b4b] dark:text-[#e6b84d] rounded-lg shrink-0">
                <Folder className="w-5 h-5" />
              </div>
              <div>
                <h3 id="modal-provision-title" className="text-lg font-bold text-[#081b4b] dark:text-white font-display">
                  Crear carpeta y planilla en tu Google Drive
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
                  ¿Confirmás crear automáticamente en tu Google Drive la carpeta{' '}
                  <strong className="font-mono text-slate-900 dark:text-white">
                    {WORKSPACE_FOLDER_NAME}
                  </strong>{' '}
                  y dentro la hoja de cálculo{' '}
                  <strong className="font-mono text-slate-900 dark:text-white">
                    {WORKSPACE_SHEET_NAME}
                  </strong>
                  ?
                </p>
              </div>
            </div>

            <div className="bg-[#f4f7fc] dark:bg-[#09152e] border border-slate-200 dark:border-[#1f325c] rounded-lg p-4 text-xs text-slate-700 dark:text-slate-300 space-y-1.5">
              <div>
                • Pestaña <strong>Control_Diario</strong>: fórmulas en vivo, formato de fecha
                texto plano (<code className="font-mono">YYYY-MM-DD</code>) y validaciones.
              </div>
              <div>
                • Pestaña <strong>Importacion_PDF_MP</strong>: registro histórico de
                importaciones de Mercado Pago.
              </div>
              <div>
                • Pestaña <strong>Historial_Cierres</strong>: archivo inmutable de cierres de
                cada jornada.
              </div>
            </div>

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowProvisionModal(false)}
                disabled={isProvisioningWorkspace}
                className="px-4 py-2 min-h-[40px] text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#122142] border border-slate-300 dark:border-[#283f72] hover:bg-slate-50 dark:hover:bg-[#182c56] rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmProvisionWorkspace()}
                disabled={isProvisioningWorkspace}
                className="px-4 py-2 min-h-[40px] text-sm font-medium text-white bg-[#081b4b] hover:bg-[#0d286b] dark:bg-[#13244a] dark:hover:bg-[#193061] dark:border dark:border-[#d4a22a] disabled:opacity-50 rounded-lg cursor-pointer"
              >
                {isProvisioningWorkspace
                  ? 'Creando carpeta y planilla...'
                  : 'Confirmar y Crear en mi Drive'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}