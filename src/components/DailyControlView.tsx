import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  FileUp,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import type { BridgeConfig, DailyControlState, ExpenseItem } from '../types/treasury';
import {
  calculateTreasury,
  formatCurrency,
  formatPlain2,
  getCurrentTimeHHMM,
  getNextPlainDate,
  isValidPlainDate,
  parseDecimalInput,
  round2,
} from '../utils/format';
import { GoogleSignInButton } from './GoogleSignInButton';

interface DailyControlViewProps {
  daily: DailyControlState;
  source: BridgeConfig['mode'];
  mode: BridgeConfig['mode'];
  needsDriveAuth: boolean;
  isLoggingInDrive: boolean;
  isBusy: boolean;
  alreadyClosedForDate: boolean;
  canStartNewDay?: boolean;
  onGoogleSignIn: () => Promise<void>;
  onSaveCash: (updated: DailyControlState) => Promise<void>;
  onSaveClosure: (stateToClose: DailyControlState) => Promise<void>;
  onStartNewDay: (newDate: string, stateBeforeCarry: DailyControlState) => Promise<void>;
  onGoToPdfImport: () => void;
}

export function DailyControlView({
  daily,
  source,
  mode,
  needsDriveAuth,
  isLoggingInDrive,
  isBusy,
  alreadyClosedForDate,
  canStartNewDay = true,
  onGoogleSignIn,
  onSaveCash,
  onSaveClosure,
  onStartNewDay,
  onGoToPdfImport,
}: DailyControlViewProps) {
  const [fechaInput, setFechaInput] = useState(daily.fecha);
  const [efInicialInput, setEfInicialInput] = useState(formatPlain2(daily.efectivoInicial));
  const [ventasEfInput, setVentasEfInput] = useState(formatPlain2(daily.ventasEfectivo));
  const [efRealInput, setEfRealInput] = useState(
    daily.efectivoReal !== null ? formatPlain2(daily.efectivoReal) : ''
  );
  const [gastos, setGastos] = useState<ExpenseItem[]>(daily.gastosEfectivo);
  const [hasUnsavedCash, setHasUnsavedCash] = useState(false);

  // Formulario rápido de gastos en efectivo
  const [comercio, setComercio] = useState('');
  const [concepto, setConcepto] = useState('');
  const [montoGasto, setMontoGasto] = useState('');
  const [gastoError, setGastoError] = useState<string | null>(null);

  // Filtro visual en lista de movimientos MP
  const [mpFilter, setMpFilter] = useState<'separadas' | 'salidas' | 'entradas'>('separadas');

  // Modales de confirmación para Cierre y Nuevo Día
  const [showCloseModal, setShowCloseModal] = useState(false);
  const [showNewDayModal, setShowNewDayModal] = useState(false);
  const [nextDateInput, setNextDateInput] = useState(getNextPlainDate(daily.fecha));

  useEffect(() => {
    setFechaInput(daily.fecha);
    setEfInicialInput(formatPlain2(daily.efectivoInicial));
    setVentasEfInput(formatPlain2(daily.ventasEfectivo));
    setEfRealInput(daily.efectivoReal !== null ? formatPlain2(daily.efectivoReal) : '');
    setGastos(daily.gastosEfectivo);
    setNextDateInput(getNextPlainDate(daily.fecha));
    setHasUnsavedCash(false);
  }, [daily]);

  const draftState: DailyControlState = {
    ...daily,
    fecha: isValidPlainDate(fechaInput) ? fechaInput : daily.fecha,
    efectivoInicial: parseDecimalInput(efInicialInput),
    ventasEfectivo: parseDecimalInput(ventasEfInput),
    efectivoReal: efRealInput.trim() === '' ? null : parseDecimalInput(efRealInput),
    gastosEfectivo: gastos,
  };

  const calc = calculateTreasury(draftState);

  const handleSaveCashClick = async () => {
    await onSaveCash(draftState);
    setHasUnsavedCash(false);
  };

  const handleAddExpense = async (e: FormEvent) => {
    e.preventDefault();
    setGastoError(null);
    if (gastos.length >= 100) {
      setGastoError('Se alcanzó el máximo de 100 gastos en efectivo por jornada.');
      return;
    }
    const cleanComercio = comercio.trim();
    const parsedMonto = parseDecimalInput(montoGasto);

    if (!cleanComercio) {
      setGastoError('Ingresá el nombre del comercio o proveedor.');
      return;
    }
    if (parsedMonto <= 0) {
      setGastoError('El monto del gasto debe ser mayor a 0.');
      return;
    }

    const newItem: ExpenseItem = {
      id: `g-${Date.now().toString(36)}`,
      comercio: cleanComercio,
      concepto: concepto.trim(),
      monto: round2(parsedMonto),
      hora: getCurrentTimeHHMM(),
    };

    const nextGastos = [newItem, ...gastos];
    setGastos(nextGastos);
    setComercio('');
    setConcepto('');
    setMontoGasto('');

    await onSaveCash({
      ...draftState,
      gastosEfectivo: nextGastos,
    });
    setHasUnsavedCash(false);
  };

  const handleDeleteExpense = async (id: string) => {
    const nextGastos = gastos.filter((item) => item.id !== id);
    setGastos(nextGastos);
    await onSaveCash({
      ...draftState,
      gastosEfectivo: nextGastos,
    });
    setHasUnsavedCash(false);
  };

  const handleConfirmClosure = async () => {
    await onSaveClosure(draftState);
    setShowCloseModal(false);
  };

  const handleConfirmNewDay = async () => {
    if (!isValidPlainDate(nextDateInput)) return;
    await onStartNewDay(nextDateInput, draftState);
    setShowNewDayModal(false);
  };

  const mpSalidas = daily.mp.movimientos.filter((m) => m.tipo === 'salida');
  const mpEntradas = daily.mp.movimientos.filter((m) => m.tipo === 'entrada');

  const ingresosTotales = round2(draftState.ventasEfectivo + draftState.mp.entradas);
  const egresosTotales = round2(calc.totalGastos + draftState.mp.salidas);
  const balanceNeto = round2(ingresosTotales - egresosTotales);
  const saldoInicialConsolidado = round2(
    draftState.efectivoInicial + draftState.mp.saldoInicial
  );

  const statusTone =
    calc.estado === 'Cuadrado OK'
      ? 'text-emerald-800 bg-emerald-50 border-emerald-200 dark:text-emerald-300 dark:bg-emerald-950/60 dark:border-emerald-700/60'
      : calc.estado === 'Faltante'
      ? 'text-red-800 bg-red-50 border-red-200 dark:text-red-300 dark:bg-red-950/60 dark:border-red-700/60'
      : calc.estado === 'Sobrante'
      ? 'text-amber-800 bg-amber-50 border-amber-200 dark:text-amber-300 dark:bg-amber-950/60 dark:border-amber-700/60'
      : 'text-amber-900 bg-amber-50 border-amber-200 dark:text-amber-300 dark:bg-[#2a2112] dark:border-amber-600/40';

  const StatusIcon =
    calc.estado === 'Cuadrado OK'
      ? CheckCircle2
      : calc.estado === 'Faltante'
      ? AlertTriangle
      : calc.estado === 'Sobrante'
      ? TrendingUp
      : Clock;

  return (
    <div className="space-y-6">
      {(mode === 'local' || (mode === 'drive_sheets' && needsDriveAuth)) && (
        <section className="bg-white dark:bg-[#0c1936] border border-[#cbd5e1] dark:border-[#1f325c] border-t-2 border-t-[#c9971c] dark:border-t-[#d4a22a] rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-sm font-bold text-[#081b4b] dark:text-white font-sans">
              {mode === 'drive_sheets'
                ? 'Reactivá tu sesión de Google Drive para sincronizar con tu planilla'
                : 'Creá automáticamente tu carpeta y hoja en Google Drive'}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {mode === 'drive_sheets'
                ? 'Tu hoja Control_Movimientos_Internos ya está vinculada. Iniciá sesión para leer y guardar cambios en vivo.'
                : 'Iniciá sesión con tu cuenta de Google y la aplicación creará automáticamente la carpeta y planilla Control_Movimientos_Internos con tus 3 pestañas listas.'}
            </p>
          </div>
          <div className="shrink-0">
            <GoogleSignInButton
              onClick={() => void onGoogleSignIn()}
              disabled={isLoggingInDrive || isBusy}
            />
          </div>
        </section>
      )}

      {/* Cabecera operativa de la jornada */}
      <section className="bg-white dark:bg-[#0c1936] border border-[#cbd5e1] dark:border-[#1f325c] border-t-2 border-t-[#c9971c] dark:border-t-[#d4a22a] rounded-xl p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>Planilla Control_Movimientos_Internos</span>
              <span aria-hidden="true">·</span>
              <span>
                {source === 'drive_sheets'
                  ? 'Conectado a Google Drive + Sheets'
                  : source === 'sheets'
                  ? 'Conectado a Google Sheets'
                  : 'Modo Local de Prueba'}
              </span>
              {daily.ultimaActualizacion && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Actualizado {daily.ultimaActualizacion}</span>
                </>
              )}
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-[#081b4b] dark:text-white font-display">
              Control Diario de Caja
            </h1>
          </div>

          <div className="flex flex-wrap items-end gap-3 sm:gap-4">
            <div>
              <label
                htmlFor="fecha-jornada"
                className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
              >
                Fecha (YYYY-MM-DD)
              </label>
              <div className="relative">
                <Calendar className="w-4 h-4 text-[#9e7310] dark:text-[#d4a22a] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="fecha-jornada"
                  type="text"
                  value={fechaInput}
                  onChange={(e) => {
                    setFechaInput(e.target.value);
                    setHasUnsavedCash(true);
                  }}
                  placeholder="YYYY-MM-DD"
                  className="pl-9 pr-3 py-2 min-h-[42px] w-40 font-mono tabular-nums text-sm bg-[#f4f7fc] dark:bg-[#09152e] border border-slate-300 dark:border-[#243a6b] rounded-lg text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#c9971c] focus:bg-white dark:focus:bg-[#0e1d3d]"
                />
              </div>
              {!isValidPlainDate(fechaInput) && (
                <p className="text-xs text-red-600 dark:text-red-400 mt-1">
                  Usá formato YYYY-MM-DD
                </p>
              )}
            </div>

            <div className="px-4 py-2 bg-[#f8fafc] dark:bg-[#0e1d3d] border border-[#c9971c]/70 dark:border-[#d4a22a] rounded-lg">
              <div className="text-[10px] font-semibold tracking-wider uppercase text-[#9e7310] dark:text-[#d4a22a]">
                Total Caja Consolidada
              </div>
              <div className="text-xl font-bold font-mono tabular-nums text-[#081b4b] dark:text-white">
                {formatCurrency(calc.totalConsolidado)}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setShowCloseModal(true)}
                disabled={isBusy}
                className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] text-sm font-medium text-white bg-[#081b4b] hover:bg-[#0d286b] dark:bg-[#13244a] dark:hover:bg-[#193061] dark:border dark:border-[#d4a22a] disabled:opacity-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <Save className="w-4 h-4 text-[#e6b84d]" />
                <span>Guardar Cierre</span>
              </button>

              {canStartNewDay && (
                <button
                  type="button"
                  onClick={() => {
                    setNextDateInput(getNextPlainDate(draftState.fecha));
                    setShowNewDayModal(true);
                  }}
                  disabled={isBusy}
                  className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] text-sm font-medium text-slate-800 dark:text-slate-100 bg-white dark:bg-[#122142] border border-slate-300 dark:border-[#283f72] hover:bg-slate-50 dark:hover:bg-[#182c56] disabled:opacity-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>Nuevo Día</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Apartado: Balance de la Jornada */}
      <section
        aria-labelledby="balance-jornada-heading"
        className="bg-white dark:bg-[#0c1936] border border-[#cbd5e1] dark:border-[#1f325c] rounded-xl overflow-hidden"
      >
        <div className="px-5 sm:px-6 py-3.5 border-b border-slate-200 dark:border-[#1f325c] flex flex-wrap items-center justify-between gap-2">
          <h2
            id="balance-jornada-heading"
            className="text-base font-bold text-[#081b4b] dark:text-white font-display"
          >
            Balance de la Jornada ({draftState.fecha})
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-300 font-mono tabular-nums">
            Saldo Inicial Consolidado: {formatCurrency(saldoInicialConsolidado)}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-[#1f325c]">
          <div className="p-4 sm:p-5 space-y-1">
            <div className="text-xs text-slate-500 dark:text-slate-300">
              Ingresos Totales del Día
            </div>
            <div className="text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
              +{formatCurrency(ingresosTotales)}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              Ef: {formatCurrency(draftState.ventasEfectivo)} · MP:{' '}
              {formatCurrency(draftState.mp.entradas)}
            </div>
          </div>

          <div className="p-4 sm:p-5 space-y-1">
            <div className="text-xs text-slate-500 dark:text-slate-300">
              Egresos Totales del Día
            </div>
            <div className="text-lg font-bold font-mono tabular-nums text-red-700 dark:text-red-400">
              -{formatCurrency(egresosTotales)}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              Ef: {formatCurrency(calc.totalGastos)} · MP:{' '}
              {formatCurrency(draftState.mp.salidas)}
            </div>
          </div>

          <div className="p-4 sm:p-5 space-y-1">
            <div className="text-xs text-slate-500 dark:text-slate-300">
              Resultado Neto (Ingresos - Egresos)
            </div>
            <div
              className={`text-lg font-bold font-mono tabular-nums ${
                balanceNeto > 0
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : balanceNeto < 0
                  ? 'text-red-700 dark:text-red-400'
                  : 'text-slate-900 dark:text-white'
              }`}
            >
              {balanceNeto > 0 ? `+${formatCurrency(balanceNeto)}` : formatCurrency(balanceNeto)}
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-300 font-medium">
              {balanceNeto > 0
                ? 'Resultado positivo (Superávit)'
                : balanceNeto < 0
                ? 'Resultado negativo (Déficit)'
                : 'Sin variación neta'}
            </div>
          </div>

          <div className="p-4 sm:p-5 space-y-1 bg-[#f8fafc] dark:bg-[#0e1d3d]">
            <div className="text-xs font-semibold text-[#9e7310] dark:text-[#d4a22a]">
              Disponibilidad Total al Cierre
            </div>
            <div className="text-lg font-bold font-mono tabular-nums text-[#081b4b] dark:text-white">
              {formatCurrency(calc.totalConsolidado)}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-300 font-mono tabular-nums">
              Ef: {formatCurrency(calc.efectivoDisponible)} ({calc.estado}) · MP:{' '}
              {formatCurrency(draftState.mp.saldoFinal)}
            </div>
          </div>
        </div>
      </section>

      {/* Grid principal: Efectivo (izquierda, 7 cols) + Mercado Pago PDF (derecha, 5 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* CANAL EFECTIVO */}
        <section className="lg:col-span-7 bg-white dark:bg-[#0c1936] border border-[#cbd5e1] dark:border-[#1f325c] rounded-xl overflow-hidden">
          <div className="p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-200 dark:border-[#1f325c]">
            <div>
              <p className="text-[11px] font-semibold tracking-wider uppercase text-[#9e7310] dark:text-[#d4a22a]">
                Único canal de carga manual
              </p>
              <h2 className="text-lg font-bold text-[#081b4b] dark:text-white font-display">
                Canal Efectivo
              </h2>
            </div>

            <button
              type="button"
              onClick={handleSaveCashClick}
              disabled={isBusy}
              className={`inline-flex items-center justify-center gap-2 px-4 py-2 min-h-[40px] text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                hasUnsavedCash
                  ? 'bg-[#081b4b] hover:bg-[#0d286b] text-white dark:bg-[#13244a] dark:hover:bg-[#193061] dark:border dark:border-[#d4a22a]'
                  : 'bg-[#f4f7fc] text-slate-700 border border-slate-200 hover:bg-slate-100 dark:bg-[#122142] dark:text-slate-200 dark:border-[#283f72] dark:hover:bg-[#182c56]'
              }`}
            >
              <Save className="w-4 h-4" />
              <span>{hasUnsavedCash ? 'Guardar Cambios Efectivo' : 'Efectivo Guardado'}</span>
            </button>
          </div>

          {/* Métricas e Inputs de Efectivo */}
          <div className="p-5 sm:p-6 grid grid-cols-1 sm:grid-cols-2 gap-4 border-b border-slate-200 dark:border-[#1f325c]">
            <div>
              <label
                htmlFor="ef-inicial"
                className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
              >
                Saldo Inicial Efectivo ($)
              </label>
              <input
                id="ef-inicial"
                type="number"
                step="0.01"
                min="0"
                value={efInicialInput}
                onChange={(e) => {
                  setEfInicialInput(e.target.value);
                  setHasUnsavedCash(true);
                }}
                className="w-full px-3 py-2.5 min-h-[44px] font-mono tabular-nums text-base bg-[#f4f7fc] dark:bg-[#09152e] border border-slate-300 dark:border-[#243a6b] rounded-lg text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#c9971c]"
              />
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Precargado del cierre anterior, editable si ajustás caja.
              </p>
            </div>

            <div>
              <label
                htmlFor="ef-ventas"
                className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
              >
                Ventas en Efectivo del Día ($)
              </label>
              <input
                id="ef-ventas"
                type="number"
                step="0.01"
                min="0"
                value={ventasEfInput}
                onChange={(e) => {
                  setVentasEfInput(e.target.value);
                  setHasUnsavedCash(true);
                }}
                className="w-full px-3 py-2.5 min-h-[44px] font-mono tabular-nums text-base bg-white dark:bg-[#09152e] border border-slate-300 dark:border-[#243a6b] rounded-lg text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#c9971c]"
              />
            </div>

            <div>
              <label
                htmlFor="ef-real"
                className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
              >
                Dinero Real / Arqueo Físico ($)
              </label>
              <input
                id="ef-real"
                type="number"
                step="0.01"
                min="0"
                value={efRealInput}
                onChange={(e) => {
                  setEfRealInput(e.target.value);
                  setHasUnsavedCash(true);
                }}
                placeholder="Ingresar efectivo contado..."
                className="w-full px-3 py-2.5 min-h-[44px] font-mono tabular-nums text-base bg-white dark:bg-[#09152e] border border-slate-300 dark:border-[#243a6b] rounded-lg text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#c9971c]"
              />
            </div>

            <div className="bg-[#f4f7fc] dark:bg-[#09152e] border border-slate-200 dark:border-[#243a6b] rounded-lg p-3 flex flex-col justify-between">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-300 gap-2">
                <span>Cierre Teórico (Ini + Vtas - Gastos)</span>
                <span className="font-mono tabular-nums font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap">
                  Gastos: {formatCurrency(calc.totalGastos)}
                </span>
              </div>
              <div className="text-xl font-bold font-mono tabular-nums text-[#081b4b] dark:text-white mt-1">
                {formatCurrency(calc.cierreTeorico)}
              </div>
            </div>
          </div>

          {/* Barra de Resultado de Arqueo en Vivo */}
          <div className="px-5 sm:px-6 py-4 bg-[#f4f7fc] dark:bg-[#09152e] border-b border-slate-200 dark:border-[#1f325c] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold ${statusTone}`}
              >
                <StatusIcon className="w-4 h-4" />
                <span>{calc.estado}</span>
              </span>
              <span className="text-xs text-slate-600 dark:text-slate-300">
                {calc.estado === 'Pendiente'
                  ? 'Ingresá el Dinero Real contado para calcular el desvío.'
                  : 'Diferencia (Dinero Real - Cierre Teórico)'}
              </span>
            </div>

            <div className="text-right">
              <span className="text-xs text-slate-500 dark:text-slate-400 mr-2">Desvío:</span>
              <span
                className={`font-mono tabular-nums text-base font-bold ${
                  calc.estado === 'Faltante'
                    ? 'text-red-700 dark:text-red-400'
                    : calc.estado === 'Sobrante'
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-slate-900 dark:text-white'
                }`}
              >
                {calc.estado === 'Pendiente' ? '—' : formatCurrency(calc.desvio)}
              </span>
            </div>
          </div>

          {/* Carga rápida de Gastos en Efectivo */}
          <div className="p-5 sm:p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#081b4b] dark:text-white">
                Gastos en Efectivo ({gastos.length})
              </h3>
              <span className="text-sm font-mono tabular-nums font-semibold text-[#081b4b] dark:text-white">
                Total: {formatCurrency(calc.totalGastos)}
              </span>
            </div>

            <form
              onSubmit={handleAddExpense}
              className="grid grid-cols-1 sm:grid-cols-12 gap-2.5"
            >
              <div className="sm:col-span-4">
                <input
                  type="text"
                  value={comercio}
                  onChange={(e) => setComercio(e.target.value)}
                  placeholder="Comercio *"
                  aria-label="Comercio del gasto"
                  className="w-full px-3 py-2 min-h-[42px] text-sm bg-white dark:bg-[#09152e] border border-slate-300 dark:border-[#243a6b] rounded-lg text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#c9971c]"
                />
              </div>
              <div className="sm:col-span-4">
                <input
                  type="text"
                  value={concepto}
                  onChange={(e) => setConcepto(e.target.value)}
                  placeholder="Concepto (opcional)"
                  aria-label="Concepto opcional del gasto"
                  className="w-full px-3 py-2 min-h-[42px] text-sm bg-white dark:bg-[#09152e] border border-slate-300 dark:border-[#243a6b] rounded-lg text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#c9971c]"
                />
              </div>
              <div className="sm:col-span-2">
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={montoGasto}
                  onChange={(e) => setMontoGasto(e.target.value)}
                  placeholder="Monto $"
                  aria-label="Monto del gasto"
                  className="w-full px-3 py-2 min-h-[42px] font-mono tabular-nums text-sm bg-white dark:bg-[#09152e] border border-slate-300 dark:border-[#243a6b] rounded-lg text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#c9971c]"
                />
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  disabled={isBusy}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[42px] text-sm font-medium text-white bg-[#081b4b] hover:bg-[#0d286b] dark:bg-[#13244a] dark:hover:bg-[#193061] dark:border dark:border-[#d4a22a] disabled:opacity-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  <span>Agregar</span>
                </button>
              </div>
            </form>

            {gastoError && (
              <p className="text-xs text-red-700 dark:text-red-400 font-medium">{gastoError}</p>
            )}

            {gastos.length === 0 ? (
              <div className="py-8 text-center border border-dashed border-slate-200 dark:border-[#243a6b] rounded-lg bg-[#f8fafc] dark:bg-[#09152e]/60">
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  No hay gastos en efectivo registrados en esta jornada.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 dark:border-[#1f325c] rounded-lg">
                <table className="w-full text-sm text-left">
                  <thead className="bg-[#f4f7fc] dark:bg-[#102045] text-xs text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-[#1f325c]">
                    <tr>
                      <th className="py-2.5 px-3 font-medium">Comercio</th>
                      <th className="py-2.5 px-3 font-medium">Concepto</th>
                      <th className="py-2.5 px-3 font-medium">Hora</th>
                      <th className="py-2.5 px-3 font-medium text-right">Monto</th>
                      <th className="py-2.5 px-2 w-10" aria-label="Quitar" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#1a2b52]">
                    {gastos.map((g) => (
                      <tr
                        key={g.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-[#112246]/70 transition-colors"
                      >
                        <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-white">
                          {g.comercio}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                          {g.concepto || '—'}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
                          {g.hora || '—'}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-right font-medium text-slate-900 dark:text-white">
                          {formatCurrency(g.monto)}
                        </td>
                        <td className="py-2 px-2 text-right">
                          <button
                            type="button"
                            onClick={() => handleDeleteExpense(g.id)}
                            disabled={isBusy}
                            title="Eliminar gasto"
                            aria-label={`Eliminar gasto de ${g.comercio}`}
                            className="p-1.5 text-slate-400 hover:text-red-700 dark:hover:text-red-400 rounded transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>

        {/* CANAL MERCADO PAGO (100% DESDE PDF) */}
        <section className="lg:col-span-5 bg-white dark:bg-[#0c1936] border border-[#cbd5e1] dark:border-[#1f325c] rounded-xl overflow-hidden">
          <div className="p-5 sm:p-6 border-b border-slate-200 dark:border-[#1f325c] flex items-start justify-between gap-4">
            <div>
              <p className="text-[11px] font-semibold tracking-wider uppercase text-[#9e7310] dark:text-[#d4a22a]">
                100% automático desde resumen PDF
              </p>
              <h2 className="text-lg font-bold text-[#081b4b] dark:text-white font-display">
                Canal Mercado Pago
              </h2>
            </div>

            <button
              type="button"
              onClick={onGoToPdfImport}
              className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[40px] text-sm font-medium text-white bg-[#081b4b] hover:bg-[#0d286b] dark:bg-[#13244a] dark:hover:bg-[#193061] dark:border dark:border-[#d4a22a] rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <FileUp className="w-4 h-4 text-[#e6b84d]" />
              <span>Subir PDF</span>
            </button>
          </div>

          <div className="p-5 sm:p-6 space-y-5">
            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 bg-[#f4f7fc] dark:bg-[#09152e] border border-slate-200 dark:border-[#243a6b] rounded-lg">
                <div className="text-xs text-slate-500 dark:text-slate-300">Saldo Inicial MP</div>
                <div className="text-base font-bold font-mono tabular-nums text-[#081b4b] dark:text-white mt-0.5">
                  {formatCurrency(daily.mp.saldoInicial)}
                </div>
              </div>
              <div className="p-3 bg-[#f4f7fc] dark:bg-[#09152e] border border-slate-200 dark:border-[#243a6b] rounded-lg">
                <div className="text-xs text-slate-500 dark:text-slate-300">Saldo Final MP</div>
                <div className="text-base font-bold font-mono tabular-nums text-[#081b4b] dark:text-white mt-0.5">
                  {formatCurrency(daily.mp.saldoFinal)}
                </div>
              </div>
              <div className="p-3 bg-[#f4f7fc] dark:bg-[#09152e] border border-slate-200 dark:border-[#243a6b] rounded-lg">
                <div className="text-xs text-slate-500 dark:text-slate-300">Entradas / Ventas</div>
                <div className="text-base font-semibold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5">
                  {formatCurrency(daily.mp.entradas)}
                </div>
              </div>
              <div className="p-3 bg-[#f4f7fc] dark:bg-[#09152e] border border-slate-200 dark:border-[#243a6b] rounded-lg">
                <div className="text-xs text-slate-500 dark:text-slate-300">Salidas / Egresos</div>
                <div className="text-base font-semibold font-mono tabular-nums text-red-700 dark:text-red-400 mt-0.5">
                  {formatCurrency(daily.mp.salidas)}
                </div>
              </div>
            </div>

            <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2">
              <span>
                Archivo:{' '}
                <strong className="font-medium text-slate-700 dark:text-slate-200">
                  {daily.mp.archivoNombre || 'Ningún PDF importado aún'}
                </strong>
              </span>
              {daily.mp.importadoEn && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Importado {daily.mp.importadoEn}</span>
                </>
              )}
            </div>

            <div className="border-t border-slate-200 dark:border-[#1f325c] pt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#081b4b] dark:text-white">
                  Movimientos del PDF
                </h3>
                <div className="flex items-center gap-1 p-0.5 bg-[#f1f5fb] dark:bg-[#09152e] border border-slate-200 dark:border-[#1f325c] rounded-lg">
                  <button
                    type="button"
                    onClick={() => setMpFilter('separadas')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      mpFilter === 'separadas'
                        ? 'bg-white dark:bg-[#13244a] text-[#081b4b] dark:text-white border border-[#c9971c] dark:border-[#d4a22a]'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-transparent'
                    }`}
                  >
                    Separadas
                  </button>
                  <button
                    type="button"
                    onClick={() => setMpFilter('salidas')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      mpFilter === 'salidas'
                        ? 'bg-white dark:bg-[#13244a] text-[#081b4b] dark:text-white border border-[#c9971c] dark:border-[#d4a22a]'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-transparent'
                    }`}
                  >
                    Salidas ({mpSalidas.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setMpFilter('entradas')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      mpFilter === 'entradas'
                        ? 'bg-white dark:bg-[#13244a] text-[#081b4b] dark:text-white border border-[#c9971c] dark:border-[#d4a22a]'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-transparent'
                    }`}
                  >
                    Entradas ({mpEntradas.length})
                  </button>
                </div>
              </div>

              {daily.mp.movimientos.length === 0 ? (
                <div className="py-6 px-4 text-center border border-dashed border-slate-200 dark:border-[#243a6b] bg-[#f8fafc] dark:bg-[#09152e]/60 rounded-lg space-y-2">
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    Subí el PDF de Mercado Pago para ver la vista previa de saldos,
                    entradas y salidas.
                  </p>
                  <button
                    type="button"
                    onClick={onGoToPdfImport}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#081b4b] dark:text-[#e6b84d] underline underline-offset-4 hover:opacity-80 cursor-pointer"
                  >
                    <span>Ir a importar PDF de Mercado Pago</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {(mpFilter === 'separadas' || mpFilter === 'salidas') && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs font-semibold text-red-700 dark:text-red-400 px-1">
                        <span>Salidas ({mpSalidas.length})</span>
                        <span className="font-mono tabular-nums">
                          -{formatCurrency(round2(mpSalidas.reduce((a, b) => a + b.monto, 0)))}
                        </span>
                      </div>
                      {mpSalidas.length === 0 ? (
                        <div className="py-4 px-3 text-center border border-dashed border-slate-200 dark:border-[#243a6b] rounded-lg text-xs text-slate-500 dark:text-slate-400">
                          Sin salidas en este PDF.
                        </div>
                      ) : (
                        <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-[#1a2b52] border border-slate-200 dark:border-[#1f325c] rounded-lg">
                          {mpSalidas.map((mov) => (
                            <div
                              key={mov.id}
                              className="px-3 py-2 flex items-center justify-between gap-3 text-sm"
                            >
                              <div className="min-w-0">
                                <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                  {mov.descripcion}
                                </div>
                                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                                  {mov.fecha}
                                </div>
                              </div>
                              <div className="font-mono tabular-nums font-semibold shrink-0 text-red-700 dark:text-red-400">
                                -{formatCurrency(mov.monto)}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {(mpFilter === 'separadas' || mpFilter === 'entradas') && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs font-semibold text-emerald-700 dark:text-emerald-400 px-1">
                        <span>Entradas ({mpEntradas.length})</span>
                        <span className="font-mono tabular-nums">
                          +{formatCurrency(round2(mpEntradas.reduce((a, b) => a + b.monto, 0)))}
                        </span>
                      </div>
                      {mpEntradas.length === 0 ? (
                        <div className="py-4 px-3 text-center border border-dashed border-slate-200 dark:border-[#243a6b] rounded-lg text-xs text-slate-500 dark:text-slate-400">
                          Sin entradas en este PDF.
                        </div>
                      ) : (
                        <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-[#1a2b52] border border-slate-200 dark:border-[#1f325c] rounded-lg">
                          {mpEntradas.map((mov) => (
                            <div
                              key={mov.id}
                              className="px-3 py-2 flex items-center justify-between gap-3 text-sm"
                            >
                              <div className="min-w-0">
                                <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                  {mov.descripcion}
                                </div>
                                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                                  {mov.fecha}
                                </div>
                              </div>
                              <div className="font-mono tabular-nums font-semibold shrink-0 text-emerald-700 dark:text-emerald-400">
                                +{formatCurrency(mov.monto)}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* Modal: Confirmar Guardar Cierre */}
      {showCloseModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-cierre-title"
          className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-black/70 flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-[#0c1936] border border-slate-200 dark:border-[#243a6b] border-t-2 border-t-[#c9971c] dark:border-t-[#d4a22a] rounded-xl max-w-lg w-full p-6 space-y-5">
            <div>
              <h3
                id="modal-cierre-title"
                className="text-lg font-bold text-[#081b4b] dark:text-white font-display"
              >
                Guardar Cierre de Jornada
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
                Se agregará un nuevo registro en la pestaña{' '}
                <strong className="font-semibold text-slate-800 dark:text-white">
                  Historial_Cierres
                </strong>{' '}
                sin modificar cierres anteriores.
              </p>
            </div>

            {alreadyClosedForDate && (
              <div className="p-3 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-700/60 rounded-lg text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Ya existe un cierre guardado para la fecha{' '}
                  <strong className="font-mono">{draftState.fecha}</strong>. Si continuás,
                  se agregará un registro adicional sin sobrescribir el anterior.
                </span>
              </div>
            )}

            <div className="bg-[#f4f7fc] dark:bg-[#09152e] border border-slate-200 dark:border-[#1f325c] rounded-lg p-4 space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-300">Fecha (texto plano)</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                  {draftState.fecha}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-300">Efectivo Teórico / Real</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                  {formatCurrency(calc.cierreTeorico)} /{' '}
                  {formatCurrency(calc.efectivoDisponible)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-300">Estado Arqueo Efectivo</span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {calc.estado === 'Pendiente' ? 'Cuadrado OK (usando Teórico)' : calc.estado}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-300">Mercado Pago Saldo Final</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                  {formatCurrency(draftState.mp.saldoFinal)}
                </span>
              </div>
              <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-[#1f325c]">
                <span className="font-semibold text-[#081b4b] dark:text-[#e6b84d]">
                  Total Consolidado
                </span>
                <span className="font-mono tabular-nums font-bold text-[#081b4b] dark:text-white">
                  {formatCurrency(calc.totalConsolidado)}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowCloseModal(false)}
                className="px-4 py-2 min-h-[40px] text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#122142] border border-slate-300 dark:border-[#283f72] hover:bg-slate-50 dark:hover:bg-[#182c56] rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmClosure}
                disabled={isBusy}
                className="px-4 py-2 min-h-[40px] text-sm font-medium text-white bg-[#081b4b] hover:bg-[#0d286b] dark:bg-[#13244a] dark:hover:bg-[#193061] dark:border dark:border-[#d4a22a] disabled:opacity-50 rounded-lg cursor-pointer"
              >
                {isBusy ? 'Guardando...' : 'Confirmar y Guardar Cierre'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Confirmar Nuevo Día con Arrastre */}
      {showNewDayModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-nuevodia-title"
          className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-black/70 flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-[#0c1936] border border-slate-200 dark:border-[#243a6b] border-t-2 border-t-[#c9971c] dark:border-t-[#d4a22a] rounded-xl max-w-lg w-full p-6 space-y-5">
            <div>
              <h3
                id="modal-nuevodia-title"
                className="text-lg font-bold text-[#081b4b] dark:text-white font-display"
              >
                Iniciar Nuevo Día en Control_Diario
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
                Se limpiarán ventas, gastos y movimientos del día actual, conservando todas
                las fórmulas y validaciones de la hoja y arrastrando los saldos finales como
                iniciales.
              </p>
            </div>

            <div>
              <label
                htmlFor="next-day-date"
                className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
              >
                Fecha del Nuevo Día (YYYY-MM-DD)
              </label>
              <input
                id="next-day-date"
                type="text"
                value={nextDateInput}
                onChange={(e) => setNextDateInput(e.target.value)}
                className="w-full px-3 py-2 min-h-[42px] font-mono tabular-nums text-sm bg-white dark:bg-[#09152e] border border-slate-300 dark:border-[#243a6b] rounded-lg text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#c9971c]"
              />
            </div>

            <div className="bg-[#f4f7fc] dark:bg-[#09152e] border border-slate-200 dark:border-[#1f325c] rounded-lg p-4 space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-300">
                  Nuevo Efectivo Inicial (arrastre)
                </span>
                <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                  {formatCurrency(calc.efectivoDisponible)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-300">
                  Nuevo Saldo Inicial MP (arrastre)
                </span>
                <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                  {formatCurrency(draftState.mp.saldoFinal)}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowNewDayModal(false)}
                className="px-4 py-2 min-h-[40px] text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#122142] border border-slate-300 dark:border-[#283f72] hover:bg-slate-50 dark:hover:bg-[#182c56] rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmNewDay}
                disabled={isBusy || !isValidPlainDate(nextDateInput)}
                className="px-4 py-2 min-h-[40px] text-sm font-medium text-white bg-[#081b4b] hover:bg-[#0d286b] dark:bg-[#13244a] dark:hover:bg-[#193061] dark:border dark:border-[#d4a22a] disabled:opacity-50 rounded-lg cursor-pointer"
              >
                {isBusy ? 'Preparando...' : 'Confirmar Nuevo Día'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}