import type {
  AccessRole,
  BridgeConfig,
  ClosureRecord,
  DailyControlState,
  FullBridgeState,
  MpSummary,
} from '../types/treasury';
import {
  calculateTreasury,
  getTodayPlainDate,
  isValidPlainDate,
  round2,
} from '../utils/format';
import {
  deleteDayClosureDirect,
  readDirectSheetsState,
  saveCashDirect,
  saveDayClosureDirect,
  saveMpImportDirect,
  startNewDayDirect,
  WORKSPACE_FOLDER_NAME,
  WORKSPACE_SHEET_NAME,
} from './googleSheetsDirect';

const CONFIG_STORAGE_KEY = 'control_caja_bridge_config_v1';
const LOCAL_STATE_STORAGE_KEY = 'control_caja_local_state_v1';
const MP_MOVS_CACHE_KEY = 'control_caja_mp_movs_cache_v1';
const BRIDGE_PIN_SESSION_KEY = 'control_caja_bridge_pin_v1';

export function getBridgePin(): string {
  try {
    return sessionStorage.getItem(BRIDGE_PIN_SESSION_KEY)?.trim() || '';
  } catch {
    return '';
  }
}

export function setBridgePin(pin: string): void {
  try {
    const clean = pin.trim();
    if (clean) {
      sessionStorage.setItem(BRIDGE_PIN_SESSION_KEY, clean);
    } else {
      sessionStorage.removeItem(BRIDGE_PIN_SESSION_KEY);
    }
  } catch {
    // Ignorar error de almacenamiento
  }
}

export function clearBridgePin(): void {
  try {
    sessionStorage.removeItem(BRIDGE_PIN_SESSION_KEY);
  } catch {
    // Ignorar
  }
}

function saveMpMovementsCache(archivoNombre: string, movimientos: MpSummary['movimientos']) {
  try {
    if (!archivoNombre || movimientos.length === 0) return;
    localStorage.setItem(
      MP_MOVS_CACHE_KEY,
      JSON.stringify({ archivoNombre, movimientos })
    );
  } catch {
    // Ignorar error de cuota
  }
}

