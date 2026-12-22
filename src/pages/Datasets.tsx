import { DataHub } from '../components/DataHub';
import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CircleAlert, Database, FileJson, PlusCircle, Search, Trash2, TriangleAlert, Upload, X,
} from 'lucide-react';
import { Button, Card, EmptyState, Progress, Tag } from '../components/ui';
import { localize } from '../i18n';
import type { DatasetReport } from '../shared/types';
import { cx, errorMessage, formatNumber, relativeTime } from '../shared/utils';
import { api } from '../services/bridge';
import { useAppStore } from '../store/useAppStore';
import { askConfirm, toast } from '../store/useUiStore';

function qualityTone(quality: number): 'success' | 'warning' | 'danger' {
  if (quality >= 80) return 'success';
  if (quality >= 50) return 'warning';
  return 'danger';
}

function qualityLabel(quality: number): string {
  if (quality >= 80) return 'جودة ممتازة';
  if (quality >= 50) return 'تحتاج مراجعة';
  return 'جودة منخفضة';
}

export function Datasets() {
  const navigate = useNavigate();
  const datasets = useAppStore((state) => state.datasets).filter(d=>!d.kind||d.kind==='train');
  const addDataset = useAppStore((state) => state.addDataset);
  const removeDataset = useAppStore((state) => state.removeDataset);

  const [importing, setImporting] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [query, setQuery] = useState('');
  const [recentAt, setRecentAt] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const totals = useMemo(() => {
    const rows = datasets.reduce((sum, item) => sum + item.rows, 0);
    const invalid = datasets.reduce((sum, item) => sum + item.invalid, 0);
    const duplicates = datasets.reduce((sum, item) => sum + item.duplicates, 0);
    const avg = datasets.length ? Math.round(datasets.reduce((sum, item) => sum + item.quality, 0) / datasets.length) : 0;
    return { rows, invalid, duplicates, avg };
  }, [datasets]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return datasets;
    return datasets.filter((item) => item.name.toLowerCase().includes(q) || item.path.toLowerCase().includes(q));
  }, [datasets, query]);

  const importAndAnalyze = async (pickedPaths: string[]) => {
    if (!pickedPaths.length) return;
    setImporting(true);
    let added = 0;
    let failed = 0;
    let lastError = '';
    try {
      let targets: string[] = [];
      try {
        targets = await api.importFiles(pickedPaths);
      } catch (error) {
        lastError = errorMessage(error);
        targets = pickedPaths;
      }
      for (const target of targets) {
        try {
          const report = await api.analyze(target);
          addDataset(report);
          added += 1;
        } catch (error) {
          failed += 1;
          lastError = errorMessage(error);
        }
      }
      if (added > 0) {
        setRecentAt(Date.now());
        toast(`تم تحليل وإضافة ${added} ملف${failed ? ` (وتعذّر تحليل ${failed})` : ''}.`, failed ? 'info' : 'success');
      }
      if (failed > 0 && added === 0) {
        toast('تعذّر تحليل الملفات: ' + (lastError || 'صيغة غير مدعومة'), 'error');
      }
    } finally {
      setImporting(false);
    }
  };

  const pickFiles = async () => {
    if (importing) return;
    try {
      const picked = await api.pickDatasets();
      await importAndAnalyze(picked);
    } catch (error) {
      toast('تعذّر فتح نافذة اختيار الملفات: ' + errorMessage(error), 'error');
    }
  };

  const handleDrop = async (files: FileList | null) => {
    if (!files || !files.length || importing) return;
    const paths: string[] = [];
    Array.from(files).forEach((file) => {
      const path = api.pathFor(file);
      if (path && /\.(jsonl|json)$/i.test(path)) paths.push(path);
    });
    if (!paths.length) {
      toast('الصيغ المدعومة لبيانات التدريب: JSONL أو JSON فقط.', 'info');
      return;
    }
    await importAndAnalyze(paths);
  };

  const confirmRemove = (report: DatasetReport, index: number) => {
    askConfirm({
      title: `إزالة «${report.name}» من القائمة؟`,
      body: 'ستُزال بياناته التحليلية من قائمة مجموعات البيانات في التطبيق. الملف الأصلي في مجلد Datasets لن يُحذف (يمكنك حذفه من صفحة المكتبة).',
      confirmLabel: 'إزالة من القائمة',
      danger: true,
      onConfirm: () => {
        removeDataset(index);
        toast('أُزيلت مجموعة البيانات من القائمة.', 'info');
      },
    });
  };

  const useInProject = (path: string) => {
    navigate('/new', { state: { datasetPath: path } });
  };

  return (
    <div className="page-inner datasets-page">
      <div className="page-head">
        <div>
          <h1>مجموعات البيانات</h1>
          <p className="sub">ملفات التدريب الخاصة بك (JSONL / JSON). يحلّلها المحرّك المحلي فوراً ويكشف الصفوف التالفة والمكررة ومستوى الجودة.</p>
        </div>
        <div className="head-actions">
          <input
            ref={inputRef}
            type="file"
            accept=".jsonl,.json"
            multiple
            hidden
            onChange={(event) => {
              const files = event.target.files;
              void handleDrop(files);
              event.target.value = '';
            }}
          />
          <Button variant="primary" icon={Upload} loading={importing} onClick={() => void pickFiles()}>رفع ملفات</Button>
        </div>
      </div>

      <DataHub/>
      <div className="ds-top">
        <div
          className={cx('dropzone ds-drop', dragging && 'dragging', importing && 'busy')}
          onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => { event.preventDefault(); setDragging(false); void handleDrop(event.dataTransfer.files); }}
          onClick={() => void pickFiles()}
          role="button"
          tabIndex={0}
          onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') void pickFiles(); }}
        >
          <span className="ds-drop-ico"><Upload size={18} /></span>
          <div className="ds-drop-text">
            <b>{importing ? 'جارٍ تحليل الملفات…' : 'اسحب ملفات JSONL أو JSON إلى هنا، أو اضغط للاختيار'}</b>
            <span>تُنسخ الملفات إلى مجلد <code className="ltr">Datasets</code> داخل مساحة العمل ثم تُحلَّل تلقائياً وتُضاف إلى القائمة.</span>
          </div>
        </div>

        <div className="ds-stats">
          <div className="ds-stat"><small>ملفات محفوظة</small><b>{datasets.length}</b></div>
          <div className="ds-stat"><small>إجمالي الصفوف</small><b dir="ltr">{formatNumber(totals.rows)}</b></div>
          <div className="ds-stat"><small>متوسط الجودة</small><b dir="ltr">{datasets.length ? `${totals.avg}%` : '—'}</b></div>
          <div className="ds-stat"><small>صفوف تالفة / مكررة</small><b dir="ltr">{formatNumber(totals.invalid)} / {formatNumber(totals.duplicates)}</b></div>
        </div>
      </div>

      {datasets.length === 0 ? (
        <Card className="fill-card">
          <EmptyState
            icon={Database}
            title="لا توجد مجموعات بيانات بعد"
            text="ارفع ملف JSONL يحتوي أمثلة بصيغة prompt/response أو text — أو علّم النموذج مباشرة بالمحادثة دون ملفات."
            action={(
              <div className="row-actions center">
                <Button variant="primary" icon={Upload} loading={importing} onClick={() => void pickFiles()}>رفع ملفات JSONL</Button>
                <Button icon={PlusCircle} onClick={() => navigate('/new')}>إنشاء مشروع</Button>
              </div>
            )}
          />
        </Card>
      ) : (
        <Card className="ds-card" pad={false}>
          <div className="ds-card-head">
            <div className="ds-card-title">
              <span className="card-head-icon"><Database size={15} /></span>
              <h3>الملفات المحلَّلة</h3>
              <span className="card-head-hint">{filtered.length} من {datasets.length}{recentAt ? ` · آخر إضافة ${relativeTime(recentAt)}` : ''}</span>
            </div>
            <div className="search-box ds-search">
              <Search size={14} />
              <input placeholder="ابحث باسم الملف أو مساره…" value={query} onChange={(event) => setQuery(event.target.value)} />
              {query && <button type="button" onClick={() => setQuery('')} aria-label="مسح البحث"><X size={13} /></button>}
            </div>
          </div>

          <div className="ds-scroll">
            {filtered.length === 0 ? (
              <div className="ds-empty-row">لا توجد ملفات مطابقة لـ «{query}».</div>
            ) : (
              filtered.map((report) => {
                const originalIndex = datasets.findIndex((item) => item.path === report.path && item.name === report.name);
                const tone = qualityTone(report.quality);
                return (
                  <article className="ds-row" key={report.path}>
                    <div className="ds-file">
                      <span className="ds-file-ico"><FileJson size={18} /></span>
                      <div className="ds-file-text">
                        <div className="ds-file-name">
                          <b>{report.name}</b>
                          {report.engine === 'rust' && <Tag tone="silver">Rust</Tag>}
                          {report.engine && report.engine !== 'rust' && <Tag>JS</Tag>}
                          <Tag tone={tone}>{qualityLabel(report.quality)}</Tag>
                        </div>
                        <span className="ds-path ltr" title={report.path}>{report.path}</span>
                      </div>
                    </div>

                    <div className="ds-quality">
                      <div className="ds-quality-top">
                        <span>الجودة</span>
                        <b dir="ltr">{report.quality}%</b>
                      </div>
                      <Progress value={report.quality} tone={tone} />
                    </div>

                    <div className="ds-metrics">
                      <div><small>الصفوف</small><b dir="ltr">{formatNumber(report.rows)}</b></div>
                      <div className={report.invalid > 0 ? 'has-error' : undefined}><small>غير صالح</small><b dir="ltr">{formatNumber(report.invalid)}</b></div>
                      <div><small>فارغ</small><b dir="ltr">{formatNumber(report.empty)}</b></div>
                      <div><small>مكرر</small><b dir="ltr">{formatNumber(report.duplicates)}</b></div>
                    </div>

                    {report.firstError && (
                      <div className="ds-first-error">
                        <TriangleAlert size={13} />
                        <span>أول خطأ: {localize(report.firstError)}</span>
                      </div>
                    )}

                    <div className="ds-actions">
                      <Button size="sm" disabled={importing} onClick={async () => {
                        setImporting(true);
                        try {
                          const path = await api.studio<string>('clean', { source: report.path });
                          addDataset(await api.analyze(path));
                          toast('تم حفظ نسخة نظيفة بدون تكرار', 'success');
                        } catch (e) { toast(errorMessage(e), 'error'); }
                        finally { setImporting(false); }
                      }}>تنظيف وإزالة التكرار</Button>
                      <Button size="sm" variant="primary" icon={PlusCircle} onClick={() => useInProject(report.path)}>استخدام في مشروع</Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={Trash2}
                        className="btn-danger-ghost"
                        onClick={() => confirmRemove(report, originalIndex >= 0 ? originalIndex : datasets.indexOf(report))}
                        aria-label={`إزالة ${report.name}`}
                      />
                    </div>
                  </article>
                );
              })
            )}
          </div>

          <div className="ds-foot">
            <CircleAlert size={13} />
            <span>
              «استخدام في مشروع» يفتح معالج مشروع جديد مع تحديد هذا الملف تلقائياً في خطوة البيانات. الصيغ المدعومة: <b>JSONL / JSON</b> — أمثلة بصيغة <code className="ltr">{'{"prompt":"...","response":"..."}'}</code> أو <code className="ltr">{'{"text":"..."}'}</code>.
            </span>
          </div>
        </Card>
      )}
    </div>
  );
}
