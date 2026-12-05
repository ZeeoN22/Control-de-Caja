import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import {
  AlertCircle,
  Check,
  FileText,
  FileUp,
  HardDrive,
  RotateCcw,
  Smartphone,
  Trash2,
  Upload,
} from 'lucide-react';
import type { MpMovement, MpSummary, ParsedPdfPreview } from '../types/treasury';
import {
  formatCurrency,
  formatPlain2,
  getTodayPlainDate,
  isValidPlainDate,
  parseDecimalInput,
  round2,
} from '../utils/format';
import {
  getSampleMercadoPagoLines,
  parseMercadoPagoPdf,
  parseMercadoPagoText,
} from '../utils/mpPdfParser';
import { DRIVE_BACKUP_FOLDER_NAME } from '../services/googleDrive';

interface MpPdfImportViewProps {
  currentDate: string;
  isBusy: boolean;
  externalPdfFile?: File | null;
  onExternalPdfConsumed?: () => void;
  onOpenDriveTab?: () => void;
  onBackupPdfToDrive?: (file: File) => Promise<void>;
  onConfirmImport: (summary: MpSummary) => Promise<void>;
  onCancelToDaily: () => void;
}

export function MpPdfImportView({
  currentDate,
  isBusy,
  externalPdfFile,
  onExternalPdfConsumed,
  onOpenDriveTab,
  onBackupPdfToDrive,
  onConfirmImport,
  onCancelToDaily,
}: MpPdfImportViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);

  const [preview, setPreview] = useState<ParsedPdfPreview | null>(null);
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [showDriveBackupModal, setShowDriveBackupModal] = useState(false);
  const [isBackingUpDrive, setIsBackingUpDrive] = useState(false);
  const [fechaEdit, setFechaEdit] = useState(currentDate || getTodayPlainDate());
  const [saldoIniEdit, setSaldoIniEdit] = useState('0.00');
  const [entradasEdit, setEntradasEdit] = useState('0.00');
  const [salidasEdit, setSalidasEdit] = useState('0.00');
  const [saldoFinEdit, setSaldoFinEdit] = useState('0.00');
  const [movimientos, setMovimientos] = useState<MpMovement[]>([]);
  const [listFilter, setListFilter] = useState<'separadas' | 'salidas' | 'entradas'>('separadas');

  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pastedText, setPastedText] = useState('');
  const [showRawPages, setShowRawPages] = useState(false);

  const applyPreview = useCallback((parsed: ParsedPdfPreview) => {
    setPreview(parsed);
    setFechaEdit(parsed.fecha);
    setSaldoIniEdit(formatPlain2(parsed.saldoInicial));
    setEntradasEdit(formatPlain2(parsed.entradas));
    setSalidasEdit(formatPlain2(parsed.salidas));
    setShowRawPages(false);
    setSaldoFinEdit(formatPlain2(parsed.saldoFinal));
    setMovimientos(parsed.movimientos);
    setListFilter('separadas');
    setParseError(null);
  }, []);

  const handleFile = useCallback(
    async (file: File) => {
      if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
        setParseError('Seleccioná un archivo en formato PDF (.pdf) descargado de Mercado Pago.');
        return;
      }
      setIsParsing(true);
      setParseError(null);
      try {
        const parsed = await parseMercadoPagoPdf(file);
        setSourceFile(file);
        applyPreview(parsed);
      } catch (err) {
        setParseError(
          err instanceof Error
            ? `No se pudo leer el PDF: ${err.message}`
            : 'Error al procesar el archivo PDF.'
        );
      } finally {
        setIsParsing(false);
      }
    },
    [applyPreview]
  );

  useEffect(() => {
    if (externalPdfFile) {
      void handleFile(externalPdfFile);
      onExternalPdfConsumed?.();
    }
  }, [externalPdfFile, handleFile, onExternalPdfConsumed]);

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleFile(file);
    }
  };

  const handleLoadSample = () => {
    const lines = getSampleMercadoPagoLines(currentDate || getTodayPlainDate());
    const parsed = parseMercadoPagoText(
      lines,
      `resumen_mp_${currentDate || getTodayPlainDate()}.pdf`
    );
    setSourceFile(null);
    applyPreview(parsed);
  };

  const handleParsePastedText = () => {
    const lines = pastedText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      setParseError('Pegá el texto del resumen de Mercado Pago antes de analizar.');
      return;
    }
    const parsed = parseMercadoPagoText(lines, 'resumen_texto_mp.pdf');
    applyPreview(parsed);
    setShowPasteBox(false);
  };

  const recalcFromMovements = (nextMovs: MpMovement[]) => {
    const sumIn = round2(
      nextMovs.filter((m) => m.tipo === 'entrada').reduce((a, b) => a + b.monto, 0)
    );
    const sumOut = round2(
      nextMovs.filter((m) => m.tipo === 'salida').reduce((a, b) => a + b.monto, 0)
    );
    const ini = parseDecimalInput(saldoIniEdit);
    setEntradasEdit(formatPlain2(sumIn));
    setSalidasEdit(formatPlain2(sumOut));
    setSaldoFinEdit(formatPlain2(round2(ini + sumIn - sumOut)));
  };

  const toggleMovType = (id: string) => {
    const next = movimientos.map((m) =>
      m.id === id
        ? { ...m, tipo: (m.tipo === 'salida' ? 'entrada' : 'salida') as 'salida' | 'entrada' }
        : m
    );
    setMovimientos(next);
  };

  const removeMov = (id: string) => {
    const next = movimientos.filter((m) => m.id !== id);
    setMovimientos(next);
  };

  const handleConfirm = async () => {
    if (!preview || !isValidPlainDate(fechaEdit)) return;
    await onConfirmImport({
      fecha: fechaEdit,
      archivoNombre: preview.archivoNombre,
      saldoInicial: parseDecimalInput(saldoIniEdit),
      entradas: parseDecimalInput(entradasEdit),
      salidas: parseDecimalInput(salidasEdit),
      saldoFinal: parseDecimalInput(saldoFinEdit),
      movimientos,
      importadoEn: '',
    });
  };

  const salidasList = movimientos.filter((m) => m.tipo === 'salida');
  const entradasList = movimientos.filter((m) => m.tipo === 'entrada');
  const sumSalidasTabla = round2(salidasList.reduce((acc, m) => acc + m.monto, 0));
  const sumEntradasTabla = round2(entradasList.reduce((acc, m) => acc + m.monto, 0));

  const renderMovementTable = (
    rows: MpMovement[],
    emptyText: string,
    kind: 'entrada' | 'salida'
  ) => {
    if (rows.length === 0) {
      return (
        <div className="py-8 text-center border border-dashed border-slate-200 dark:border-[#243a6b] rounded-lg text-sm text-slate-600 dark:text-slate-300">
          {emptyText}
        </div>
      );
    }

    return (
      <div className="overflow-x-auto border border-slate-200 dark:border-[#1f325c] rounded-lg">
        <table className="w-full text-sm text-left">
          <thead className="bg-[#f4f7fc] dark:bg-[#102045] text-xs text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-[#1f325c]">
            <tr>
              <th className="py-2.5 px-3 font-medium">Fecha</th>
              {preview && preview.totalPages > 1 && (
                <th className="py-2.5 px-2 font-medium text-center">Pág.</th>
              )}
              <th className="py-2.5 px-3 font-medium">Descripción</th>
              <th className="py-2.5 px-3 font-medium">Mover a</th>
              <th className="py-2.5 px-3 font-medium text-right">Monto</th>
              <th className="py-2.5 px-2 w-10" aria-label="Quitar" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-[#1a2b52]">
            {rows.map((m) => (
              <tr
                key={m.id}
                className="hover:bg-slate-50/70 dark:hover:bg-[#112246]/70 transition-colors"
              >
                <td className="py-2.5 px-3 font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                  {m.fecha}
                </td>
                {preview && preview.totalPages > 1 && (
                  <td className="py-2.5 px-2 font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 text-center whitespace-nowrap">
                    {m.pagina ?? 1}
                  </td>
                )}
                <td className="py-2.5 px-3">
                  <div className="font-medium text-slate-900 dark:text-slate-100">
                    {m.descripcion}
                  </div>
                  {m.referencia && (
                    <div className="font-mono text-[11px] text-slate-400 dark:text-slate-400">
                      Op. {m.referencia}
                    </div>
                  )}
                </td>
                <td className="py-2.5 px-3 whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => toggleMovType(m.id)}
                    title={
                      kind === 'salida'
                        ? 'Reclasificar como Entrada'
                        : 'Reclasificar como Salida'
                    }
                    className="text-xs font-medium text-slate-600 dark:text-[#e6b84d] hover:text-slate-900 dark:hover:text-white underline underline-offset-2 cursor-pointer"
                  >
                    {kind === 'salida' ? '→ Entrada' : '→ Salida'}
                  </button>
                </td>
                <td
                  className={`py-2.5 px-3 font-mono tabular-nums text-right font-semibold whitespace-nowrap ${
                    kind === 'salida'
                      ? 'text-red-700 dark:text-red-400'
                      : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {kind === 'salida' ? '-' : '+'}
                  {formatCurrency(m.monto)}
                </td>
                <td className="py-2 px-2 text-right">
                  <button
                    type="button"
                    onClick={() => removeMov(m.id)}
                    aria-label={`Quitar movimiento ${m.descripcion}`}
                    className="p-1.5 text-slate-400 hover:text-red-700 dark:hover:text-red-400 rounded cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <input
        id="mp-pdf-device-input"
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleFile(file);
          e.target.value = '';
        }}
        className="sr-only"
      />

      <section className="bg-white dark:bg-[#0c1936] border border-[#cbd5e1] dark:border-[#1f325c] border-t-2 border-t-[#c9971c] dark:border-t-[#d4a22a] rounded-xl p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1">
            <p className="text-[11px] font-semibold tracking-wider uppercase text-[#9e7310] dark:text-[#d4a22a]">
              Importacion_PDF_MP y Control_Diario
            </p>
            <h1 className="text-2xl font-bold tracking-tight text-[#081b4b] dark:text-white font-display">
              Importar PDF de Mercado Pago
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
              Subí el resumen PDF de Mercado Pago. Primero verás una vista previa de los
              saldos y el listado de salidas para confirmar antes de guardar en la planilla.
            </p>
          </div>

          {!preview && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <label
                htmlFor="mp-pdf-device-input"
                className={`inline-flex items-center justify-center gap-2 px-4 py-2 min-h-[44px] sm:min-h-[40px] text-xs font-semibold text-white bg-[#081b4b] hover:bg-[#0d286b] dark:bg-[#13244a] dark:hover:bg-[#193061] dark:border dark:border-[#d4a22a] rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  isParsing ? 'opacity-60 pointer-events-none' : ''
                }`}
              >
                <Smartphone className="w-4 h-4 text-[#e6b84d]" />
                <span>{isParsing ? 'Leyendo PDF...' : 'Subir PDF desde celular'}</span>
              </label>
              {onOpenDriveTab && (
                <button
                  type="button"
                  onClick={onOpenDriveTab}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] sm:min-h-[40px] text-xs font-medium text-[#081b4b] dark:text-slate-100 bg-white dark:bg-[#122142] border border-slate-300 dark:border-[#283f72] hover:bg-slate-50 dark:hover:bg-[#182c56] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  <HardDrive className="w-3.5 h-3.5 text-[#9e7310] dark:text-[#e6b84d]" />
                  <span>Elegir PDF desde Drive</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleLoadSample}
                className="px-3.5 py-2 min-h-[44px] sm:min-h-[40px] text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#122142] border border-slate-300 dark:border-[#283f72] hover:bg-slate-50 dark:hover:bg-[#182c56] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                Cargar PDF de ejemplo
              </button>
            </div>
          )}
        </div>
      </section>

      {!preview ? (
        <section className="bg-white dark:bg-[#0c1936] border border-[#cbd5e1] dark:border-[#1f325c] rounded-xl p-6 sm:p-8 space-y-5">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={`border-2 border-dashed rounded-xl p-8 sm:p-10 text-center transition-colors cursor-pointer ${
              isDragging
                ? 'border-[#c9971c] dark:border-[#d4a22a] bg-amber-50/40 dark:bg-[#13244a]'
                : 'border-slate-300 dark:border-[#283f72] hover:border-[#c9971c] dark:hover:border-[#d4a22a] bg-[#f4f7fc] dark:bg-[#0f1f42]'
            }`}
          >
            <div className="w-12 h-12 rounded-xl bg-[#fef9ec] dark:bg-[#13244a] border border-[#c9971c] dark:border-[#d4a22a] text-[#9e7310] dark:text-[#e6b84d] flex items-center justify-center mx-auto mb-4">
              <FileUp className="w-6 h-6" />
            </div>
            <h2 className="text-base font-semibold text-[#081b4b] dark:text-white font-sans">
              {isParsing
                ? 'Leyendo archivo PDF...'
                : 'Hacé clic o arrastrá el PDF de Mercado Pago acá'}
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-300 mt-1 max-w-md mx-auto">
              Lectura local en tu navegador. Extrae Saldo Inicial, Entradas, Salidas,
              Saldo Final y detalle de movimientos sin guardar hasta que confirmes.
            </p>
            <div className="mt-5 flex justify-center">
              <label
                htmlFor="mp-pdf-device-input"
                onClick={(e) => e.stopPropagation()}
                className={`inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] text-sm font-semibold text-white bg-[#081b4b] hover:bg-[#0d286b] dark:bg-[#13244a] dark:hover:bg-[#193061] dark:border dark:border-[#d4a22a] rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  isParsing ? 'opacity-60 pointer-events-none' : ''
                }`}
              >
                <Smartphone className="w-4 h-4 text-[#e6b84d]" />
                <span>{isParsing ? 'Leyendo archivo...' : 'Seleccionar PDF del celular o PC'}</span>
              </label>
            </div>
          </div>

          {parseError && (
            <div className="p-3.5 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-700/60 rounded-lg text-sm text-red-700 dark:text-red-300 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{parseError}</span>
            </div>
          )}

          <div className="border-t border-slate-200 dark:border-[#1f325c] pt-4 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setShowPasteBox((v) => !v)}
              className="text-xs font-medium text-[#081b4b] dark:text-[#e6b84d] hover:opacity-80 underline underline-offset-4 cursor-pointer"
            >
              {showPasteBox
                ? 'Ocultar pegado de texto manual'
                : '¿Tu PDF es un resumen especial? Pegar texto del resumen'}
            </button>

            <button
              type="button"
              onClick={onCancelToDaily}
              className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              Volver a Control Diario
            </button>
          </div>

          {showPasteBox && (
            <div className="space-y-3 pt-2">
              <textarea
                rows={6}
                value={pastedText}
                onChange={(e) => setPastedText(e.target.value)}
                placeholder="Pegá acá el texto copiado desde el PDF de Mercado Pago..."
                className="w-full p-3 font-mono text-xs bg-[#f4f7fc] dark:bg-[#09152e] border border-slate-300 dark:border-[#243a6b] rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#c9971c]"
              />
              <button
                type="button"
                onClick={handleParsePastedText}
                className="px-4 py-2 min-h-[40px] text-sm font-medium text-white bg-[#081b4b] hover:bg-[#0d286b] dark:bg-[#13244a] dark:hover:bg-[#193061] dark:border dark:border-[#d4a22a] rounded-lg cursor-pointer"
              >
                Analizar texto y generar vista previa
              </button>
            </div>
          )}
        </section>
      ) : (
        <section className="bg-white dark:bg-[#0c1936] border border-[#cbd5e1] dark:border-[#1f325c] rounded-xl overflow-hidden">
          {/* Cabecera Vista Previa */}
          <div className="p-5 sm:p-6 border-b border-slate-200 dark:border-[#1f325c] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 bg-[#fef9ec] dark:bg-[#13244a] border border-[#c9971c] dark:border-[#d4a22a] text-[#9e7310] dark:text-[#e6b84d] rounded-lg shrink-0">
                <FileText className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Vista previa antes de guardar en Google Sheets
                  <span aria-hidden="true"> · </span>
                  Leídas {preview.pagesExtracted.length} de {preview.totalPages}{' '}
                  {preview.totalPages === 1 ? 'página' : 'páginas'}
                  <span aria-hidden="true"> · </span>
                  {movimientos.length} movimientos detectados
                </p>
                <h2 className="text-lg font-bold text-[#081b4b] dark:text-white font-display">
                  {preview.archivoNombre}
                </h2>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {sourceFile && onBackupPdfToDrive && (
                <button
                  type="button"
                  onClick={() => setShowDriveBackupModal(true)}
                  disabled={isBusy || isBackingUpDrive}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] text-sm font-medium text-slate-800 dark:text-slate-100 bg-white dark:bg-[#122142] border border-slate-300 dark:border-[#283f72] hover:bg-slate-50 dark:hover:bg-[#182c56] rounded-lg cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-4 h-4" />
                  <span>Respaldar PDF en Drive</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setPreview(null);
                  setSourceFile(null);
                }}
                disabled={isBusy}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#122142] border border-slate-300 dark:border-[#283f72] hover:bg-slate-50 dark:hover:bg-[#182c56] rounded-lg cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Subir otro PDF</span>
              </button>

              <button
                type="button"
                onClick={handleConfirm}
                disabled={isBusy || !isValidPlainDate(fechaEdit)}
                className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] text-sm font-medium text-white bg-[#081b4b] hover:bg-[#0d286b] dark:bg-[#13244a] dark:hover:bg-[#193061] dark:border dark:border-[#d4a22a] disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap"
              >
                <Check className="w-4 h-4" />
                <span>
                  {isBusy ? 'Guardando en planilla...' : 'Confirmar y Guardar en Planilla'}
                </span>
              </button>
            </div>
          </div>

          {/* Advertencias si faltó algún dato */}
          {preview.warnings.length > 0 && (
            <div className="px-5 sm:px-6 py-3 bg-amber-50 dark:bg-amber-950/50 border-b border-amber-200 dark:border-amber-700/50 space-y-1">
              {preview.warnings.map((w, i) => (
                <p
                  key={i}
                  className="text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2"
                >
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{w}</span>
                </p>
              ))}
            </div>
          )}

          {/* Datos Detectados (verificables antes de confirmar) */}
          <div className="p-5 sm:p-6 border-b border-slate-200 dark:border-[#1f325c] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Fecha (YYYY-MM-DD)
              </label>
              <input
                type="text"
                value={fechaEdit}
                onChange={(e) => setFechaEdit(e.target.value)}
                className="w-full px-3 py-2 min-h-[40px] font-mono tabular-nums text-sm bg-[#f4f7fc] dark:bg-[#09152e] border border-slate-300 dark:border-[#243a6b] rounded-lg text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#c9971c]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Saldo Inicial MP ($)
              </label>
              <input
                type="number"
                step="0.01"
                value={saldoIniEdit}
                onChange={(e) => setSaldoIniEdit(e.target.value)}
                className="w-full px-3 py-2 min-h-[40px] font-mono tabular-nums text-sm bg-[#f4f7fc] dark:bg-[#09152e] border border-slate-300 dark:border-[#243a6b] rounded-lg text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#c9971c]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Entradas / Ventas ($)
              </label>
              <input
                type="number"
                step="0.01"
                value={entradasEdit}
                onChange={(e) => setEntradasEdit(e.target.value)}
                className="w-full px-3 py-2 min-h-[40px] font-mono tabular-nums text-sm bg-[#f4f7fc] dark:bg-[#09152e] border border-slate-300 dark:border-[#243a6b] rounded-lg text-emerald-700 dark:text-emerald-400 font-semibold focus:outline-none focus:ring-2 focus:ring-[#c9971c]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Salidas / Egresos ($)
              </label>
              <input
                type="number"
                step="0.01"
                value={salidasEdit}
                onChange={(e) => setSalidasEdit(e.target.value)}
                className="w-full px-3 py-2 min-h-[40px] font-mono tabular-nums text-sm bg-[#f4f7fc] dark:bg-[#09152e] border border-slate-300 dark:border-[#243a6b] rounded-lg text-red-700 dark:text-red-400 font-semibold focus:outline-none focus:ring-2 focus:ring-[#c9971c]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Saldo Final MP ($)
              </label>
              <input
                type="number"
                step="0.01"
                value={saldoFinEdit}
                onChange={(e) => setSaldoFinEdit(e.target.value)}
                className="w-full px-3 py-2 min-h-[40px] font-mono tabular-nums text-sm bg-[#f4f7fc] dark:bg-[#0e1d3d] border border-[#c9971c]/60 dark:border-[#d4a22a] rounded-lg text-slate-900 dark:text-white font-bold focus:outline-none focus:ring-2 focus:ring-[#c9971c]"
              />
            </div>
          </div>

          {/* Listado de Movimientos separados en Entradas y Salidas */}
          <div className="p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Movimientos Detectados (Separados por Entradas y Salidas)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Si algún movimiento quedó mal clasificado en el PDF, podés pasarlo a la
                  otra columna y recalcular los totales antes de guardar.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => recalcFromMovements(movimientos)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-[#122142] border border-slate-200 dark:border-[#283f72] hover:bg-slate-200 dark:hover:bg-[#182c56] rounded-lg cursor-pointer whitespace-nowrap"
                >
                  Recalcular totales desde tabla
                </button>

                <div className="flex items-center gap-1 p-0.5 bg-[#f1f5fb] dark:bg-[#09152e] border border-slate-200 dark:border-[#1f325c] rounded-lg">
                  <button
                    type="button"
                    onClick={() => setListFilter('separadas')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                      listFilter === 'separadas'
                        ? 'bg-white dark:bg-[#13244a] text-[#081b4b] dark:text-white border border-[#c9971c] dark:border-[#d4a22a]'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-transparent'
                    }`}
                  >
                    Separadas ({movimientos.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setListFilter('salidas')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                      listFilter === 'salidas'
                        ? 'bg-white dark:bg-[#13244a] text-[#081b4b] dark:text-white border border-[#c9971c] dark:border-[#d4a22a]'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-transparent'
                    }`}
                  >
                    Salidas ({salidasList.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setListFilter('entradas')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                      listFilter === 'entradas'
                        ? 'bg-white dark:bg-[#13244a] text-[#081b4b] dark:text-white border border-[#c9971c] dark:border-[#d4a22a]'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-transparent'
                    }`}
                  >
                    Entradas ({entradasList.length})
                  </button>
                </div>
              </div>
            </div>

            {listFilter === 'separadas' && (
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-[#1f325c]">
                    <span className="text-sm font-semibold text-red-700 dark:text-red-400">
                      Salidas / Egresos ({salidasList.length})
                    </span>
                    <span className="font-mono tabular-nums text-sm font-bold text-red-700 dark:text-red-400">
                      -{formatCurrency(sumSalidasTabla)}
                    </span>
                  </div>
                  {renderMovementTable(
                    salidasList,
                    'No se detectaron salidas en este PDF.',
                    'salida'
                  )}
                </div>

                <div className="space-y-2.5">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-[#1f325c]">
                    <span className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">
                      Entradas / Ingresos ({entradasList.length})
                    </span>
                    <span className="font-mono tabular-nums text-sm font-bold text-emerald-700 dark:text-emerald-400">
                      +{formatCurrency(sumEntradasTabla)}
                    </span>
                  </div>
                  {renderMovementTable(
                    entradasList,
                    'No se detectaron entradas en este PDF.',
                    'entrada'
                  )}
                </div>
              </div>
            )}

            {listFilter === 'salidas' && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-[#1f325c]">
                  <span className="text-sm font-semibold text-red-700 dark:text-red-400">
                    Salidas / Egresos ({salidasList.length})
                  </span>
                  <span className="font-mono tabular-nums text-sm font-bold text-red-700 dark:text-red-400">
                    -{formatCurrency(sumSalidasTabla)}
                  </span>
                </div>
                {renderMovementTable(
                  salidasList,
                  'No se detectaron salidas en este PDF.',
                  'salida'
                )}
              </div>
            )}

            {listFilter === 'entradas' && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-[#1f325c]">
                  <span className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">
                    Entradas / Ingresos ({entradasList.length})
                  </span>
                  <span className="font-mono tabular-nums text-sm font-bold text-emerald-700 dark:text-emerald-400">
                    +{formatCurrency(sumEntradasTabla)}
                  </span>
                </div>
                {renderMovementTable(
                  entradasList,
                  'No se detectaron entradas en este PDF.',
                  'entrada'
                )}
              </div>
            )}

            <div className="border-t border-slate-200 dark:border-[#1f325c] pt-3">
              <button
                type="button"
                onClick={() => setShowRawPages((v) => !v)}
                className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white underline underline-offset-4 cursor-pointer"
              >
                {showRawPages
                  ? 'Ocultar texto extraído por página'
                  : `Ver texto extraído por página (${preview.pagesExtracted.length} ${
                      preview.pagesExtracted.length === 1 ? 'página' : 'páginas'
                    })`}
              </button>

              {showRawPages && (
                <div className="mt-3 space-y-3 max-h-80 overflow-y-auto bg-slate-950 text-slate-100 border border-slate-800 rounded-lg p-4 font-mono text-xs">
                  {preview.pagesExtracted.map((p) => (
                    <div key={p.pageNumber} className="space-y-1">
                      <div className="text-[#e6b84d] font-semibold">
                        Página {p.pageNumber} ({p.lines.length} líneas)
                      </div>
                      <pre className="whitespace-pre-wrap text-slate-200 leading-relaxed">
                        {p.lines.length > 0
                          ? p.lines.join('\n')
                          : '(Sin texto seleccionable en esta página)'}
                      </pre>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {showDriveBackupModal && sourceFile && onBackupPdfToDrive && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-pdf-drive-backup"
          className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-black/70 flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-[#0c1936] border border-slate-200 dark:border-[#243a6b] border-t-2 border-t-[#c9971c] dark:border-t-[#d4a22a] rounded-xl max-w-md w-full p-6 space-y-5">
            <div>
              <h3
                id="modal-pdf-drive-backup"
                className="text-lg font-bold text-[#081b4b] dark:text-white font-display"
              >
                Respaldar PDF en Google Drive
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
                ¿Confirmás subir una copia de{' '}
                <strong className="font-mono text-slate-900 dark:text-white">
                  {sourceFile.name}
                </strong>{' '}
                a la carpeta{' '}
                <strong className="text-slate-900 dark:text-white">
                  {DRIVE_BACKUP_FOLDER_NAME}
                </strong>{' '}
                en tu Google Drive?
              </p>
            </div>
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowDriveBackupModal(false)}
                disabled={isBackingUpDrive}
                className="px-4 py-2 min-h-[40px] text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#122142] border border-slate-300 dark:border-[#283f72] hover:bg-slate-50 dark:hover:bg-[#182c56] rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={async () => {
                  setIsBackingUpDrive(true);
                  try {
                    await onBackupPdfToDrive(sourceFile);
                    setShowDriveBackupModal(false);
                  } finally {
                    setIsBackingUpDrive(false);
                  }
                }}
                disabled={isBackingUpDrive}
                className="px-4 py-2 min-h-[40px] text-sm font-medium text-white bg-[#081b4b] hover:bg-[#0d286b] dark:bg-[#13244a] dark:hover:bg-[#193061] dark:border dark:border-[#d4a22a] disabled:opacity-50 rounded-lg cursor-pointer"
              >
                {isBackingUpDrive ? 'Subiendo...' : 'Confirmar y Respaldar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