function loadMpMovementsCache(archivoNombre: string): MpSummary['movimientos'] {
  try {
    const raw = localStorage.getItem(MP_MOVS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as {
      archivoNombre?: string;
      movimientos?: MpSummary['movimientos'];
    };
    if (
      parsed.archivoNombre === archivoNombre &&
      Array.isArray(parsed.movimientos)
    ) {
      return parsed.movimientos;
    }
  } catch {
    // Ignorar error de lectura
  }
  return [];
}

function clearMpMovementsCache() {
  try {
    localStorage.removeItem(MP_MOVS_CACHE_KEY);
  } catch {
    // Ignorar
  }
}

function hydrateRemoteMpMovements(
  remote: FullBridgeState,
  sourceOverride: FullBridgeState['source'] = 'sheets'
): FullBridgeState {
  if (
    remote.daily?.mp?.archivoNombre &&
    (!Array.isArray(remote.daily.mp.movimientos) ||
      remote.daily.mp.movimientos.length === 0)
  ) {
    const cached = loadMpMovementsCache(remote.daily.mp.archivoNombre);
    if (cached.length > 0) {
      return {
        ...remote,
        daily: {
          ...remote.daily,
          mp: {
            ...remote.daily.mp,
            movimientos: cached,
          },
        },
        source: sourceOverride,
      };
    }
  }
  return { ...remote, source: sourceOverride };
}

export function createEmptyDailyState(
  fecha: string = getTodayPlainDate(),
  efectivoInicial = 0,
  mpSaldoInicial = 0
): DailyControlState {
  const safeFecha = isValidPlainDate(fecha) ? fecha : getTodayPlainDate();
  const safeEfIni = round2(efectivoInicial);
  const safeMpIni = round2(mpSaldoInicial);
  return {
    fecha: safeFecha,
    efectivoInicial: safeEfIni,
    ventasEfectivo: 0,
    gastosEfectivo: [],
    efectivoReal: null,
    mp: {
      fecha: safeFecha,
      archivoNombre: '',
      saldoInicial: safeMpIni,
      entradas: 0,
      salidas: 0,
      saldoFinal: safeMpIni,
      movimientos: [],
      importadoEn: '',
    },
    ultimaActualizacion: '',
  };
}

export function loadBridgeConfig(): BridgeConfig {
  const envUrl = (import.meta.env.VITE_GAS_WEBAPP_URL as string | undefined)?.trim() || '';

  // Detectar enlace compartido ya vinculado (?gas=https://script.google.com/...)
  try {
    const urlObj = new URL(window.location.href);
    const gasParam = urlObj.searchParams.get('gas')?.trim();
    if (gasParam && /^https:\/\/script\.google\.com\/macros\/s\/.+\/exec/i.test(gasParam)) {
      const autoConfig: BridgeConfig = {
        mode: 'sheets',
        scriptUrl: gasParam,
        spreadsheetId: '',
        folderId: '',
        folderName: WORKSPACE_FOLDER_NAME,
        spreadsheetName: WORKSPACE_SHEET_NAME,
        lastTestedAt: new Date().toISOString(),
      };
      saveBridgeConfig(autoConfig);
      urlObj.searchParams.delete('gas');
      window.history.replaceState({}, '', urlObj.toString());
      return autoConfig;
    }
  } catch {
    // Ignorar URL inválida
  }

  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<BridgeConfig>;
      const scriptUrl = (parsed.scriptUrl ?? envUrl).trim();
      const spreadsheetId = (parsed.spreadsheetId ?? '').trim();
      const mode: BridgeConfig['mode'] =
        parsed.mode === 'drive_sheets' && spreadsheetId
          ? 'drive_sheets'
          : parsed.mode === 'sheets' && scriptUrl
          ? 'sheets'
          : 'local';

      return {
        mode,
        scriptUrl,
        spreadsheetId,
        folderId: (parsed.folderId ?? '').trim(),
        folderName: parsed.folderName || WORKSPACE_FOLDER_NAME,
        spreadsheetName: parsed.spreadsheetName || WORKSPACE_SHEET_NAME,
        lastTestedAt: parsed.lastTestedAt || null,
      };
    }
  } catch {
    // Ignorar error de lectura de localStorage
  }

  return {
    mode: envUrl ? 'sheets' : 'local',
    scriptUrl: envUrl,
    spreadsheetId: '',
    folderId: '',
    folderName: WORKSPACE_FOLDER_NAME,
    spreadsheetName: WORKSPACE_SHEET_NAME,
    lastTestedAt: null,
  };
}

export function saveBridgeConfig(config: BridgeConfig): void {
  localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
}

function readLocalStore(): FullBridgeState {
  try {
    const raw = localStorage.getItem(LOCAL_STATE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<FullBridgeState>;
      if (parsed.daily) {
        return {
          daily: parsed.daily,
          history: Array.isArray(parsed.history) ? parsed.history : [],
          source: 'local',
        };
      }
    }
  } catch {
    // Fallback limpio
  }
  return {
    daily: createEmptyDailyState(),
    history: [],
    source: 'local',
  };
}

function writeLocalStore(
  state: FullBridgeState,
  sourceOverride: FullBridgeState['source'] = 'local'
): FullBridgeState {
  const normalized: FullBridgeState = {
    daily: state.daily,
    history: state.history,
    source: sourceOverride,
  };
  localStorage.setItem(LOCAL_STATE_STORAGE_KEY, JSON.stringify({ ...normalized, source: 'local' }));
  return normalized;
}

function validateScriptUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) {
    throw new Error('Ingresá la URL de despliegue de Google Apps Script.');
  }
  if (!/^https:\/\/script\.google\.com\/macros\/s\/.+\/exec/i.test(trimmed)) {
    throw new Error(
      'La URL debe comenzar con "https://script.google.com/macros/s/..." y terminar en "/exec".'
    );
  }
  return trimmed;
}

async function gasPost<T>(
  scriptUrl: string,
  payload: Record<string, unknown>,
  pinOverride?: string
): Promise<T> {
  const validUrl = validateScriptUrl(scriptUrl);
  const pin = (pinOverride !== undefined ? pinOverride : getBridgePin()).trim();
  const response = await fetch(validUrl, {
    method: 'POST',
    redirect: 'follow',
    headers: {
      'Content-Type': 'text/plain;charset=utf-8',
    },
    body: JSON.stringify({ ...payload, pin }),
  });
  if (!response.ok) {
    throw new Error(`Error HTTP ${response.status} al escribir en Google Apps Script.`);
  }
  const json = (await response.json()) as { ok: boolean; error?: string; data?: T };
  if (!json.ok) {
    throw new Error(json.error || 'No se pudo completar la operación en Google Sheets.');
  }
  return json.data as T;
}

