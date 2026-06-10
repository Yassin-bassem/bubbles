import { useState } from 'react';
import { Download, Upload, DatabaseBackup, AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { toast } from 'sonner';
import {
  buildBackupZip,
  downloadBlob,
  restoreFromZip,
  restoreFromJson,
  RestoreReport,
} from '@/lib/backup';

const Backup = () => {
  const [downloading, setDownloading] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [reports, setReports] = useState<RestoreReport[] | null>(null);
  const [lastCounts, setLastCounts] = useState<Record<string, number> | null>(null);

  const handleDownload = async () => {
    setDownloading(true);
    try {
      const { blob, filename, counts } = await buildBackupZip();
      downloadBlob(blob, filename);
      setLastCounts(counts);
      toast.success('تم تنزيل النسخة الاحتياطية');
    } catch (e: any) {
      toast.error('فشل النسخ الاحتياطي: ' + (e.message || e));
    } finally {
      setDownloading(false);
    }
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    if (!confirm('هذا سيستعيد البيانات من الملف ويستبدل الصفوف الحالية بنفس الـ ID. متأكد؟')) return;
    setRestoring(true);
    setReports(null);
    const allReports: RestoreReport[] = [];
    try {
      for (const file of Array.from(files)) {
        const lower = file.name.toLowerCase();
        if (lower.endsWith('.zip')) {
          const r = await restoreFromZip(file);
          allReports.push(...r);
        } else if (lower.endsWith('.json')) {
          const r = await restoreFromJson(file);
          allReports.push(r);
        } else {
          toast.error(`نوع غير مدعوم: ${file.name}`);
        }
      }
      setReports(allReports);
      const hasError = allReports.some((r) => r.error);
      if (hasError) toast.error('تم الاسترجاع مع بعض الأخطاء');
      else toast.success('تم استرجاع البيانات بنجاح');
    } catch (e: any) {
      toast.error('فشل الاسترجاع: ' + (e.message || e));
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <DatabaseBackup className="h-7 w-7 text-primary" />
        <h1 className="text-2xl font-bold">النسخ الاحتياطي والاسترجاع</h1>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Download className="h-5 w-5" />
            تنزيل نسخة احتياطية كاملة
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            هينزل ملف ZIP فيه كل بيانات الموقع: المنتجات، الطلبات، العملاء، العربون، المصاريف،
            تنبيهات المخزون، الموظفين، والنسخ. جوه الملف هتلاقي:
          </p>
          <ul className="text-sm text-muted-foreground list-disc pr-6 space-y-1">
            <li><code>tables/&lt;table&gt;.json</code> — كل جدول لوحده (يُستخدم للاسترجاع)</li>
            <li><code>by-version/&lt;version&gt;/&lt;table&gt;.json</code> — نفس البيانات مقسمة لكل نسخة</li>
            <li><code>global/</code> — الموظفين والنسخ</li>
            <li><code>manifest.json</code> + <code>README.txt</code> — وصف الملف</li>
          </ul>
          <Button onClick={handleDownload} disabled={downloading} className="gap-2">
            {downloading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            تنزيل النسخة الاحتياطية
          </Button>
          {lastCounts && (
            <div className="text-sm bg-muted/50 rounded-lg p-3 space-y-1">
              <div className="font-semibold mb-2">عدد الصفوف في آخر نسخة:</div>
              {Object.entries(lastCounts).map(([k, v]) => (
                <div key={k} className="flex justify-between">
                  <span>{k}</span>
                  <span className="font-mono">{v}</span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Upload className="h-5 w-5" />
            استرجاع البيانات من ملف
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex gap-3 items-start p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-sm">
            <AlertTriangle className="h-5 w-5 flex-shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold mb-1">تحذير:</p>
              <p>الاسترجاع هيستبدل أي صف موجود بنفس الـ ID. الصفوف اللي مش في الملف مش هتتمسح.</p>
            </div>
          </div>

          <p className="text-sm text-muted-foreground">
            ارفع ملف ZIP كامل، أو ملف JSON واحد لجدول معين (الاسم لازم يطابق اسم الجدول، مثلاً
            <code className="mx-1">orders.json</code>).
          </p>

          <label className="block">
            <input
              type="file"
              accept=".zip,.json,application/zip,application/json"
              multiple
              disabled={restoring}
              className="block w-full text-sm file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:bg-primary file:text-primary-foreground hover:file:bg-primary/90 file:cursor-pointer cursor-pointer"
              onChange={(e) => {
                handleFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </label>

          {restoring && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              جاري الاسترجاع...
            </div>
          )}

          {reports && reports.length > 0 && (
            <div className="border rounded-lg overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-muted">
                  <tr>
                    <th className="p-2 text-right">الجدول</th>
                    <th className="p-2 text-right">الصفوف</th>
                    <th className="p-2 text-right">تم استرجاعها</th>
                    <th className="p-2 text-right">الحالة</th>
                  </tr>
                </thead>
                <tbody>
                  {reports.map((r, i) => (
                    <tr key={i} className="border-t">
                      <td className="p-2 font-mono">{r.table}</td>
                      <td className="p-2">{r.attempted}</td>
                      <td className="p-2">{r.restored}</td>
                      <td className="p-2">
                        {r.error ? (
                          <span className="text-destructive flex items-center gap-1">
                            <AlertTriangle className="h-4 w-4" /> {r.error}
                          </span>
                        ) : (
                          <span className="text-emerald-600 flex items-center gap-1">
                            <CheckCircle2 className="h-4 w-4" /> تم
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default Backup;