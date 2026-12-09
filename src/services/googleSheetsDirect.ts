import type {
  ClosureRecord,
  DailyControlState,
  ExpenseItem,
  FullBridgeState,
  MpMovement,
  MpSummary,
} from '../types/treasury';
import {
  calculateTreasury,
  getTodayPlainDate,
  isValidPlainDate,
  round2,
} from '../utils/format';
import { DriveAuthError, type DriveFileItem } from './googleDrive';

export const WORKSPACE_FOLDER_NAME = 'Control_Movimientos_Internos';
export const WORKSPACE_SHEET_NAME = 'Control_Movimientos_Internos';

const SHEET_DIARIO = 'Control_Diario';
const SHEET_MP = 'Importacion_PDF_MP';
const SHEET_HISTORIAL = 'Historial_Cierres';

interface SheetMeta {
  properties: {
    sheetId: number;
    title: string;
  };
}

interface SpreadsheetMeta {
  spreadsheetId: string;
  properties?: {
    title?: string;
    locale?: string;
  };
  sheets?: SheetMeta[];
}

async function googleApiFetch(
  url: string,
  accessToken: string,
  init?: RequestInit
): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init?.headers ?? {}),
    },
  });

  if (res.status === 401) {
    throw new DriveAuthError();
  }

  if (!res.ok) {
    let details = '';
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      details = body?.error?.message || '';
    } catch {
      // Ignorar
    }
    throw new Error(
      details
        ? `Error de Google Sheets/Drive (${res.status}): ${details}`
        : `Error HTTP ${res.status} al operar con Google Sheets.`
    );
  }

  return res;
}

function escapeDriveQuery(input: string): string {
  return input.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function nowTimestamp(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss}`;
}

function sanitizePlainDate(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const latam = /^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(s);
  if (latam) return `${latam[3]}-${latam[2]}-${latam[1]}`;
  return getTodayPlainDate();
}

function toNumber(val: unknown): number {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? round2(val) : 0;
  }
  const clean = String(val ?? '')
    .replace(/[^\d.,-]/g, '')
    .trim();
  if (!clean) return 0;
  let normalized = clean;
  if (clean.includes(',') && clean.includes('.')) {
    normalized = clean.replace(/\./g, '').replace(',', '.');
  } else if (clean.includes(',')) {
    normalized = clean.replace(',', '.');
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? round2(n) : 0;
}

function usesSemicolonLocale(locale?: string): boolean {
  const loc = String(locale || '').trim();
  if (!loc) return false;
  const dotLocales =
    /^(en|ja|ko|zh|hi|th|fil|ms|es_MX|es_US|es_GT|es_HN|es_NI|es_PA|es_PR|es_SV|es_DO)\b/i;
  return !dotLocales.test(loc);
}

export async function findWorkspaceFolderAndSheet(accessToken: string): Promise<{
  folder: DriveFileItem | null;
  spreadsheet: DriveFileItem | null;
}> {
  const folderQuery = `name = '${escapeDriveQuery(
    WORKSPACE_FOLDER_NAME
  )}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const folderParams = new URLSearchParams({
    q: folderQuery,
    orderBy: 'modifiedTime desc',
    pageSize: '1',
    fields: 'files(id,name,mimeType,modifiedTime,webViewLink)',
    spaces: 'drive',
  });
  const folderRes = await googleApiFetch(
    `https://www.googleapis.com/drive/v3/files?${folderParams.toString()}`,
    accessToken
  );
  const folderJson = (await folderRes.json()) as { files?: DriveFileItem[] };
  const folder = folderJson.files?.[0] ?? null;

  let spreadsheet: DriveFileItem | null = null;

  if (folder) {
    const insideQuery = `'${escapeDriveQuery(
      folder.id
    )}' in parents and name = '${escapeDriveQuery(
      WORKSPACE_SHEET_NAME
    )}' and mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false`;
    const insideParams = new URLSearchParams({
      q: insideQuery,
      orderBy: 'modifiedTime desc',
      pageSize: '1',
      fields: 'files(id,name,mimeType,modifiedTime,webViewLink,parents)',
      spaces: 'drive',
    });
    const insideRes = await googleApiFetch(
      `https://www.googleapis.com/drive/v3/files?${insideParams.toString()}`,
      accessToken
    );
    const insideJson = (await insideRes.json()) as { files?: DriveFileItem[] };
    spreadsheet = insideJson.files?.[0] ?? null;
  }

  if (!spreadsheet) {
    const globalQuery = `name = '${escapeDriveQuery(
      WORKSPACE_SHEET_NAME
    )}' and mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false`;
    const globalParams = new URLSearchParams({
      q: globalQuery,
      orderBy: 'modifiedTime desc',
      pageSize: '1',
      fields: 'files(id,name,mimeType,modifiedTime,webViewLink,parents)',
      spaces: 'drive',
    });
    const globalRes = await googleApiFetch(
      `https://www.googleapis.com/drive/v3/files?${globalParams.toString()}`,
      accessToken
    );
    const globalJson = (await globalRes.json()) as { files?: DriveFileItem[] };
    spreadsheet = globalJson.files?.[0] ?? null;
  }

  return { folder, spreadsheet };
}