export interface PingResult {
  spreadsheetName: string;
  sheets: string[];
  serverTime: string;
  role?: AccessRole;
}

export async function pingAppsScript(
  scriptUrl: string,
  pin?: string
): Promise<PingResult> {
  return gasPost<PingResult>(scriptUrl, { action: 'ping' }, pin);
}

function assertDriveSession(config: BridgeConfig, driveAccessToken?: string | null): string {
  if (!config.spreadsheetId.trim()) {
    throw new Error('No hay una hoja de cálculo vinculada en Google Drive.');
  }
  if (!driveAccessToken) {
    throw new Error(
      'Tu sesión de Google Drive no está activa. Tocá "Sign in with Google" para sincronizar con tu planilla.'
    );
  }
  return driveAccessToken;
}

export async function fetchBridgeState(
  config: BridgeConfig,
  driveAccessToken?: string | null
): Promise<FullBridgeState> {
  if (config.mode === 'drive_sheets' && config.spreadsheetId.trim()) {
    if (!driveAccessToken) {
      return readLocalStore();
    }
    const remote = await readDirectSheetsState(driveAccessToken, config.spreadsheetId);
    const hydrated = hydrateRemoteMpMovements(remote, 'drive_sheets');
    writeLocalStore(hydrated, 'drive_sheets');
    return hydrated;
  }

  if (config.mode === 'sheets' && config.scriptUrl.trim()) {
    const remote = await gasPost<FullBridgeState>(config.scriptUrl, { action: 'getState' });
    return hydrateRemoteMpMovements(remote, 'sheets');
  }

  return readLocalStore();
}

export async function saveCashChanges(
  config: BridgeConfig,
  daily: DailyControlState,
  driveAccessToken?: string | null
): Promise<FullBridgeState> {
  const payload = {
    action: 'saveCash',
    fecha: isValidPlainDate(daily.fecha) ? daily.fecha : getTodayPlainDate(),
    efectivoInicial: round2(daily.efectivoInicial),
    ventasEfectivo: round2(daily.ventasEfectivo),
    efectivoReal:
      daily.efectivoReal === null || !Number.isFinite(daily.efectivoReal)
        ? null
        : round2(daily.efectivoReal),
    gastosEfectivo: daily.gastosEfectivo.map((g) => ({
      id: g.id,
      comercio: g.comercio.trim(),
      concepto: g.concepto.trim(),
      monto: round2(g.monto),
      hora: g.hora,
    })),
  };

  if (config.mode === 'drive_sheets') {
    const token = assertDriveSession(config, driveAccessToken);
    const remote = await saveCashDirect(token, config.spreadsheetId, {
      ...daily,
      fecha: payload.fecha,
      efectivoInicial: payload.efectivoInicial,
      ventasEfectivo: payload.ventasEfectivo,
      efectivoReal: payload.efectivoReal,
      gastosEfectivo: payload.gastosEfectivo,
    });
    const hydrated = hydrateRemoteMpMovements(remote, 'drive_sheets');
    writeLocalStore(hydrated, 'drive_sheets');
    return hydrated;
  }

  if (config.mode === 'sheets' && config.scriptUrl.trim()) {
    const remote = await gasPost<FullBridgeState>(config.scriptUrl, payload);
    return hydrateRemoteMpMovements(remote, 'sheets');
  }

  const current = readLocalStore();
  return writeLocalStore({
    ...current,
    daily: {
      ...daily,
      fecha: payload.fecha,
      efectivoInicial: payload.efectivoInicial,
      ventasEfectivo: payload.ventasEfectivo,
      efectivoReal: payload.efectivoReal,
      gastosEfectivo: payload.gastosEfectivo,
      ultimaActualizacion: new Date().toLocaleTimeString('es-AR', {
        hour: '2-digit',
        minute: '2-digit',
      }),
    },
  });
}

