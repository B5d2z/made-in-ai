import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BookOpen, Box, CircleAlert, Download, FolderKanban, FolderOpen, Library as LibraryIcon, RefreshCw, Rocket, Settings,
  Trash2, TriangleAlert, type LucideIcon,
} from 'lucide-react';
import { Button, Card, EmptyState, Spinner, Tag } from '../components/ui';
import type { LibraryData, LibraryItem } from '../shared/types';
import { cx, errorMessage, formatBytes, formatDate, relativeTime } from '../shared/utils';
import { api } from '../services/bridge';
import { useAppStore } from '../store/useAppStore';
import { askConfirm, toast } from '../store/useUiStore';

type SectionMeta = { label: string; desc: string; icon: LucideIcon; tone: string };

const SECTION_META: Record<string, SectionMeta> = {
  Projects: { label: 'المشاريع', desc: 'مجلد لكل مشروع: الإعدادات والبيانات والنموذج المدرَّب', icon: FolderKanban, tone: 'silver' },
  Downloads: { label: 'النماذج المنزَّلة', desc: 'نماذج Hugging Face المحمَّلة إلى جهازك عبر نافذة الاختيار', icon: Download, tone: 'info' },
  Datasets: { label: 'البيانات', desc: 'ملفات التدريب والمعرفة المنسوخة إلى مساحة العمل', icon: BookOpen, tone: 'success' },
  Exports: { label: 'النسخ المصدَّرة', desc: 'نماذج مصدَّرة لاستخدامها خارج التطبيق', icon: Rocket, tone: 'warn' },
};

function metaOf(name: string): SectionMeta {
  return SECTION_META[name] || { label: name, desc: 'مجلد داخل مساحة العمل', icon: Box, tone: 'silver' };
}

