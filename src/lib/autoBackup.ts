import { supabase } from '@/integrations/supabase/client';

const TABLES = [
  'customers',
  'deposits',
  'expenses',
  'order_items',
  'orders',
  'products',
  'staff_members',
  'stock_alerts',
  'versions',
] as const;

const STORAGE_KEY = 'bubbles_last_backup_date';

function isDesktopDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isMobileUA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Tablet/i.test(ua);
  const hasTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 1;
  const isWide = window.innerWidth >= 1024;
  return !isMobileUA && !hasTouch && isWide;
}

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export async function runDailyBackupIfDesktop(): Promise<void> {
  try {
    if (!isDesktopDevice()) return;
    const today = todayKey();
    if (localStorage.getItem(STORAGE_KEY) === today) return;
    // Mark early to avoid double-trigger from React StrictMode
    localStorage.setItem(STORAGE_KEY, today);

    const backup: Record<string, unknown> = {
      generated_at: new Date().toISOString(),
      version: 1,
    };

    for (const table of TABLES) {
      const { data, error } = await supabase.from(table as any).select('*');
      if (error) {
        console.error(`Backup failed for ${table}:`, error);
        backup[table] = { error: error.message };
      } else {
        backup[table] = data;
      }
    }

    const blob = new Blob([JSON.stringify(backup, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bubbles-backup-${today}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (e) {
    console.error('Auto backup error:', e);
  }
}