export async function saveMpImport(
  config: BridgeConfig,
  mpSummary: MpSummary,
  driveAccessToken?: string | null
): Promise<FullBridgeState> {
  const normalizedMp: MpSummary = {
    ...mpSummary,
    fecha: isValidPlainDate(mpSummary.fecha) ? mpSummary.fecha : getTodayPlainDate(),
    saldoInicial: round2(mpSummary.saldoInicial),
    entradas: round2(mpSummary.entradas),
    salidas: round2(mpSummary.salidas),
    saldoFinal: round2(mpSummary.saldoFinal),
    movimientos: mpSummary.movimientos.map((m) => ({
      ...m,
      monto: round2(m.monto),
    })),
    importadoEn: new Date().toISOString().slice(0, 19).replace('T', ' '),
  };

  saveMpMovementsCache(normalizedMp.archivoNombre, normalizedMp.movimientos);

  if (config.mode === 'drive_sheets') {
    const token = assertDriveSession(config, driveAccessToken);
    const remote = await saveMpImportDirect(token, config.spreadsheetId, normalizedMp);
    const hydrated = hydrateRemoteMpMovements(remote, 'drive_sheets');
    writeLocalStore(hydrated, 'drive_sheets');
    return hydrated;
  }

  if (config.mode === 'sheets' && config.scriptUrl.trim()) {
    const remote = await gasPost<FullBridgeState>(config.scriptUrl, {
      action: 'saveMpImport',
      fecha: normalizedMp.fecha,
      mp: normalizedMp,
    });
    const hydrated = hydrateRemoteMpMovements(remote, 'sheets');
    if (
      hydrated.daily.mp.movimientos.length === 0 &&
      normalizedMp.movimientos.length > 0
    ) {
      return {
        ...hydrated,
        daily: {
          ...hydrated.daily,
          mp: {
            ...hydrated.daily.mp,
            movimientos: normalizedMp.movimientos,
          },
        },
      };
    }
    return hydrated;
  }

  const current = readLocalStore();
  return writeLocalStore({
    ...current,
    daily: {
      ...current.daily,
      mp: normalizedMp,
      ultimaActualizacion: new Date().toLocaleTimeString('es-AR', {
        hour: '2-digit',
        minute: '2-digit',
      }),
    },
  });
}

export async function saveDayClosure(
  config: BridgeConfig,
  daily: DailyControlState,
  driveAccessToken?: string | null
): Promise<FullBridgeState> {
  const calc = calculateTreasury(daily);
  const efectivoReal =
    daily.efectivoReal !== null && Number.isFinite(daily.efectivoReal)
      ? round2(daily.efectivoReal)
      : calc.cierreTeorico;

  const desvio = round2(efectivoReal - calc.cierreTeorico);
  const estadoArqueo: ClosureRecord['estadoArqueo'] =
    Math.abs(desvio) < 0.01 ? 'Cuadrado OK' : desvio < 0 ? 'Faltante' : 'Sobrante';

  const payload = {
    action: 'saveClosure',
    fecha: isValidPlainDate(daily.fecha) ? daily.fecha : getTodayPlainDate(),
    efectivoInicial: round2(daily.efectivoInicial),
    ventasEfectivo: round2(daily.ventasEfectivo),
    totalGastosEfectivo: calc.totalGastos,
    cierreTeoricoEfectivo: calc.cierreTeorico,
    efectivoReal,
    desvioEfectivo: desvio,
    estadoArqueo,
    mpSaldoInicial: round2(daily.mp.saldoInicial),
    mpEntradas: round2(daily.mp.entradas),
    mpSalidas: round2(daily.mp.salidas),
    mpSaldoFinal: round2(daily.mp.saldoFinal),
    totalConsolidado: round2(efectivoReal + round2(daily.mp.saldoFinal)),
    cantidadGastosEfectivo: daily.gastosEfectivo.length,
    archivoPdfMp: daily.mp.archivoNombre,
  };

  if (config.mode === 'drive_sheets') {
    const token = assertDriveSession(config, driveAccessToken);
    const remote = await saveDayClosureDirect(token, config.spreadsheetId, daily);
    const hydrated = hydrateRemoteMpMovements(remote, 'drive_sheets');
    writeLocalStore(hydrated, 'drive_sheets');
    return hydrated;
  }

  if (config.mode === 'sheets' && config.scriptUrl.trim()) {
    const remote = await gasPost<FullBridgeState>(config.scriptUrl, payload);
    return hydrateRemoteMpMovements(remote, 'sheets');
  }

  const current = readLocalStore();
  const newClosure: ClosureRecord = {
    id: `CIE-${payload.fecha.replace(/-/g, '')}-${Date.now().toString().slice(-4)}`,
    fecha: payload.fecha,
    efectivoInicial: payload.efectivoInicial,
    ventasEfectivo: payload.ventasEfectivo,
    totalGastosEfectivo: payload.totalGastosEfectivo,
    cierreTeoricoEfectivo: payload.cierreTeoricoEfectivo,
    efectivoReal: payload.efectivoReal,
    desvioEfectivo: payload.desvioEfectivo,
    estadoArqueo: payload.estadoArqueo,
    mpSaldoInicial: payload.mpSaldoInicial,
    mpEntradas: payload.mpEntradas,
    mpSalidas: payload.mpSalidas,
    mpSaldoFinal: payload.mpSaldoFinal,
    totalConsolidado: payload.totalConsolidado,
    cantidadGastosEfectivo: payload.cantidadGastosEfectivo,
    archivoPdfMp: payload.archivoPdfMp,
    cerradoEn: new Date().toISOString().slice(0, 19).replace('T', ' '),
  };

  return writeLocalStore({
    ...current,
    daily,
    history: [newClosure, ...current.history],
  });
}

