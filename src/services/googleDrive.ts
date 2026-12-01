export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  parents?: string[];
  trashed?: boolean;
}

export type DriveFileFilter = 'all' | 'pdf' | 'spreadsheets' | 'backups';

export const DRIVE_BACKUP_FOLDER_NAME = 'Control_Movimientos_Internos_Respaldos';

export class DriveAuthError extends Error {
  constructor(message = 'Tu sesión de Google Drive expiró. Volvé a iniciar sesión.') {
    super(message);
    this.name = 'DriveAuthError';
  }
}

async function driveFetch(url: string, accessToken: string, init?: RequestInit): Promise<Response> {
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
      const errBody = (await res.json()) as { error?: { message?: string } };
      details = errBody?.error?.message || '';
    } catch {
      // Ignorar parseo de error
    }
    throw new Error(
      details
        ? `Error de Google Drive (${res.status}): ${details}`
        : `Error HTTP ${res.status} al operar con Google Drive.`
    );
  }

  return res;
}

function escapeDriveQueryString(input: string): string {
  return input.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export async function findBackupFolder(accessToken: string): Promise<DriveFileItem | null> {
  const q = `name = '${escapeDriveQueryString(
    DRIVE_BACKUP_FOLDER_NAME
  )}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const params = new URLSearchParams({
    q,
    fields: 'files(id,name,mimeType,modifiedTime,webViewLink)',
    pageSize: '1',
    spaces: 'drive',
  });
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    accessToken
  );
  const data = (await res.json()) as { files?: DriveFileItem[] };
  return data.files?.[0] ?? null;
}

export async function ensureBackupFolder(accessToken: string): Promise<DriveFileItem> {
  const existing = await findBackupFolder(accessToken);
  if (existing) return existing;

  const res = await driveFetch('https://www.googleapis.com/drive/v3/files', accessToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: DRIVE_BACKUP_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });
  return (await res.json()) as DriveFileItem;
}

export async function listDriveFiles(
  accessToken: string,
  options: { filter?: DriveFileFilter; searchQuery?: string } = {}
): Promise<DriveFileItem[]> {
  const { filter = 'all', searchQuery = '' } = options;
  const clauses: string[] = ['trashed = false'];

  if (filter === 'pdf') {
    clauses.push("mimeType = 'application/pdf'");
  } else if (filter === 'spreadsheets') {
    clauses.push("mimeType = 'application/vnd.google-apps.spreadsheet'");
  } else if (filter === 'backups') {
    const folder = await findBackupFolder(accessToken);
    if (!folder) return [];
    clauses.push(`'${escapeDriveQueryString(folder.id)}' in parents`);
  }

  const trimmed = searchQuery.trim();
  if (trimmed) {
    clauses.push(`name contains '${escapeDriveQueryString(trimmed)}'`);
  }

  const params = new URLSearchParams({
    q: clauses.join(' and '),
    orderBy: 'modifiedTime desc',
    pageSize: '50',
    fields: 'files(id,name,mimeType,size,modifiedTime,webViewLink,parents,trashed)',
    spaces: 'drive',
  });

  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    accessToken
  );
  const data = (await res.json()) as { files?: DriveFileItem[] };
  return Array.isArray(data.files) ? data.files : [];
}

export async function findSpreadsheetByName(
  accessToken: string,
  name = 'Control_Movimientos_Internos'
): Promise<DriveFileItem | null> {
  const q = `name contains '${escapeDriveQueryString(
    name
  )}' and mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false`;
  const params = new URLSearchParams({
    q,
    orderBy: 'modifiedTime desc',
    pageSize: '1',
    fields: 'files(id,name,mimeType,modifiedTime,webViewLink)',
    spaces: 'drive',
  });
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    accessToken
  );
  const data = (await res.json()) as { files?: DriveFileItem[] };
  return data.files?.[0] ?? null;
}

export async function downloadDriveFileAsBlob(
  accessToken: string,
  fileId: string
): Promise<Blob> {
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    accessToken
  );
  return res.blob();
}

export async function uploadFileToDrive(
  accessToken: string,
  params: {
    name: string;
    mimeType: string;
    content: Blob | string;
    parentFolderId?: string;
    description?: string;
  }
): Promise<DriveFileItem> {
  const metadata: Record<string, unknown> = {
    name: params.name,
    mimeType: params.mimeType,
  };
  if (params.parentFolderId) {
    metadata.parents = [params.parentFolderId];
  }
  if (params.description) {
    metadata.description = params.description;
  }

  const blobContent =
    typeof params.content === 'string'
      ? new Blob([params.content], { type: params.mimeType })
      : params.content;

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' })
  );
  form.append('file', blobContent);

  const res = await driveFetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime,webViewLink,parents',
    accessToken,
    {
      method: 'POST',
      body: form,
    }
  );
  return (await res.json()) as DriveFileItem;
}

export async function renameDriveFile(
  accessToken: string,
  fileId: string,
  newName: string
): Promise<DriveFileItem> {
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      fileId
    )}?fields=id,name,mimeType,size,modifiedTime,webViewLink,parents`,
    accessToken,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName.trim() }),
    }
  );
  return (await res.json()) as DriveFileItem;
}

export async function trashDriveFile(
  accessToken: string,
  fileId: string
): Promise<void> {
  await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    accessToken,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed: true }),
    }
  );
}

export async function deleteDriveFilePermanently(
  accessToken: string,
  fileId: string
): Promise<void> {
  await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    accessToken,
    {
      method: 'DELETE',
    }
  );
}