async function getSpreadsheetMeta(
  accessToken: string,
  spreadsheetId: string
): Promise<SpreadsheetMeta> {
  const res = await googleApiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}?fields=spreadsheetId,properties(title,locale),sheets(properties(sheetId,title))`,
    accessToken
  );
  return (await res.json()) as SpreadsheetMeta;
}

async function writeFormulasWithSep(
  accessToken: string,
  spreadsheetId: string,
  sep: ';' | ','
): Promise<void> {
  await googleApiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: [
          {
            range: `${SHEET_DIARIO}!B6:B7`,
            values: [
              [`=ROUND(IFERROR(SUM(F5:F104)${sep} 0)${sep} 2)`],
              [`=ROUND(B4+B5-B6${sep} 2)`],
            ],
          },
          {
            range: `${SHEET_DIARIO}!B9:B10`,
            values: [
              [`=IF(ISBLANK(B8)${sep} 0${sep} ROUND(B8-B7${sep} 2))`],
              [
                `=IF(ISBLANK(B8)${sep} "Pendiente"${sep} IF(ABS(B9)*100<1${sep} "Cuadrado OK"${sep} IF(B9<0${sep} "Faltante"${sep} "Sobrante")))`,
              ],
            ],
          },
          {
            range: `${SHEET_DIARIO}!B17`,
            values: [[`=ROUND(IF(ISBLANK(B8)${sep} B7${sep} B8) + B15${sep} 2)`]],
          },
        ],
      }),
    }
  );
}

async function ensureDailyFormulasDirect(
  accessToken: string,
  spreadsheetId: string,
  locale?: string
): Promise<void> {
  const primarySep: ';' | ',' = usesSemicolonLocale(locale) ? ';' : ',';
  await writeFormulasWithSep(accessToken, spreadsheetId, primarySep);

  // Verificar si Google Sheets evaluó correctamente B6 sin #ERROR!
  const checkRes = await googleApiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(`${SHEET_DIARIO}!B6`)}?valueRenderOption=FORMATTED_VALUE`,
    accessToken
  );
  const checkJson = (await checkRes.json()) as { values?: unknown[][] };
  const display = String(checkJson.values?.[0]?.[0] ?? '');
  if (display.includes('#ERROR')) {
    const fallbackSep: ';' | ',' = primarySep === ';' ? ',' : ';';
    await writeFormulasWithSep(accessToken, spreadsheetId, fallbackSep);
  }
}