export async function startNewDay(
  config: BridgeConfig,
  daily: DailyControlState,
  newDate: string,
  driveAccessToken?: string | null
): Promise<FullBridgeState> {
  const calc = calculateTreasury(daily);
  const carryEfectivoInicial =
    daily.efectivoReal !== null && Number.isFinite(daily.efectivoReal)
      ? round2(daily.efectivoReal)
      : calc.cierreTeorico;
  const carryMpInicial = round2(daily.mp.saldoFinal);
  const safeNewDate = isValidPlainDate(newDate) ? newDate : getTodayPlainDate();

  clearMpMovementsCache();

  if (config.mode === 'drive_sheets') {
    const token = assertDriveSession(config, driveAccessToken);
    const remote = await startNewDayDirect(
      token,
      config.spreadsheetId,
      safeNewDate,
      carryEfectivoInicial,
      carryMpInicial
    );
    const hydrated = hydrateRemoteMpMovements(remote, 'drive_sheets');
    writeLocalStore(hydrated, 'drive_sheets');
    return hydrated;
  }

  if (config.mode === 'sheets' && config.scriptUrl.trim()) {
    const remote = await gasPost<FullBridgeState>(config.scriptUrl, {
      action: 'newDay',
      newDate: safeNewDate,
      carryEfectivoInicial,
      carryMpInicial,
    });
    return hydrateRemoteMpMovements(remote, 'sheets');
  }

  const current = readLocalStore();
  return writeLocalStore({
    ...current,
    daily: createEmptyDailyState(safeNewDate, carryEfectivoInicial, carryMpInicial),
  });
}

export async function deleteDayClosure(
  config: BridgeConfig,
  closureId: string,
  driveAccessToken?: string | null
): Promise<FullBridgeState> {
  const targetId = closureId.trim();
  if (!targetId) {
    throw new Error('ID de cierre inválido.');
  }

  if (config.mode === 'drive_sheets') {
    const token = assertDriveSession(config, driveAccessToken);
    const remote = await deleteDayClosureDirect(token, config.spreadsheetId, targetId);
    const hydrated = hydrateRemoteMpMovements(remote, 'drive_sheets');
    writeLocalStore(hydrated, 'drive_sheets');
    return hydrated;
  }

  if (config.mode === 'sheets' && config.scriptUrl.trim()) {
    const remote = await gasPost<FullBridgeState>(config.scriptUrl, {
      action: 'deleteClosure',
      id: targetId,
    });
    return hydrateRemoteMpMovements(remote, 'sheets');
  }

  const current = readLocalStore();
  return writeLocalStore({
    ...current,
    history: current.history.filter((item) => item.id !== targetId),
  });
}