export function Library() {
  const navigate = useNavigate();
  const pruneProjectsUnder = useAppStore((state) => state.pruneProjectsUnder);

  const [data, setData] = useState<LibraryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState('Projects');
  const [busyPath, setBusyPath] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await api.libList();
      setData(result);
      if (result.sections.length && !result.sections.some((section) => section.name === active)) {
        setActive(result.sections[0].name);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [active]);

  useEffect(() => { void load(); }, [reloadKey]);

  const sections = data?.sections || [];
  const activeSection = sections.find((section) => section.name === active) || sections[0] || null;
  const totals = useMemo(() => {
    const map = new Map<string, { count: number; size: number }>();
    sections.forEach((section) => {
      map.set(section.name, {
        count: section.items.length,
        size: section.items.reduce((sum, item) => sum + item.size, 0),
      });
    });
    return map;
  }, [sections]);
  const allItems = sections.reduce((sum, section) => sum + section.items.length, 0);
  const allSize = sections.reduce((sum, section) => sum + section.items.reduce((inner, item) => inner + item.size, 0), 0);

  const refresh = () => setReloadKey((value) => value + 1);

  const openPath = async (target: string) => {
    try { await api.libOpen(target); } catch { toast('تعذّر فتح المجلد.', 'error'); }
  };

  const confirmDelete = (sectionName: string, item: LibraryItem) => {
    const isProject = sectionName === 'Projects';
    askConfirm({
      title: `حذف «${item.name}» نهائياً؟`,
      body: isProject
        ? 'سيُحذف مجلد المشروع وكل ما فيه (البيانات والنموذج المدرَّب) من القرص، وستُزال المشاريع المرتبطة به من قائمة مشاريعك. لا يمكن التراجع.'
        : `سيُحذف «${item.name}» (${formatBytes(item.size)}) من القرص داخل مساحة العمل. لا يمكن التراجع.`,
      confirmLabel: 'حذف نهائي',
      danger: true,
      onConfirm: async () => {
        setBusyPath(item.path);
        try {
          await api.libRemove(item.path);
          const removed = await pruneProjectsUnder(item.path);
          toast(removed ? `حُذف المجلد وأُزيل ${removed} مشروع مرتبط به.` : 'تم حذف العنصر من مساحة العمل.', 'success');
          refresh();
        } catch (err) {
          toast('تعذّر الحذف: ' + errorMessage(err), 'error');
        } finally {
          setBusyPath(null);
        }
      },
    });
  };

  return (
    <div className="page-inner library-page">
      <div className="page-head">
        <div>
          <h1>المكتبة</h1>
          <p className="sub">كل ملفاتك في مكان واحد منظّم: مجلدات المشاريع، النماذج المنزَّلة، البيانات، والنسخ المصدَّرة داخل مساحة العمل.</p>
        </div>
        <div className="head-actions">
          <Button icon={Settings} onClick={() => navigate('/settings')}>تغيير مساحة العمل</Button>
          <Button icon={RefreshCw} loading={loading && !!data} onClick={refresh}>تحديث</Button>
        </div>
      </div>

      {error && !data && (
        <Card className="fill-card">
          <EmptyState
            icon={CircleAlert}
            title="تعذّر قراءة مكتبة الملفات"
            text={error}
            action={<Button variant="primary" icon={RefreshCw} onClick={refresh}>إعادة المحاولة</Button>}
          />
        </Card>
      )}

      {!data && loading && !error && (
        <Card className="fill-card">
          <div className="lib-loading"><Spinner size={22} /><span>جارٍ قراءة مساحة العمل…</span></div>
        </Card>
      )}

      {data && (
        <>
          <div className="lib-root">
            <div className="lib-root-info">
              <span className="lib-root-ico"><LibraryIcon size={18} /></span>
              <div>
                <small>مكان العمل الحالي</small>
                <code className="ltr" title={data.root}>{data.root}</code>
              </div>
            </div>
            <div className="lib-root-stats">
              <Tag>{allItems} عنصر</Tag>
              <Tag tone="silver" className="ltr">{formatBytes(allSize)}</Tag>
            </div>
            <Button size="sm" icon={FolderOpen} onClick={() => void openPath(data.root)}>فتح المجلد الرئيسي</Button>
          </div>

          <div className="lib-tabs">
            {sections.map((section) => {
              const meta = metaOf(section.name);
              const Icon = meta.icon;
              const totalsForSection = totals.get(section.name) || { count: 0, size: 0 };
              return (
                <button
                  type="button"
                  key={section.name}
                  className={cx('lib-tab', activeSection?.name === section.name && 'on')}
                  onClick={() => setActive(section.name)}
                >
                  <span className={cx('lib-tab-ico', meta.tone)}><Icon size={18} /></span>
                  <span className="lib-tab-text">
                    <b>{meta.label}</b>
                    <i>{meta.desc}</i>
                  </span>
                  <span className="lib-tab-meta">
                    <em>{totalsForSection.count}</em>
                    <small dir="ltr">{formatBytes(totalsForSection.size)}</small>
                  </span>
                </button>
              );
            })}
          </div>

          {activeSection && (
            <Card className="lib-card" pad={false}>
              <div className="lib-card-head">
                <div className="ds-card-title">
                  {(() => {
                    const meta = metaOf(activeSection.name);
                    const Icon = meta.icon;
                    return <span className="card-head-icon"><Icon size={15} /></span>;
                  })()}
                  <h3>{metaOf(activeSection.name).label}</h3>
                  <span className="card-head-hint">
                    <span className="ltr" title={activeSection.path}>{activeSection.path}</span>
                  </span>
                </div>
                <div className="lib-card-actions">
                  <Tag>{activeSection.items.length} عنصر</Tag>
                  <Button size="sm" icon={FolderOpen} onClick={() => void openPath(activeSection.path)}>فتح المجلد</Button>
                </div>
              </div>

              {activeSection.items.length === 0 ? (
                <div className="lib-empty">
                  <EmptyState
                    icon={metaOf(activeSection.name).icon}
                    title={`مجلد «${metaOf(activeSection.name).label}» فارغ`}
                    text={metaOf(activeSection.name).desc + '.'}
                    action={activeSection.name === 'Projects'
                      ? <Button size="sm" variant="primary" icon={FolderKanban} onClick={() => navigate('/new')}>إنشاء مشروع جديد</Button>
                      : activeSection.name === 'Datasets'
                        ? <Button size="sm" variant="primary" icon={BookOpen} onClick={() => navigate('/datasets')}>رفع بيانات</Button>
                        : undefined}
                  />
                </div>
              ) : (
                <div className="lib-list">
                  {activeSection.items.map((item) => {
                    const meta = metaOf(activeSection.name);
                    const Icon = meta.icon;
                    const busy = busyPath === item.path;
                    return (
                      <article className="lib-row" key={item.path}>
                        <span className={cx('lib-row-ico', meta.tone)}><Icon size={17} /></span>
                        <div className="lib-row-main">
                          <b className="ltr" title={item.name}>{item.name}</b>
                          <span className="ltr lib-row-path" title={item.path}>{item.path}</span>
                        </div>
                        <div className="lib-row-meta">
                          <span dir="ltr">{formatBytes(item.size)}</span>
                          <span title={formatDate(item.mtime, true)}>{relativeTime(item.mtime)}</span>
                        </div>
                        <div className="lib-row-actions">
                          <Button size="sm" icon={FolderOpen} onClick={() => void openPath(item.path)} disabled={busy}>فتح</Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={busy ? undefined : Trash2}
                            className="btn-danger-ghost"
                            loading={busy}
                            onClick={() => confirmDelete(activeSection.name, item)}
                            aria-label={`حذف ${item.name}`}
                          >
                            حذف
                          </Button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}

              <div className="ds-foot">
                <TriangleAlert size={13} />
                <span>الحذف من المكتبة يمسح العنصر من القرص داخل مساحة العمل نهائياً. حذف مجلد مشروع يُزيل المشروع المرتبط به من التطبيق أيضاً.</span>
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