export async function ensureSpreadsheetStructureDirect(
  accessToken: string,
  spreadsheetId: string
): Promise<SpreadsheetMeta> {
  let meta = await getSpreadsheetMeta(accessToken, spreadsheetId);
  const existingSheets = meta.sheets ?? [];
  const hasDiario = existingSheets.some((s) => s.properties.title === SHEET_DIARIO);
  const hasMp = existingSheets.some((s) => s.properties.title === SHEET_MP);
  const hasHist = existingSheets.some((s) => s.properties.title === SHEET_HISTORIAL);

  const structuralRequests: Record<string, unknown>[] = [];

  if (!hasDiario && existingSheets.length > 0 && !hasMp && !hasHist) {
    structuralRequests.push({
      updateSheetProperties: {
        properties: {
          sheetId: existingSheets[0].properties.sheetId,
          title: SHEET_DIARIO,
        },
        fields: 'title',
      },
    });
  } else if (!hasDiario) {
    structuralRequests.push({
      addSheet: {
        properties: { title: SHEET_DIARIO },
      },
    });
  }

  if (!hasMp) {
    structuralRequests.push({
      addSheet: {
        properties: {
          title: SHEET_MP,
          gridProperties: { frozenRowCount: 1 },
        },
      },
    });
  }

  if (!hasHist) {
    structuralRequests.push({
      addSheet: {
        properties: {
          title: SHEET_HISTORIAL,
          gridProperties: { frozenRowCount: 1 },
        },
      },
    });
  }

  if (structuralRequests.length > 0) {
    await googleApiFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requests: structuralRequests }),
      }
    );
    meta = await getSpreadsheetMeta(accessToken, spreadsheetId);
  }

  const sheetIdByName = new Map<string, number>();
  for (const s of meta.sheets ?? []) {
    sheetIdByName.set(s.properties.title, s.properties.sheetId);
  }

  const diarioId = sheetIdByName.get(SHEET_DIARIO);
  const mpId = sheetIdByName.get(SHEET_MP);
  const histId = sheetIdByName.get(SHEET_HISTORIAL);

  // Verificar si faltan encabezados en cada pestaña
  const checkRes = await googleApiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values:batchGet?ranges=${encodeURIComponent(
      `${SHEET_DIARIO}!A1:B2`
    )}&ranges=${encodeURIComponent(`${SHEET_MP}!A1:A1`)}&ranges=${encodeURIComponent(
      `${SHEET_HISTORIAL}!A1:A1`
    )}`,
    accessToken
  );
  const checkJson = (await checkRes.json()) as {
    valueRanges?: Array<{ values?: unknown[][] }>;
  };

  const diarioInitialized =
    String(checkJson.valueRanges?.[0]?.values?.[1]?.[0] ?? '').trim() !== '';
  const mpInitialized =
    String(checkJson.valueRanges?.[1]?.values?.[0]?.[0] ?? '').trim() !== '';
  const histInitialized =
    String(checkJson.valueRanges?.[2]?.values?.[0]?.[0] ?? '').trim() !== '';

  const valueUpdates: Array<{ range: string; values: unknown[][] }> = [];
  const formatRequests: Record<string, unknown>[] = [];

  if (!diarioInitialized && diarioId !== undefined) {
    const today = getTodayPlainDate();
    valueUpdates.push({
      range: `${SHEET_DIARIO}!A1:B20`,
      values: [
        ['Control_Diario — Movimientos Internos', ''],
        ['Fecha Jornada (YYYY-MM-DD)', today],
        ['CANAL EFECTIVO', 'Monto ($)'],
        ['Efectivo Inicial', 0],
        ['Ventas en Efectivo', 0],
        ['Total Gastos en Efectivo', ''],
        ['Cierre Teórico Efectivo', ''],
        ['Dinero Real / Arqueo Físico', ''],
        ['Desvío Efectivo', ''],
        ['Estado Arqueo', ''],
        ['CANAL MERCADO PAGO (PDF)', 'Monto ($)'],
        ['MP Saldo Inicial', 0],
        ['MP Entradas / Ventas', 0],
        ['MP Salidas / Egresos', 0],
        ['MP Saldo Final', 0],
        ['Archivo PDF MP', ''],
        ['Total Caja Consolidada', ''],
        ['Última Actualización', nowTimestamp()],
        ['Importado MP En', ''],
        ['ID Importación MP', ''],
      ],
    });
    valueUpdates.push({
      range: `${SHEET_DIARIO}!D3:G4`,
      values: [
        ['DETALLE GASTOS EN EFECTIVO', '', '', ''],
        ['Comercio', 'Concepto', 'Monto', 'Hora'],
      ],
    });

    const headerBg = { red: 0.945, green: 0.96, blue: 0.976 };
    formatRequests.push(
      {
        repeatCell: {
          range: {
            sheetId: diarioId,
            startRowIndex: 0,
            endRowIndex: 1,
            startColumnIndex: 0,
            endColumnIndex: 2,
          },
          cell: { userEnteredFormat: { textFormat: { bold: true } } },
          fields: 'userEnteredFormat.textFormat.bold',
        },
      },
      {
        repeatCell: {
          range: {
            sheetId: diarioId,
            startRowIndex: 2,
            endRowIndex: 3,
            startColumnIndex: 0,
            endColumnIndex: 2,
          },
          cell: {
            userEnteredFormat: {
              backgroundColor: headerBg,
              textFormat: { bold: true },
            },
          },
          fields: 'userEnteredFormat(backgroundColor,textFormat.bold)',
        },
      },
      {
        repeatCell: {
          range: {
            sheetId: diarioId,
            startRowIndex: 10,
            endRowIndex: 11,
            startColumnIndex: 0,
            endColumnIndex: 2,
          },
          cell: {
            userEnteredFormat: {
              backgroundColor: headerBg,
              textFormat: { bold: true },
            },
          },
          fields: 'userEnteredFormat(backgroundColor,textFormat.bold)',
        },
      },
      {
        repeatCell: {
          range: {
            sheetId: diarioId,
            startRowIndex: 2,
            endRowIndex: 3,
            startColumnIndex: 3,
            endColumnIndex: 4,
          },
          cell: { userEnteredFormat: { textFormat: { bold: true } } },
          fields: 'userEnteredFormat.textFormat.bold',
        },
      },
      {
        repeatCell: {
          range: {
            sheetId: diarioId,
            startRowIndex: 3,
            endRowIndex: 4,
            startColumnIndex: 3,
            endColumnIndex: 7,
          },
          cell: {
            userEnteredFormat: {
              backgroundColor: headerBg,
              textFormat: { bold: true },
            },
          },
          fields: 'userEnteredFormat(backgroundColor,textFormat.bold)',
        },
      },
      // Formato texto plano @ en B2, B10, B16, B18:B20
      {
        repeatCell: {
          range: {
            sheetId: diarioId,
            startRowIndex: 1,
            endRowIndex: 2,
            startColumnIndex: 1,
            endColumnIndex: 2,
          },
          cell: { userEnteredFormat: { numberFormat: { type: 'TEXT', pattern: '@' } } },
          fields: 'userEnteredFormat.numberFormat',
        },
      },
      {
        repeatCell: {
          range: {
            sheetId: diarioId,
            startRowIndex: 9,
            endRowIndex: 10,
            startColumnIndex: 1,
            endColumnIndex: 2,
          },
          cell: { userEnteredFormat: { numberFormat: { type: 'TEXT', pattern: '@' } } },
          fields: 'userEnteredFormat.numberFormat',
        },
      },
      {
        repeatCell: {
          range: {
            sheetId: diarioId,
            startRowIndex: 17,
            endRowIndex: 20,
            startColumnIndex: 1,
            endColumnIndex: 2,
          },
          cell: { userEnteredFormat: { numberFormat: { type: 'TEXT', pattern: '@' } } },
          fields: 'userEnteredFormat.numberFormat',
        },
      },
      // Formato numérico #,##0.00 en B4:B9, B12:B15, B17, F5:F104
      {
        repeatCell: {
          range: {
            sheetId: diarioId,
            startRowIndex: 3,
            endRowIndex: 9,
            startColumnIndex: 1,
            endColumnIndex: 2,
          },
          cell: {
            userEnteredFormat: { numberFormat: { type: 'NUMBER', pattern: '#,##0.00' } },
          },
          fields: 'userEnteredFormat.numberFormat',
        },
      },
      {
        repeatCell: {
          range: {
            sheetId: diarioId,
            startRowIndex: 11,
            endRowIndex: 15,
            startColumnIndex: 1,
            endColumnIndex: 2,
          },
          cell: {
            userEnteredFormat: { numberFormat: { type: 'NUMBER', pattern: '#,##0.00' } },
          },
          fields: 'userEnteredFormat.numberFormat',
        },
      },
      {
        repeatCell: {
          range: {
            sheetId: diarioId,
            startRowIndex: 16,
            endRowIndex: 17,
            startColumnIndex: 1,
            endColumnIndex: 2,
          },
          cell: {
            userEnteredFormat: { numberFormat: { type: 'NUMBER', pattern: '#,##0.00' } },
          },
          fields: 'userEnteredFormat.numberFormat',
        },
      },
      {
        repeatCell: {
          range: {
            sheetId: diarioId,
            startRowIndex: 4,
            endRowIndex: 104,
            startColumnIndex: 5,
            endColumnIndex: 6,
          },
          cell: {
            userEnteredFormat: { numberFormat: { type: 'NUMBER', pattern: '#,##0.00' } },
          },
          fields: 'userEnteredFormat.numberFormat',
        },
      },
      // Validaciones >= 0 en B4:B5, B8 y F5:F104
      {
        setDataValidation: {
          range: {
            sheetId: diarioId,
            startRowIndex: 3,
            endRowIndex: 5,
            startColumnIndex: 1,
            endColumnIndex: 2,
          },
          rule: {
            condition: {
              type: 'NUMBER_GREATER_THAN_EQ',
              values: [{ userEnteredValue: '0' }],
            },
            strict: true,
            showCustomUi: true,
          },
        },
      },
      {
        setDataValidation: {
          range: {
            sheetId: diarioId,
            startRowIndex: 7,
            endRowIndex: 8,
            startColumnIndex: 1,
            endColumnIndex: 2,
          },
          rule: {
            condition: {
              type: 'NUMBER_GREATER_THAN_EQ',
              values: [{ userEnteredValue: '0' }],
            },
            strict: true,
            showCustomUi: true,
          },
        },
      },
      {
        setDataValidation: {
          range: {
            sheetId: diarioId,
            startRowIndex: 4,
            endRowIndex: 104,
            startColumnIndex: 5,
            endColumnIndex: 6,
          },
          rule: {
            condition: {
              type: 'NUMBER_GREATER_THAN_EQ',
              values: [{ userEnteredValue: '0' }],
            },
            strict: true,
            showCustomUi: true,
          },
        },
      },
      // Anchos de columna legibles
      {
        updateDimensionProperties: {
          range: {
            sheetId: diarioId,
            dimension: 'COLUMNS',
            startIndex: 0,
            endIndex: 1,
          },
          properties: { pixelSize: 245 },
          fields: 'pixelSize',
        },
      },
      {
        updateDimensionProperties: {
          range: {
            sheetId: diarioId,
            dimension: 'COLUMNS',
            startIndex: 1,
            endIndex: 2,
          },
          properties: { pixelSize: 150 },
          fields: 'pixelSize',
        },
      },
      {
        updateDimensionProperties: {
          range: {
            sheetId: diarioId,
            dimension: 'COLUMNS',
            startIndex: 3,
            endIndex: 5,
          },
          properties: { pixelSize: 175 },
          fields: 'pixelSize',
        },
      },
      {
        updateDimensionProperties: {
          range: {
            sheetId: diarioId,
            dimension: 'COLUMNS',
            startIndex: 5,
            endIndex: 6,
          },
          properties: { pixelSize: 120 },
          fields: 'pixelSize',
        },
      },
      {
        updateDimensionProperties: {
          range: {
            sheetId: diarioId,
            dimension: 'COLUMNS',
            startIndex: 6,
            endIndex: 7,
          },
          properties: { pixelSize: 95 },
          fields: 'pixelSize',
        },
      }
    );
  }

  if (!mpInitialized && mpId !== undefined) {
    valueUpdates.push({
      range: `${SHEET_MP}!A1:M1`,
      values: [
        [
          'ID_Importacion',
          'Fecha_Jornada',
          'Archivo_PDF',
          'MP_Saldo_Inicial',
          'MP_Entradas',
          'MP_Salidas',
          'MP_Saldo_Final',
          'Tipo_Movimiento',
          'Fecha_Mov',
          'Descripcion',
          'Referencia',
          'Monto_Movimiento',
          'Importado_En',
        ],
      ],
    });
    formatRequests.push({
      repeatCell: {
        range: {
          sheetId: mpId,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: 13,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 0.945, green: 0.96, blue: 0.976 },
            textFormat: { bold: true },
          },
        },
        fields: 'userEnteredFormat(backgroundColor,textFormat.bold)',
      },
    });
  }

  if (!histInitialized && histId !== undefined) {
    valueUpdates.push({
      range: `${SHEET_HISTORIAL}!A1:Q1`,
      values: [
        [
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
          'Cant_Gastos_Ef',
          'Archivo_PDF_MP',
          'Cerrado_En',
        ],
      ],
    });
    formatRequests.push({
      repeatCell: {
        range: {
          sheetId: histId,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: 17,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 0.945, green: 0.96, blue: 0.976 },
            textFormat: { bold: true },
          },
        },
        fields: 'userEnteredFormat(backgroundColor,textFormat.bold)',
      },
    });
  }

  if (formatRequests.length > 0) {
    await googleApiFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requests: formatRequests }),
      }
    );
  }

  if (valueUpdates.length > 0) {
    await googleApiFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          valueInputOption: 'RAW',
          data: valueUpdates,
        }),
      }
    );
  }

  if (!diarioInitialized) {
    await ensureDailyFormulasDirect(accessToken, spreadsheetId, meta.properties?.locale);
  }

  return meta;
}

export async function createDriveWorkspace(
  accessToken: string,
  initialDaily?: DailyControlState
): Promise<{
  folder: DriveFileItem;
  spreadsheet: DriveFileItem;
}> {
  const existing = await findWorkspaceFolderAndSheet(accessToken);

  let folder = existing.folder;
  if (!folder) {
    const folderRes = await googleApiFetch(
      'https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,modifiedTime,webViewLink',
      accessToken,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: WORKSPACE_FOLDER_NAME,
          mimeType: 'application/vnd.google-apps.folder',
        }),
      }
    );
    folder = (await folderRes.json()) as DriveFileItem;
  }

  let spreadsheet = existing.spreadsheet;
  if (!spreadsheet) {
    const sheetRes = await googleApiFetch(
      'https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,modifiedTime,webViewLink,parents',
      accessToken,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: WORKSPACE_SHEET_NAME,
          mimeType: 'application/vnd.google-apps.spreadsheet',
          parents: [folder.id],
        }),
      }
    );
    spreadsheet = (await sheetRes.json()) as DriveFileItem;
  }

  await ensureSpreadsheetStructureDirect(accessToken, spreadsheet.id);

  // Si había datos cargados en Modo Local (ej. ventas o MP), copiarlos si la hoja estaba vacía
  if (
    initialDaily &&
    (initialDaily.efectivoInicial > 0 ||
      initialDaily.ventasEfectivo > 0 ||
      initialDaily.gastosEfectivo.length > 0 ||
      initialDaily.mp.archivoNombre !== '')
  ) {
    await saveCashDirect(accessToken, spreadsheet.id, initialDaily);
    if (initialDaily.mp.archivoNombre) {
      await saveMpImportDirect(accessToken, spreadsheet.id, initialDaily.mp);
    }
  }

  return { folder, spreadsheet };
}

export async function readDirectSheetsState(
  accessToken: string,
  spreadsheetId: string
): Promise<FullBridgeState> {
  await ensureSpreadsheetStructureDirect(accessToken, spreadsheetId);

  const params = new URLSearchParams();
  params.append('ranges', `${SHEET_DIARIO}!A1:B20`);
  params.append('ranges', `${SHEET_DIARIO}!D5:G104`);
  params.append('ranges', `${SHEET_MP}!A2:M5000`);
  params.append('ranges', `${SHEET_HISTORIAL}!A2:Q5000`);
  params.append('valueRenderOption', 'UNFORMATTED_VALUE');
  params.append('dateTimeRenderOption', 'FORMATTED_STRING');

  const res = await googleApiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values:batchGet?${params.toString()}`,
    accessToken
  );
  const json = (await res.json()) as {
    valueRanges?: Array<{ values?: unknown[][] }>;
  };

  const diarioColAB = json.valueRanges?.[0]?.values ?? [];
  const gastosRows = json.valueRanges?.[1]?.values ?? [];
  const mpRows = json.valueRanges?.[2]?.values ?? [];
  const histRows = json.valueRanges?.[3]?.values ?? [];

  const cellB = (row1Based: number): unknown =>
    diarioColAB[row1Based - 1]?.[1] ?? '';

  const fecha = sanitizePlainDate(cellB(2));
  const efectivoInicial = toNumber(cellB(4));
  const ventasEfectivo = toNumber(cellB(5));
  const realRaw = cellB(8);
  const efectivoReal =
    realRaw === '' || realRaw === null || realRaw === undefined
      ? null
      : toNumber(realRaw);

  const mpSaldoInicial = toNumber(cellB(12));
  const mpEntradas = toNumber(cellB(13));
  const mpSalidas = toNumber(cellB(14));
  const mpSaldoFinal = toNumber(cellB(15));
  const archivoPdf = String(cellB(16) ?? '').trim();
  const ultimaActualizacion = String(cellB(18) ?? '').trim();
  const importadoEn = String(cellB(19) ?? '').trim();
  const savedImportId = String(cellB(20) ?? '').trim();

  const gastosEfectivo: ExpenseItem[] = [];
  for (let i = 0; i < gastosRows.length; i++) {
    const row = gastosRows[i] ?? [];
    const comercio = String(row[0] ?? '').trim();
    const concepto = String(row[1] ?? '').trim();
    const monto = toNumber(row[2]);
    const hora = String(row[3] ?? '').trim();
    if (comercio !== '' || monto > 0) {
      gastosEfectivo.push({
        id: `ef-${i + 1}`,
        comercio: comercio || 'Gasto sin nombre',
        concepto,
        monto,
        hora,
      });
    }
  }

  let latestImportId = savedImportId;
  if (!latestImportId && archivoPdf) {
    for (let r = mpRows.length - 1; r >= 0; r--) {
      if (String(mpRows[r]?.[2] ?? '').trim() === archivoPdf) {
        latestImportId = String(mpRows[r]?.[0] ?? '').trim();
        break;
      }
    }
  }

  const movimientosMp: MpMovement[] = [];
  if (latestImportId) {
    for (let k = 0; k < mpRows.length; k++) {
      const row = mpRows[k] ?? [];
      if (
        String(row[0] ?? '').trim() === latestImportId &&
        String(row[7] ?? '').trim() !== 'resumen'
      ) {
        movimientosMp.push({
          id: `mp-row-${k + 1}`,
          fecha: sanitizePlainDate(row[8] || fecha),
          descripcion: String(row[9] ?? '').trim(),
          referencia: String(row[10] ?? '').trim(),
          tipo: String(row[7] ?? '').trim() === 'salida' ? 'salida' : 'entrada',
          monto: toNumber(row[11]),
        });
      }
    }
  }

  const history: ClosureRecord[] = [];
  const startHist = Math.max(0, histRows.length - 80);
  for (let h = histRows.length - 1; h >= startHist; h--) {
    const row = histRows[h] ?? [];
    const id = String(row[0] ?? '').trim();
    if (!id) continue;
    const estadoRaw = String(row[8] ?? '').trim();
    const estadoArqueo: ClosureRecord['estadoArqueo'] =
      estadoRaw === 'Faltante'
        ? 'Faltante'
        : estadoRaw === 'Sobrante'
        ? 'Sobrante'
        : 'Cuadrado OK';

    history.push({
      id,
      fecha: sanitizePlainDate(row[1]),
      efectivoInicial: toNumber(row[2]),
      ventasEfectivo: toNumber(row[3]),
      totalGastosEfectivo: toNumber(row[4]),
      cierreTeoricoEfectivo: toNumber(row[5]),
      efectivoReal: toNumber(row[6]),
      desvioEfectivo: toNumber(row[7]),
      estadoArqueo,
      mpSaldoInicial: toNumber(row[9]),
      mpEntradas: toNumber(row[10]),
      mpSalidas: toNumber(row[11]),
      mpSaldoFinal: toNumber(row[12]),
      totalConsolidado: toNumber(row[13]),
      cantidadGastosEfectivo: Number(row[14] ?? 0),
      archivoPdfMp: String(row[15] ?? '').trim(),
      cerradoEn: String(row[16] ?? '').trim(),
    });
  }

  return {
    daily: {
      fecha,
      efectivoInicial,
      ventasEfectivo,
      gastosEfectivo,
      efectivoReal,
      mp: {
        fecha,
        archivoNombre: archivoPdf,
        saldoInicial: mpSaldoInicial,
        entradas: mpEntradas,
        salidas: mpSalidas,
        saldoFinal: mpSaldoFinal,
        movimientos: movimientosMp,
        importadoEn,
      },
      ultimaActualizacion,
    },
    history,
    source: 'drive_sheets',
  };
}

