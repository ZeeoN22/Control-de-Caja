import { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderUp,
  Link2,
  LogOut,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type { BridgeConfig, ClosureRecord, DailyControlState } from '../types/treasury';
import { formatPlain2 } from '../utils/format';
import {
  deleteDriveFilePermanently,
  downloadDriveFileAsBlob,
  DRIVE_BACKUP_FOLDER_NAME,
  DriveAuthError,
  ensureBackupFolder,
  listDriveFiles,
  renameDriveFile,
  trashDriveFile,
  uploadFileToDrive,
  type DriveFileFilter,
  type DriveFileItem,
} from '../services/googleDrive';
import {
  findWorkspaceFolderAndSheet,
  WORKSPACE_FOLDER_NAME,
  WORKSPACE_SHEET_NAME,
} from '../services/googleSheetsDirect';
import {
  clearBridgePin,
  getBridgePin,
  pingAppsScript,
  setBridgePin,
} from '../services/sheetsBridge';
import { GoogleSignInButton } from './GoogleSignInButton';

interface GoogleDriveViewProps {
  config: BridgeConfig;
  daily: DailyControlState;
  history: ClosureRecord[];
  googleUser: User | null;
  accessToken: string | null;
  needsAuth: boolean;
  isLoggingIn: boolean;
  isProvisioningWorkspace: boolean;
  onGoogleSignIn: () => Promise<void>;
  onGoogleLogout: () => Promise<void>;
  onAuthExpired: () => void;
  onRequestProvisionWorkspace: () => void;
  onUseExistingWorkspace: (
    folder: DriveFileItem | null,
    spreadsheet: DriveFileItem
  ) => Promise<void>;
  onImportPdfFromDrive: (file: File) => Promise<void>;
  onUpdateConfig: (nextConfig: BridgeConfig) => Promise<void>;
  onNotifySuccess: (message: string) => void;
  onNotifyError: (err: unknown) => void;
}

type PendingDriveMutation =
  | {
      kind: 'backup_daily';
      fileName: string;
    }
  | {
      kind: 'backup_history';
      fileName: string;
    }
  | {
      kind: 'rename';
      file: DriveFileItem;
      newName: string;
    }
  | {
      kind: 'trash';
      file: DriveFileItem;
    }
  | {
      kind: 'delete_forever';
      file: DriveFileItem;
    };

function formatFileSize(sizeStr?: string): string {
  if (!sizeStr) return '—';
  const bytes = Number(sizeStr);
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDriveDate(iso?: string): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('es-AR', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

function describeMimeType(mime: string): string {
  if (mime === 'application/pdf') return 'PDF';
  if (mime === 'application/vnd.google-apps.spreadsheet') return 'Google Sheets';
  if (mime === 'application/vnd.google-apps.folder') return 'Carpeta';
  if (mime === 'application/vnd.google-apps.document') return 'Google Docs';
  if (mime === 'text/csv') return 'CSV';
  if (mime === 'application/json') return 'JSON';
  return 'Archivo';
}

function buildHistoryCsv(history: ClosureRecord[]): string {
  const headers = [
    'ID_Cierre',
    'Fecha',
    'Efectivo_Inicial',
    'Ventas_Efectivo',
    'Total_Gastos_Efectivo',
    'Cierre_Teorico_Efectivo',
    'Dinero_Real_Efectivo',
    'Desvio_Efectivo',
    'Estado_Arqueo',
    'MP_Saldo_Inicial',
    'MP_Entradas',
    'MP_Salidas',
    'MP_Saldo_Final',
    'Total_Consolidado',
    'Archivo_PDF_MP',
    'Cerrado_En',
  ];
  const rows = history.map((r) => [
    r.id,
    r.fecha,
    formatPlain2(r.efectivoInicial),
    formatPlain2(r.ventasEfectivo),
    formatPlain2(r.totalGastosEfectivo),
    formatPlain2(r.cierreTeoricoEfectivo),
    formatPlain2(r.efectivoReal),
    formatPlain2(r.desvioEfectivo),
    r.estadoArqueo,
    formatPlain2(r.mpSaldoInicial),
    formatPlain2(r.mpEntradas),
    formatPlain2(r.mpSalidas),
    formatPlain2(r.mpSaldoFinal),
    formatPlain2(r.totalConsolidado),
    `"${r.archivoPdfMp.replace(/"/g, '""')}"`,
    r.cerradoEn,
  ]);
  return [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
}

export function GoogleDriveView({
  config,
  daily,
  history,
  googleUser,
  accessToken,
  needsAuth,
  isLoggingIn,
  isProvisioningWorkspace,
  onGoogleSignIn,
  onGoogleLogout,
  onAuthExpired,
  onRequestProvisionWorkspace,
  onUseExistingWorkspace,
  onImportPdfFromDrive,
  onUpdateConfig,
  onNotifySuccess,
  onNotifyError,
}: GoogleDriveViewProps) {
  const [files, setFiles] = useState<DriveFileItem[]>([]);
  const [workspaceFolder, setWorkspaceFolder] = useState<DriveFileItem | null>(null);
  const [linkedSheet, setLinkedSheet] = useState<DriveFileItem | null>(null);
  const [filter, setFilter] = useState<DriveFileFilter>('pdf');
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [isMutating, setIsMutating] = useState(false);
  const [importingFileId, setImportingFileId] = useState<string | null>(null);
  const [pendingMutation, setPendingMutation] = useState<PendingDriveMutation | null>(null);
  const [teamScriptUrl, setTeamScriptUrl] = useState(config.scriptUrl || '');
  const [teamPin, setTeamPin] = useState(() => getBridgePin());
  const [teamRole, setTeamRole] = useState<'owner' | 'staff' | null>(null);
  const [isTestingTeamLink, setIsTestingTeamLink] = useState(false);
  const [teamSheetName, setTeamSheetName] = useState<string | null>(null);
  const [copiedTeamLink, setCopiedTeamLink] = useState(false);

  useEffect(() => {
    setTeamScriptUrl(config.scriptUrl || '');
  }, [config.scriptUrl]);

  const loadFiles = useCallback(async () => {
    if (!accessToken) return;
    setIsLoadingFiles(true);
    try {
      const [list, workspace] = await Promise.all([
        listDriveFiles(accessToken, { filter, searchQuery }),
        findWorkspaceFolderAndSheet(accessToken),
      ]);
      setFiles(list);
      setWorkspaceFolder(workspace.folder);
      setLinkedSheet(workspace.spreadsheet);
    } catch (err) {
      if (err instanceof DriveAuthError) {
        onAuthExpired();
      }
      onNotifyError(err);
    } finally {
      setIsLoadingFiles(false);
    }
  }, [accessToken, filter, searchQuery, onAuthExpired, onNotifyError]);

  useEffect(() => {
    if (accessToken && !needsAuth) {
      void loadFiles();
    }
  }, [accessToken, needsAuth, loadFiles]);

  const handleImportPdf = async (item: DriveFileItem) => {
    if (!accessToken) {
      onAuthExpired();
      return;
    }
    setImportingFileId(item.id);
    try {
      const blob = await downloadDriveFileAsBlob(accessToken, item.id);
      const file = new File([blob], item.name, {
        type: 'application/pdf',
      });
      await onImportPdfFromDrive(file);
    } catch (err) {
      if (err instanceof DriveAuthError) {
        onAuthExpired();
      }
      onNotifyError(err);
    } finally {
      setImportingFileId(null);
    }
  };

  const handleDownloadFile = async (item: DriveFileItem) => {
    if (!accessToken) {
      onAuthExpired();
      return;
    }
    try {
      const blob = await downloadDriveFileAsBlob(accessToken, item.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = item.name;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      if (err instanceof DriveAuthError) {
        onAuthExpired();
      }
      onNotifyError(err);
    }
  };

  const executeConfirmedMutation = async () => {
    if (!pendingMutation || !accessToken) return;
    setIsMutating(true);
    try {
      if (pendingMutation.kind === 'backup_daily') {
        const folder = await ensureBackupFolder(accessToken);
        const payload = JSON.stringify(
          {
            exportadoEn: new Date().toISOString(),
            planilla: 'Control_Movimientos_Internos',
            controlDiario: daily,
          },
          null,
          2
        );
        await uploadFileToDrive(accessToken, {
          name: pendingMutation.fileName,
          mimeType: 'application/json',
          content: payload,
          parentFolderId: folder.id,
          description: `Respaldo Control Diario (${daily.fecha})`,
        });
        onNotifySuccess(
          `Respaldo "${pendingMutation.fileName}" guardado en Google Drive (${DRIVE_BACKUP_FOLDER_NAME}).`
        );
      } else if (pendingMutation.kind === 'backup_history') {
        const folder = await ensureBackupFolder(accessToken);
        const csv = buildHistoryCsv(history);
        await uploadFileToDrive(accessToken, {
          name: pendingMutation.fileName,
          mimeType: 'text/csv',
          content: csv,
          parentFolderId: folder.id,
          description: `Respaldo Historial_Cierres (${history.length} registros)`,
        });
        onNotifySuccess(
          `Historial CSV "${pendingMutation.fileName}" guardado en Google Drive (${DRIVE_BACKUP_FOLDER_NAME}).`
        );
      } else if (pendingMutation.kind === 'rename') {
        const trimmed = pendingMutation.newName.trim();
        if (!trimmed) {
          throw new Error('Ingresá un nombre válido para el archivo.');
        }
        await renameDriveFile(accessToken, pendingMutation.file.id, trimmed);
        onNotifySuccess(`Archivo renombrado a "${trimmed}" en Google Drive.`);
      } else if (pendingMutation.kind === 'trash') {
        await trashDriveFile(accessToken, pendingMutation.file.id);
        onNotifySuccess(`"${pendingMutation.file.name}" movido a la papelera de Google Drive.`);
      } else if (pendingMutation.kind === 'delete_forever') {
        await deleteDriveFilePermanently(accessToken, pendingMutation.file.id);
        onNotifySuccess(`"${pendingMutation.file.name}" eliminado de Google Drive.`);
      }

      setPendingMutation(null);
      await loadFiles();
    } catch (err) {
      if (err instanceof DriveAuthError) {
        onAuthExpired();
      }
      onNotifyError(err);
    } finally {
      setIsMutating(false);
    }
  };

  const trimmedTeamUrl = teamScriptUrl.trim();
  const isValidTeamScriptUrl = /^https:\/\/script\.google\.com\/macros\/s\/.+\/exec/i.test(
    trimmedTeamUrl
  );
  const shareableTeamUrl = isValidTeamScriptUrl
    ? `${window.location.origin}${window.location.pathname}?gas=${encodeURIComponent(
        trimmedTeamUrl
      )}`
    : '';

  const handleSaveTeamLink = async () => {
    setIsTestingTeamLink(true);
    try {
      const cleanPin = teamPin.trim();
      const ping = await pingAppsScript(trimmedTeamUrl, cleanPin);
      setBridgePin(cleanPin);
      setTeamRole(ping.role ?? 'owner');
      setTeamSheetName(ping.spreadsheetName || WORKSPACE_SHEET_NAME);
      await onUpdateConfig({
        ...config,
        mode: 'sheets',
        scriptUrl: trimmedTeamUrl,
        lastTestedAt: new Date().toISOString(),
      });
      onNotifySuccess(
        `Enlace de equipo conectado a "${ping.spreadsheetName || WORKSPACE_SHEET_NAME}" (${
          ping.role === 'staff' ? 'Modo Cajero' : 'Modo Dueño'
        }).`
      );
    } catch (err) {
      onNotifyError(err);
    } finally {
      setIsTestingTeamLink(false);
    }
  };

  const handleDisconnectTeamLink = async () => {
    setTeamSheetName(null);
    setTeamRole(null);
    setTeamPin('');
    clearBridgePin();
    await onUpdateConfig({
      ...config,
      mode: config.spreadsheetId ? 'drive_sheets' : 'local',
      scriptUrl: '',
    });
    setTeamScriptUrl('');
    onNotifySuccess('Enlace de equipo desvinculado.');
  };

  const handleCopyTeamLink = async () => {
    if (!shareableTeamUrl) return;
    try {
      await navigator.clipboard.writeText(shareableTeamUrl);
      setCopiedTeamLink(true);
      onNotifySuccess('Enlace de equipo copiado al portapapeles.');
      setTimeout(() => setCopiedTeamLink(false), 2500);
    } catch {
      onNotifyError(new Error('No se pudo copiar automáticamente. Copialo desde el recuadro.'));
    }
  };

  const renderTeamLinkCard = (constrainedWidth: boolean) => (
    <section
      className={`bg-white dark:bg-[#0c1936] border border-[#cbd5e1] dark:border-[#1f325c] rounded-xl p-5 sm:p-6 space-y-4 ${
        constrainedWidth ? 'max-w-2xl mx-auto' : ''
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Link2 className="w-4 h-4 text-[#9e7310] dark:text-[#d4a22a]" />
            <h2 className="text-base font-bold text-[#081b4b] dark:text-white font-display">
              Enlace de equipo (sin login individual)
            </h2>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            Compartí un enlace directo para que tu equipo cargue movimientos en una misma planilla
            sin iniciar sesión con cuentas de Google individuales.
          </p>
        </div>
        {config.mode === 'sheets' && (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 dark:text-emerald-300 dark:bg-emerald-950/60 dark:border-emerald-700/60 rounded-lg self-start sm:self-center shrink-0">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Activo</span>
          </span>
        )}
      </div>

      <div className="flex flex-col sm:flex-row gap-2.5">
        <input
          type="url"
          value={teamScriptUrl}
          onChange={(e) => setTeamScriptUrl(e.target.value)}
          placeholder="https://script.google.com/macros/s/.../exec"
          aria-label="URL de enlace compartido para equipo"
          className="flex-1 px-3 py-2 min-h-[40px] text-sm bg-white dark:bg-[#09152e] border border-slate-300 dark:border-[#243a6b] rounded-lg text-slate-900 dark:text-white font-mono placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#c9971c]"
        />
        <input
          type="password"
          inputMode="numeric"
          value={teamPin}
          onChange={(e) => setTeamPin(e.target.value)}
          placeholder="PIN Dueño o Cajero"
          aria-label="PIN de acceso de Apps Script"
          className="sm:w-44 px-3 py-2 min-h-[40px] text-sm bg-white dark:bg-[#09152e] border border-slate-300 dark:border-[#243a6b] rounded-lg text-slate-900 dark:text-white font-mono placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#c9971c]"
        />
        <button
          type="button"
          onClick={() => void handleSaveTeamLink()}
          disabled={isTestingTeamLink || !trimmedTeamUrl || !teamPin.trim()}
          className="px-4 py-2 min-h-[40px] text-sm font-medium text-white bg-[#081b4b] hover:bg-[#0d286b] dark:bg-[#13244a] dark:hover:bg-[#193061] dark:border dark:border-[#d4a22a] disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap"
        >
          {isTestingTeamLink ? 'Conectando...' : 'Vincular enlace'}
        </button>
        {config.mode === 'sheets' && (
          <button
            type="button"
            onClick={() => void handleDisconnectTeamLink()}
            disabled={isTestingTeamLink}
            className="px-3.5 py-2 min-h-[40px] text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#122142] border border-slate-300 dark:border-[#283f72] hover:bg-slate-50 dark:hover:bg-[#182c56] rounded-lg cursor-pointer whitespace-nowrap"
          >
            Desvincular
          </button>
        )}
      </div>

      {teamSheetName && (
        <p className="text-xs text-emerald-800 dark:text-emerald-300">
          Planilla vinculada: <strong>{teamSheetName}</strong>
          {teamRole ? ` · ${teamRole === 'staff' ? 'Modo Cajero' : 'Modo Dueño'}` : ''}
        </p>
      )}

      {shareableTeamUrl && (
        <div className="p-3.5 bg-[#f4f7fc] dark:bg-[#09152e] border border-slate-200 dark:border-[#243a6b] rounded-lg space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Enlace listo para enviar a tu equipo
            </span>
            <button
              type="button"
              onClick={() => void handleCopyTeamLink()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#081b4b] hover:bg-[#0d286b] dark:bg-[#13244a] dark:hover:bg-[#193061] dark:border dark:border-[#d4a22a] rounded-lg cursor-pointer self-start sm:self-auto whitespace-nowrap"
            >
              {copiedTeamLink ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#e6b84d]" />
                  <span>¡Enlace copiado!</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-[#e6b84d]" />
                  <span>Copiar enlace de equipo</span>
                </>
              )}
            </button>
          </div>
          <input
            type="text"
            readOnly
            value={shareableTeamUrl}
            onFocus={(e) => e.currentTarget.select()}
            aria-label="Enlace listo para compartir con el equipo"
            className="w-full px-2.5 py-1.5 text-xs font-mono text-slate-700 dark:text-slate-200 bg-white dark:bg-[#0c1936] border border-slate-200 dark:border-[#1f325c] rounded select-all focus:outline-none"
          />
        </div>
      )}
    </section>
  );

  if (needsAuth || !accessToken) {
    return (
      <div className="space-y-6">
        <section className="bg-white dark:bg-[#0c1936] border border-[#cbd5e1] dark:border-[#1f325c] border-t-2 border-t-[#c9971c] dark:border-t-[#d4a22a] rounded-xl p-6 sm:p-8 max-w-2xl mx-auto space-y-5">
          <div className="space-y-2">
            <p className="text-[11px] font-semibold tracking-wider uppercase text-[#9e7310] dark:text-[#d4a22a]">
              Integración opcional con tu cuenta
            </p>
            <h1 className="text-2xl font-bold tracking-tight text-[#081b4b] dark:text-white font-display">
              Conectar Google Drive
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Iniciá sesión con Google para habilitar acceso acotado únicamente a los archivos y
              planillas creados por Control Caja en tu Google Drive (<code>drive.file</code>):
            </p>
          </div>

          <ul className="space-y-2 text-sm text-slate-700 dark:text-slate-300 border-y border-slate-200 dark:border-[#1f325c] py-4">
            <li>
              1. Importar resúmenes PDF de Mercado Pago guardados en Google Drive directo a{' '}
              <strong className="text-slate-900 dark:text-white">Control Diario</strong>.
            </li>
            <li>
              2. Guardar respaldos de{' '}
              <strong className="text-slate-900 dark:text-white">Control_Diario</strong> y{' '}
              <strong className="text-slate-900 dark:text-white">Historial_Cierres</strong> en la
              carpeta{' '}
              <span className="font-mono text-xs text-slate-800 dark:text-slate-200">
                {DRIVE_BACKUP_FOLDER_NAME}
              </span>
              .
            </li>
            <li>
              3. Buscar, descargar, renombrar o enviar a la papelera archivos de Drive con
              confirmación previa.
            </li>
          </ul>

          <div className="flex flex-wrap items-center gap-4 pt-1">
            <GoogleSignInButton
              onClick={() => void onGoogleSignIn()}
              disabled={isLoggingIn}
            />
            {isLoggingIn && (
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Abriendo ventana de Google...
              </span>
            )}
          </div>
        </section>

        {renderTeamLinkCard(true)}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Cabecera de cuenta y respaldos rápidos */}
      <section className="bg-white dark:bg-[#0c1936] border border-[#cbd5e1] dark:border-[#1f325c] border-t-2 border-t-[#c9971c] dark:border-t-[#d4a22a] rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Conectado como{' '}
              <strong className="font-medium text-slate-800 dark:text-slate-200">
                {googleUser?.email || googleUser?.displayName || 'Cuenta de Google'}
              </strong>
            </p>
            <h1 className="text-2xl font-bold tracking-tight text-[#081b4b] dark:text-white font-display">
              Google Drive
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() =>
                setPendingMutation({
                  kind: 'backup_daily',
                  fileName: `Control_Diario_${daily.fecha}.json`,
                })
              }
              disabled={isMutating}
              className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[40px] text-sm font-medium text-white bg-[#081b4b] hover:bg-[#0d286b] dark:bg-[#13244a] dark:hover:bg-[#193061] dark:border dark:border-[#d4a22a] disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-4 h-4 text-[#e6b84d]" />
              <span>Respaldar Control Diario</span>
            </button>

            <button
              type="button"
              onClick={() =>
                setPendingMutation({
                  kind: 'backup_history',
                  fileName: `Historial_Cierres_${daily.fecha}.csv`,
                })
              }
              disabled={isMutating || history.length === 0}
              className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[40px] text-sm font-medium text-slate-800 dark:text-slate-100 bg-white dark:bg-[#122142] border border-slate-300 dark:border-[#283f72] hover:bg-slate-50 dark:hover:bg-[#182c56] disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <FolderUp className="w-4 h-4" />
              <span>Respaldar Historial CSV</span>
            </button>

            <button
              type="button"
              onClick={() => void onGoogleLogout()}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-sm font-medium text-slate-600 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white bg-slate-100 dark:bg-[#102045] hover:bg-slate-200 dark:hover:bg-[#162b59] rounded-lg cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-4 h-4" />
              <span>Cerrar sesión</span>
            </button>
          </div>
        </div>

        {linkedSheet ? (
          <div className="p-4 bg-[#f4f7fc] dark:bg-[#09152e] border border-slate-200 dark:border-[#243a6b] rounded-lg flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-sm">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <FileSpreadsheet className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                <span className="font-semibold text-slate-900 dark:text-white truncate">
                  {linkedSheet.name}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  Modificado: {formatDriveDate(linkedSheet.modifiedTime)}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {config.mode === 'drive_sheets' && config.spreadsheetId === linkedSheet.id
                  ? 'Sincronización directa activa con esta planilla.'
                  : 'Planilla detectada en tu Google Drive. Podés activarla para operar directo desde Control Diario.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {!(config.mode === 'drive_sheets' && config.spreadsheetId === linkedSheet.id) && (
                <button
                  type="button"
                  onClick={() => void onUseExistingWorkspace(workspaceFolder, linkedSheet)}
                  disabled={isProvisioningWorkspace}
                  className="px-3.5 py-2 min-h-[38px] text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  Activar esta hoja en Control Diario
                </button>
              )}

              {workspaceFolder?.webViewLink && (
                <a
                  href={workspaceFolder.webViewLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-[#122142] border border-slate-300 dark:border-[#283f72] hover:bg-slate-50 dark:hover:bg-[#182c56] rounded-lg whitespace-nowrap"
                >
                  <Folder className="w-3.5 h-3.5 text-[#c9971c]" />
                  <span>Abrir carpeta</span>
                </a>
              )}

              {linkedSheet.webViewLink && (
                <a
                  href={linkedSheet.webViewLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#081b4b] dark:text-[#e6b84d] bg-white dark:bg-[#122142] border border-[#c9971c]/50 dark:border-[#d4a22a]/60 hover:bg-slate-50 dark:hover:bg-[#182c56] rounded-lg whitespace-nowrap"
                >
                  <span>Abrir Google Sheets</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          </div>
        ) : (
          <div className="p-4 bg-[#f4f7fc] dark:bg-[#09152e] border border-[#c9971c]/50 dark:border-[#d4a22a]/60 rounded-lg flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-sm">
            <div className="space-y-1">
              <div className="font-semibold text-[#081b4b] dark:text-white">
                Carpeta y planilla {WORKSPACE_SHEET_NAME}
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Todavía no existe la carpeta{' '}
                <strong className="font-mono">{WORKSPACE_FOLDER_NAME}</strong> ni la hoja de
                cálculo en tu Drive. Podés crearlas automáticamente con un clic.
              </p>
            </div>

            <button
              type="button"
              onClick={onRequestProvisionWorkspace}
              disabled={isProvisioningWorkspace}
              className="px-4 py-2 min-h-[40px] text-xs font-semibold text-white bg-[#081b4b] hover:bg-[#0d286b] dark:bg-[#13244a] dark:hover:bg-[#193061] dark:border dark:border-[#d4a22a] disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
            >
              {isProvisioningWorkspace
                ? 'Creando en Drive...'
                : 'Crear carpeta y hoja automáticamente'}
            </button>
          </div>
        )}
      </section>

      {/* Explorador de archivos */}
      <section className="bg-white dark:bg-[#0c1936] border border-[#cbd5e1] dark:border-[#1f325c] rounded-xl overflow-hidden">
        <div className="p-5 sm:p-6 border-b border-slate-200 dark:border-[#1f325c] flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#f1f5fb] dark:bg-[#09152e] border border-slate-200 dark:border-[#1f325c] rounded-lg w-fit">
            {(
              [
                { id: 'pdf', label: 'PDFs' },
                { id: 'backups', label: 'Respaldos' },
                { id: 'spreadsheets', label: 'Planillas' },
                { id: 'all', label: 'Todos' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  filter === tab.id
                    ? 'bg-white dark:bg-[#13244a] text-[#081b4b] dark:text-white border border-[#c9971c] dark:border-[#d4a22a] shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-transparent'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2.5">
            <div className="relative flex-1 sm:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar archivo en Drive..."
                aria-label="Buscar archivo en Google Drive"
                className="w-full pl-9 pr-3 py-2 min-h-[40px] text-sm bg-white dark:bg-[#09152e] border border-slate-300 dark:border-[#243a6b] rounded-lg text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#c9971c]"
              />
            </div>
            <button
              type="button"
              onClick={() => void loadFiles()}
              disabled={isLoadingFiles}
              aria-label="Actualizar lista de Drive"
              className="p-2.5 min-h-[40px] min-w-[40px] text-slate-700 dark:text-slate-200 bg-white dark:bg-[#122142] border border-slate-300 dark:border-[#283f72] hover:bg-slate-50 dark:hover:bg-[#182c56] rounded-lg cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${isLoadingFiles ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {isLoadingFiles ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            Cargando archivos de Google Drive...
          </div>
        ) : files.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {filter === 'backups'
                ? `Todavía no hay archivos en la carpeta "${DRIVE_BACKUP_FOLDER_NAME}".`
                : 'No se encontraron archivos con el filtro actual.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-[#f4f7fc] dark:bg-[#102045] text-xs text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-[#1f325c]">
                <tr>
                  <th className="py-3 px-4 font-medium">Archivo</th>
                  <th className="py-3 px-3 font-medium">Tipo</th>
                  <th className="py-3 px-3 font-medium">Modificado</th>
                  <th className="py-3 px-3 font-medium text-right">Tamaño</th>
                  <th className="py-3 px-4 font-medium text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#1a2b52]">
                {files.map((item) => {
                  const isPdf = item.mimeType === 'application/pdf';
                  const isFolder = item.mimeType === 'application/vnd.google-apps.folder';
                  const isSheet = item.mimeType === 'application/vnd.google-apps.spreadsheet';
                  const isGoogleNative = item.mimeType.startsWith(
                    'application/vnd.google-apps.'
                  );

                  return (
                    <tr
                      key={item.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-[#112246]/70 transition-colors"
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {isFolder ? (
                            <Folder className="w-4 h-4 text-[#c9971c] shrink-0" />
                          ) : isSheet ? (
                            <FileSpreadsheet className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                          ) : (
                            <FileText className="w-4 h-4 text-[#081b4b] dark:text-[#e6b84d] shrink-0" />
                          )}
                          <span className="font-medium text-slate-900 dark:text-white truncate max-w-xs sm:max-w-md">
                            {item.name}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {describeMimeType(item.mimeType)}
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {formatDriveDate(item.modifiedTime)}
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-xs text-right text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {formatFileSize(item.size)}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-1.5">
                          {isPdf && (
                            <button
                              type="button"
                              onClick={() => void handleImportPdf(item)}
                              disabled={importingFileId === item.id}
                              className="px-2.5 py-1.5 text-xs font-semibold text-white bg-[#081b4b] hover:bg-[#0d286b] dark:bg-[#13244a] dark:hover:bg-[#193061] dark:border dark:border-[#d4a22a] disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
                            >
                              {importingFileId === item.id ? 'Leyendo...' : 'Importar PDF'}
                            </button>
                          )}

                          {item.webViewLink && (
                            <a
                              href={item.webViewLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Abrir en Google Drive"
                              aria-label={`Abrir ${item.name} en Google Drive`}
                              className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded"
                            >
                              <ExternalLink className="w-4 h-4" />
                            </a>
                          )}

                          {!isGoogleNative && (
                            <button
                              type="button"
                              onClick={() => void handleDownloadFile(item)}
                              title="Descargar archivo"
                              aria-label={`Descargar ${item.name}`}
                              className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded cursor-pointer"
                            >
                              <Download className="w-4 h-4" />
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              setPendingMutation({
                                kind: 'rename',
                                file: item,
                                newName: item.name,
                              })
                            }
                            title="Renombrar archivo"
                            aria-label={`Renombrar ${item.name}`}
                            className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded cursor-pointer"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              setPendingMutation({
                                kind: 'trash',
                                file: item,
                              })
                            }
                            title="Mover a papelera"
                            aria-label={`Mover ${item.name} a la papelera`}
                            className="p-1.5 text-slate-400 hover:text-red-700 dark:hover:text-red-400 rounded cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {renderTeamLinkCard(false)}

      {/* Modal explícito de confirmación para cualquier escritura o eliminación en Drive */}
      {pendingMutation && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="drive-confirm-title"
          className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-black/70 flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-[#0c1936] border border-slate-200 dark:border-[#243a6b] border-t-2 border-t-[#c9971c] dark:border-t-[#d4a22a] rounded-xl max-w-md w-full p-6 space-y-5">
            {pendingMutation.kind === 'backup_daily' && (
              <>
                <div>
                  <h3
                    id="drive-confirm-title"
                    className="text-lg font-bold text-[#081b4b] dark:text-white font-display"
                  >
                    Confirmar respaldo en Google Drive
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
                    Se creará el archivo{' '}
                    <strong className="font-mono text-slate-900 dark:text-white">
                      {pendingMutation.fileName}
                    </strong>{' '}
                    en la carpeta{' '}
                    <strong className="text-slate-900 dark:text-white">
                      {DRIVE_BACKUP_FOLDER_NAME}
                    </strong>{' '}
                    con los datos actuales de Control Diario ({daily.fecha}).
                  </p>
                </div>
              </>
            )}

            {pendingMutation.kind === 'backup_history' && (
              <>
                <div>
                  <h3
                    id="drive-confirm-title"
                    className="text-lg font-bold text-[#081b4b] dark:text-white font-display"
                  >
                    Confirmar respaldo de Historial en Google Drive
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
                    Se subirá{' '}
                    <strong className="font-mono text-slate-900 dark:text-white">
                      {pendingMutation.fileName}
                    </strong>{' '}
                    ({history.length} cierres) dentro de la carpeta{' '}
                    <strong className="text-slate-900 dark:text-white">
                      {DRIVE_BACKUP_FOLDER_NAME}
                    </strong>
                    .
                  </p>
                </div>
              </>
            )}

            {pendingMutation.kind === 'rename' && (
              <>
                <div>
                  <h3
                    id="drive-confirm-title"
                    className="text-lg font-bold text-[#081b4b] dark:text-white font-display"
                  >
                    Renombrar archivo en Google Drive
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
                    ¿Confirmás cambiar el nombre de{' '}
                    <strong className="text-slate-900 dark:text-white">
                      {pendingMutation.file.name}
                    </strong>
                    ?
                  </p>
                </div>
                <div>
                  <label
                    htmlFor="drive-rename-input"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
                  >
                    Nuevo nombre
                  </label>
                  <input
                    id="drive-rename-input"
                    type="text"
                    value={pendingMutation.newName}
                    onChange={(e) =>
                      setPendingMutation({
                        ...pendingMutation,
                        newName: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 min-h-[40px] text-sm bg-white dark:bg-[#09152e] border border-slate-300 dark:border-[#243a6b] rounded-lg text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#c9971c]"
                  />
                </div>
              </>
            )}

            {pendingMutation.kind === 'trash' && (
              <div className="space-y-3">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-5 h-5 text-red-700 dark:text-red-400 shrink-0 mt-0.5" />
                  <div>
                    <h3
                      id="drive-confirm-title"
                      className="text-lg font-bold text-[#081b4b] dark:text-white font-display"
                    >
                      Mover archivo a la papelera
                    </h3>
                    <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
                      ¿Seguro que querés mover{' '}
                      <strong className="text-slate-900 dark:text-white">
                        {pendingMutation.file.name}
                      </strong>{' '}
                      a la papelera de Google Drive?
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setPendingMutation({
                      kind: 'delete_forever',
                      file: pendingMutation.file,
                    })
                  }
                  className="text-xs text-red-700 dark:text-red-400 hover:opacity-80 underline underline-offset-2 cursor-pointer"
                >
                  O eliminar definitivamente sin pasar por la papelera
                </button>
              </div>
            )}

            {pendingMutation.kind === 'delete_forever' && (
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-red-700 dark:text-red-400 shrink-0 mt-0.5" />
                <div>
                  <h3
                    id="drive-confirm-title"
                    className="text-lg font-bold text-[#081b4b] dark:text-white font-display"
                  >
                    Eliminar archivo definitivamente
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
                    Esta acción no se puede deshacer. Se eliminará permanentemente{' '}
                    <strong className="text-slate-900 dark:text-white">
                      {pendingMutation.file.name}
                    </strong>{' '}
                    de Google Drive.
                  </p>
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setPendingMutation(null)}
                disabled={isMutating}
                className="px-4 py-2 min-h-[40px] text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#122142] border border-slate-300 dark:border-[#283f72] hover:bg-slate-50 dark:hover:bg-[#182c56] rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void executeConfirmedMutation()}
                disabled={
                  isMutating ||
                  (pendingMutation.kind === 'rename' && !pendingMutation.newName.trim())
                }
                className={`px-4 py-2 min-h-[40px] text-sm font-medium text-white disabled:opacity-50 rounded-lg cursor-pointer ${
                  pendingMutation.kind === 'trash' ||
                  pendingMutation.kind === 'delete_forever'
                    ? 'bg-red-700 hover:bg-red-800'
                    : 'bg-[#081b4b] hover:bg-[#0d286b] dark:bg-[#13244a] dark:hover:bg-[#193061] dark:border dark:border-[#d4a22a]'
                }`}
              >
                {isMutating
                  ? 'Procesando...'
                  : pendingMutation.kind === 'trash'
                  ? 'Confirmar y mover a papelera'
                  : pendingMutation.kind === 'delete_forever'
                  ? 'Confirmar eliminación definitiva'
                  : 'Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}