import JSZip from 'jszip';
import { supabase } from '@/integrations/supabase/client';

// Tables ordered for restore (parents before children to satisfy FKs)
export const BACKUP_TABLES = [
  'versions',
  'staff_members',
  'customers',
  'products',
  'orders',
  'order_items',
  'deposits',
  'expenses',
  'stock_alerts',
] as const;

export type BackupTable = (typeof BACKUP_TABLES)[number];

// Tables that have a version_id column (used for per-version splitting)
const VERSIONED_TABLES: BackupTable[] = [
  'customers',
  'products',
  'orders',
  'order_items',
  'deposits',
  'expenses',
  'stock_alerts',
];

function safeName(s: string): string {
  return (s || 'unknown').replace(/[^\w\-\u0600-\u06FF]+/g, '_').slice(0, 60);
}

function todayStamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

async function fetchAll(table: string): Promise<any[]> {
  const pageSize = 1000;
  let from = 0;
  const all: any[] = [];
  // Use range pagination to handle large tables
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const { data, error } = await supabase
      .from(table as any)
      .select('*')
      .range(from, from + pageSize - 1);
    if (error) throw new Error(`${table}: ${error.message}`);
    const rows = (data as any[]) || [];
    all.push(...rows);
    if (rows.length < pageSize) break;
    from += pageSize;
  }
  return all;
}

export interface BackupResult {
  blob: Blob;
  filename: string;
  counts: Record<string, number>;
}

export async function buildBackupZip(): Promise<BackupResult> {
  const zip = new JSZip();
  const data: Record<string, any[]> = {};
  const counts: Record<string, number> = {};

  for (const table of BACKUP_TABLES) {
    const rows = await fetchAll(table);
    data[table] = rows;
    counts[table] = rows.length;
    zip.file(`tables/${table}.json`, JSON.stringify(rows, null, 2));
  }

  // Per-version split
  const versions = (data['versions'] || []) as Array<{ id: string; name: string }>;
  for (const v of versions) {
    const folder = `by-version/${safeName(v.name)}__${v.id.slice(0, 8)}`;
    zip.file(
      `${folder}/_version.json`,
      JSON.stringify(v, null, 2)
    );
    for (const table of VERSIONED_TABLES) {
      const rows = (data[table] || []).filter((r: any) => r.version_id === v.id);
      zip.file(`${folder}/${table}.json`, JSON.stringify(rows, null, 2));
    }
  }

  // Global (non-versioned) tables for convenience
  zip.file(`global/staff_members.json`, JSON.stringify(data['staff_members'] || [], null, 2));
  zip.file(`global/versions.json`, JSON.stringify(data['versions'] || [], null, 2));

  const manifest = {
    generated_at: new Date().toISOString(),
    schema_version: 1,
    app: 'Bubbles Kids Wear',
    tables: BACKUP_TABLES,
    versioned_tables: VERSIONED_TABLES,
    counts,
    versions: versions.map((v) => ({ id: v.id, name: v.name })),
    layout: {
      'tables/<table>.json': 'كل الصفوف في الجدول (يستخدم عند الاسترجاع)',
      'by-version/<version>/<table>.json': 'نفس البيانات لكن مقسمة لكل نسخة (للقراءة فقط)',
      'global/*.json': 'الجداول اللي مالهاش version (موظفين والنسخ)',
    },
  };
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));

  const readme = [
    'Bubbles Kids Wear - Backup Archive',
    '===================================',
    `Generated: ${manifest.generated_at}`,
    '',
    'Restore: use the same Backup tab in the admin panel and upload either:',
    '  - this .zip file (full restore)',
    '  - a single tables/<table>.json file (restore only that table)',
    '',
    'Folders:',
    ' - tables/   <- authoritative data used for restore',
    ' - by-version/  <- same rows split per version (read-only convenience)',
    ' - global/   <- non-versioned tables',
    '',
    'Row counts:',
    ...Object.entries(counts).map(([k, v]) => `  ${k}: ${v}`),
  ].join('\n');
  zip.file('README.txt', readme);

  const blob = await zip.generateAsync({ type: 'blob' });
  const filename = `bubbles-backup-${todayStamp()}.zip`;
  return { blob, filename, counts };
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- Restore ----------

export interface RestoreReport {
  table: BackupTable;
  attempted: number;
  restored: number;
  error?: string;
}

async function upsertRows(table: BackupTable, rows: any[]): Promise<number> {
  if (!rows || rows.length === 0) return 0;
  const chunkSize = 200;
  let total = 0;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const { error } = await supabase
      .from(table as any)
      .upsert(chunk as any, { onConflict: 'id' });
    if (error) throw new Error(error.message);
    total += chunk.length;
  }
  return total;
}

/** Restore a full zip archive (or any subset of tables/*.json found inside). */
export async function restoreFromZip(file: File): Promise<RestoreReport[]> {
  const zip = await JSZip.loadAsync(file);
  const tablesData: Partial<Record<BackupTable, any[]>> = {};

  for (const table of BACKUP_TABLES) {
    const entry = zip.file(`tables/${table}.json`);
    if (entry) {
      try {
        const text = await entry.async('string');
        tablesData[table] = JSON.parse(text);
      } catch (e) {
        tablesData[table] = [];
      }
    }
  }

  const reports: RestoreReport[] = [];
  for (const table of BACKUP_TABLES) {
    const rows = tablesData[table];
    if (!rows) continue;
    const report: RestoreReport = { table, attempted: rows.length, restored: 0 };
    try {
      report.restored = await upsertRows(table, rows);
    } catch (e: any) {
      report.error = e.message || String(e);
    }
    reports.push(report);
  }
  return reports;
}

/** Restore a single JSON file. Table is inferred from filename if possible. */
export async function restoreFromJson(
  file: File,
  tableOverride?: BackupTable
): Promise<RestoreReport> {
  const text = await file.text();
  const rows = JSON.parse(text);
  if (!Array.isArray(rows)) throw new Error('الملف لازم يكون JSON عبارة عن مصفوفة');

  let table = tableOverride;
  if (!table) {
    const base = file.name.replace(/\.json$/i, '');
    if ((BACKUP_TABLES as readonly string[]).includes(base)) {
      table = base as BackupTable;
    } else {
      throw new Error(
        `مش قادر أحدد الجدول من اسم الملف "${file.name}". سمّي الملف بنفس اسم الجدول مثلاً orders.json`
      );
    }
  }

  const report: RestoreReport = { table, attempted: rows.length, restored: 0 };
  try {
    report.restored = await upsertRows(table, rows);
  } catch (e: any) {
    report.error = e.message || String(e);
  }
  return report;
}

// ---------- Auto-backup (desktop only, once/day) ----------

const LAST_BACKUP_KEY = 'bubbles_last_backup_date';

function isDesktopDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isMobileUA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Tablet/i.test(ua);
  const hasTouch = 'ontouchstart' in window || (navigator.maxTouchPoints || 0) > 1;
  const isWide = window.innerWidth >= 1024;
  return !isMobileUA && !hasTouch && isWide;
}

export async function runDailyBackupIfDesktop(): Promise<void> {
  try {
    if (!isDesktopDevice()) return;
    const today = todayStamp();
    if (localStorage.getItem(LAST_BACKUP_KEY) === today) return;
    localStorage.setItem(LAST_BACKUP_KEY, today);
    const { blob, filename } = await buildBackupZip();
    downloadBlob(blob, filename);
  } catch (e) {
    console.error('Auto backup failed:', e);
  }
}