export async function saveCashDirect(
  accessToken: string,
  spreadsheetId: string,
  daily: DailyControlState
): Promise<FullBridgeState> {
  const meta = await ensureSpreadsheetStructureDirect(accessToken, spreadsheetId);
  const safeFecha = isValidPlainDate(daily.fecha) ? daily.fecha : getTodayPlainDate();
  const realValue =
    daily.efectivoReal === null || !Number.isFinite(daily.efectivoReal)
      ? ''
      : round2(daily.efectivoReal);

  // Limpiar tabla de gastos D5:G104 conservando formatos/validaciones
  await googleApiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(`${SHEET_DIARIO}!D5:G104`)}:clear`,
    accessToken,
    { method: 'POST' }
  );

  const dataUpdates: Array<{ range: string; values: unknown[][] }> = [
    { range: `${SHEET_DIARIO}!B2`, values: [[safeFecha]] },
    {
      range: `${SHEET_DIARIO}!B4:B5`,
      values: [[round2(daily.efectivoInicial)], [round2(daily.ventasEfectivo)]],
    },
    { range: `${SHEET_DIARIO}!B8`, values: [[realValue]] },
    { range: `${SHEET_DIARIO}!B18`, values: [[nowTimestamp()]] },
  ];

  const gastosSlice = daily.gastosEfectivo.slice(0, 100);
  if (gastosSlice.length > 0) {
    dataUpdates.push({
      range: `${SHEET_DIARIO}!D5:G${4 + gastosSlice.length}`,
      values: gastosSlice.map((g) => [
        g.comercio.trim(),
        g.concepto.trim(),
        round2(g.monto),
        g.hora.trim(),
      ]),
    });
  }

  await googleApiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data: dataUpdates,
      }),
    }
  );

  await ensureDailyFormulasDirect(accessToken, spreadsheetId, meta.properties?.locale);
  return readDirectSheetsState(accessToken, spreadsheetId);
}

export async function saveMpImportDirect(
  accessToken: string,
  spreadsheetId: string,
  mp: MpSummary
): Promise<FullBridgeState> {
  const meta = await ensureSpreadsheetStructureDirect(accessToken, spreadsheetId);
  const fecha = isValidPlainDate(mp.fecha) ? mp.fecha : getTodayPlainDate();
  const archivoNombre = String(mp.archivoNombre || 'resumen_mp.pdf').trim();
  const saldoInicial = round2(mp.saldoInicial);
  const entradas = round2(mp.entradas);
  const salidas = round2(mp.salidas);
  const saldoFinal = round2(mp.saldoFinal);
  const importadoEn = nowTimestamp();
  const importId = `MP-${importadoEn.replace(/[-:\s]/g, '')}`;

  const rows: unknown[][] =
    mp.movimientos.length === 0
      ? [
          [
            importId,
            fecha,
            archivoNombre,
            saldoInicial,
            entradas,
            salidas,
            saldoFinal,
            'resumen',
            fecha,
            'Resumen diario importado sin desglose de líneas',
            '',
            0,
            importadoEn,
          ],
        ]
      : mp.movimientos.map((m) => [
          importId,
          fecha,
          archivoNombre,
          saldoInicial,
          entradas,
          salidas,
          saldoFinal,
          m.tipo === 'salida' ? 'salida' : 'entrada',
          sanitizePlainDate(m.fecha || fecha),
          String(m.descripcion || '').trim(),
          String(m.referencia || '').trim(),
          round2(m.monto),
          importadoEn,
        ]);

  await googleApiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(
      `${SHEET_MP}!A:M`
    )}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ values: rows }),
    }
  );

  await googleApiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data: [
          {
            range: `${SHEET_DIARIO}!B12:B16`,
            values: [
              [saldoInicial],
              [entradas],
              [salidas],
              [saldoFinal],
              [archivoNombre],
            ],
          },
          {
            range: `${SHEET_DIARIO}!B18:B20`,
            values: [[importadoEn], [importadoEn], [importId]],
          },
          {
            range: `${SHEET_DIARIO}!A20`,
            values: [['ID Importación MP']],
          },
        ],
      }),
    }
  );

  await ensureDailyFormulasDirect(accessToken, spreadsheetId, meta.properties?.locale);
  return readDirectSheetsState(accessToken, spreadsheetId);
}

export async function saveDayClosureDirect(
  accessToken: string,
  spreadsheetId: string,
  daily: DailyControlState
): Promise<FullBridgeState> {
  await ensureSpreadsheetStructureDirect(accessToken, spreadsheetId);
  const calc = calculateTreasury(daily);
  const fecha = isValidPlainDate(daily.fecha) ? daily.fecha : getTodayPlainDate();
  const efectivoReal =
    daily.efectivoReal !== null && Number.isFinite(daily.efectivoReal)
      ? round2(daily.efectivoReal)
      : calc.cierreTeorico;
  const desvio = round2(efectivoReal - calc.cierreTeorico);
  const estadoArqueo: ClosureRecord['estadoArqueo'] =
    Math.abs(desvio) < 0.01 ? 'Cuadrado OK' : desvio < 0 ? 'Faltante' : 'Sobrante';
  const cerradoEn = nowTimestamp();
  const cierreId = `CIE-${fecha.replace(/-/g, '')}-${cerradoEn
    .slice(11)
    .replace(/:/g, '')}`;

  const row = [
    cierreId,
    fecha,
    round2(daily.efectivoInicial),
    round2(daily.ventasEfectivo),
    calc.totalGastos,
    calc.cierreTeorico,
    efectivoReal,
    desvio,
    estadoArqueo,
    round2(daily.mp.saldoInicial),
    round2(daily.mp.entradas),
    round2(daily.mp.salidas),
    round2(daily.mp.saldoFinal),
    round2(efectivoReal + round2(daily.mp.saldoFinal)),
    daily.gastosEfectivo.length,
    daily.mp.archivoNombre,
    cerradoEn,
  ];

  await googleApiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(
      `${SHEET_HISTORIAL}!A:Q`
    )}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ values: [row] }),
    }
  );

  return readDirectSheetsState(accessToken, spreadsheetId);
}

export async function startNewDayDirect(
  accessToken: string,
  spreadsheetId: string,
  newDate: string,
  carryEfectivoInicial: number,
  carryMpInicial: number
): Promise<FullBridgeState> {
  const meta = await ensureSpreadsheetStructureDirect(accessToken, spreadsheetId);
  const safeNewDate = isValidPlainDate(newDate) ? newDate : getTodayPlainDate();
  const safeEf = round2(carryEfectivoInicial);
  const safeMp = round2(carryMpInicial);
  const ts = nowTimestamp();

  await googleApiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(`${SHEET_DIARIO}!D5:G104`)}:clear`,
    accessToken,
    { method: 'POST' }
  );

  await googleApiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data: [
          { range: `${SHEET_DIARIO}!B2`, values: [[safeNewDate]] },
          { range: `${SHEET_DIARIO}!B4:B5`, values: [[safeEf], [0]] },
          { range: `${SHEET_DIARIO}!B8`, values: [['']] },
          {
            range: `${SHEET_DIARIO}!B12:B16`,
            values: [[safeMp], [0], [0], [safeMp], ['']],
          },
          { range: `${SHEET_DIARIO}!B18:B20`, values: [[ts], [''], ['']] },
        ],
      }),
    }
  );

  await ensureDailyFormulasDirect(accessToken, spreadsheetId, meta.properties?.locale);
  return readDirectSheetsState(accessToken, spreadsheetId);
}

