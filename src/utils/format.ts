import type { ArqueoEstado, DailyControlState } from '../types/treasury';

/**
 * Redondeo exacto a 2 decimales evitando imprecisiones de punto flotante IEEE-754.
 */
export function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Convierte cualquier entrada numérica o string de input a número con 2 decimales.
 */
export function parseDecimalInput(raw: string | number): number {
  if (typeof raw === 'number') return round2(raw);
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (!cleaned) return 0;
  // Soporta coma o punto como separador decimal en inputs rápidos
  const normalized = cleaned.includes(',') && !cleaned.includes('.')
    ? cleaned.replace(',', '.')
    : cleaned.replace(/,/g, '');
  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) ? round2(parsed) : 0;
}

/**
 * Formatea un monto con 2 decimales y separador de miles estilo es-AR ($ 12.345,67).
 */
export function formatCurrency(value: number): string {
  const safe = round2(value);
  const absFormatted = Math.abs(safe).toLocaleString('es-AR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return safe < 0 ? `-$ ${absFormatted}` : `$ ${absFormatted}`;
}

/**
 * Formatea un número plano con exactamente 2 decimales (1234.50).
 */
export function formatPlain2(value: number): string {
  return round2(value).toFixed(2);
}

/**
 * Devuelve la fecha local actual como texto plano YYYY-MM-DD.
 */
export function getTodayPlainDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Devuelve el día siguiente a una fecha YYYY-MM-DD en formato texto plano YYYY-MM-DD.
 */
export function getNextPlainDate(yyyyMmDd: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(yyyyMmDd.trim());
  if (!match) return getTodayPlainDate();
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  date.setDate(date.getDate() + 1);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Valida estrictamente el formato texto plano YYYY-MM-DD.
 */
export function isValidPlainDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value.trim());
}

/**
 * Normaliza una fecha DD/MM/YYYY o DD-MM-YYYY o YYYY-MM-DD a YYYY-MM-DD.
 */
export function normalizeToPlainDate(raw: string): string | null {
  const trimmed = raw.trim();
  const isoMatch = /^(\d{4})[-/](\d{2})[-/](\d{2})$/.exec(trimmed);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  }
  const latamMatch = /^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(trimmed);
  if (latamMatch) {
    return `${latamMatch[3]}-${latamMatch[2]}-${latamMatch[1]}`;
  }
  return null;
}

export function getCurrentTimeHHMM(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export interface CashCalculations {
  totalGastos: number;
  cierreTeorico: number;
  desvio: number;
  estado: ArqueoEstado;
  efectivoDisponible: number;
  totalConsolidado: number;
}

export function calculateTreasury(state: DailyControlState): CashCalculations {
  const totalGastos = round2(
    state.gastosEfectivo.reduce((acc, item) => acc + round2(item.monto), 0)
  );
  const cierreTeorico = round2(
    round2(state.efectivoInicial) + round2(state.ventasEfectivo) - totalGastos
  );

  let desvio = 0;
  let estado: ArqueoEstado = 'Pendiente';

  if (state.efectivoReal !== null && Number.isFinite(state.efectivoReal)) {
    const real = round2(state.efectivoReal);
    desvio = round2(real - cierreTeorico);
    if (Math.abs(desvio) < 0.01) {
      desvio = 0;
      estado = 'Cuadrado OK';
    } else if (desvio < 0) {
      estado = 'Faltante';
    } else {
      estado = 'Sobrante';
    }
  }

  const efectivoDisponible =
    state.efectivoReal !== null && Number.isFinite(state.efectivoReal)
      ? round2(state.efectivoReal)
      : cierreTeorico;

  const totalConsolidado = round2(efectivoDisponible + round2(state.mp.saldoFinal));

  return {
    totalGastos,
    cierreTeorico,
    desvio,
    estado,
    efectivoDisponible,
    totalConsolidado,
  };
}