export async function deleteDayClosureDirect(
  accessToken: string,
  spreadsheetId: string,
  closureId: string
): Promise<FullBridgeState> {
  const targetId = closureId.trim();
  if (!targetId) {
    throw new Error('ID de cierre inválido.');
  }

  const meta = await ensureSpreadsheetStructureDirect(accessToken, spreadsheetId);
  const histSheet = (meta.sheets ?? []).find((s) => s.properties.title === SHEET_HISTORIAL);
  if (!histSheet) {
    throw new Error('No se encontró la pestaña Historial_Cierres.');
  }

  const colRes = await googleApiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(`${SHEET_HISTORIAL}!A2:A5000`)}?valueRenderOption=FORMATTED_VALUE`,
    accessToken
  );
  const colJson = (await colRes.json()) as { values?: unknown[][] };
  const rows = colJson.values ?? [];

  let rowIndex0Based = -1;
  for (let i = rows.length - 1; i >= 0; i--) {
    if (String(rows[i]?.[0] ?? '').trim() === targetId) {
      rowIndex0Based = i + 1; // +1 porque la fila 1 (índice 0) son los encabezados
      break;
    }
  }

  if (rowIndex0Based === -1) {
    throw new Error(`No se encontró el cierre ${targetId} en Historial_Cierres.`);
  }

  await googleApiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requests: [
          {
            deleteDimension: {
              range: {
                sheetId: histSheet.properties.sheetId,
                dimension: 'ROWS',
                startIndex: rowIndex0Based,
                endIndex: rowIndex0Based + 1,
              },
            },
          },
        ],
      }),
    }
  );

  return readDirectSheetsState(accessToken, spreadsheetId);
}
