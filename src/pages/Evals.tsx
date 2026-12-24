import { Benchmarks } from '../components/Benchmarks';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity, Award, ChevronLeft, CircleAlert, FlaskConical, Info, PlusCircle, TrendingDown,
} from 'lucide-react';
import { Button, Card, CardHead, EmptyState, Field, MethodBadge, Select, StatusBadge, Tag } from '../components/ui';
import { METHOD_LABEL } from '../shared/catalog';
import type { Project } from '../shared/types';
import { cx, formatDate, relativeTime } from '../shared/utils';
import { useAppStore } from '../store/useAppStore';

type EvalRow = {
  project: Project;
  loss: number | null;
  ppl: number | null;
  evaluated: boolean;
};

function rowOf(project: Project): EvalRow {
  const lastLoss = project.loss.length ? project.loss[project.loss.length - 1] : null;
  if (project.ev) {
    return { project, loss: project.ev.loss, ppl: project.ev.ppl, evaluated: true };
  }
  return { project, loss: lastLoss, ppl: null, evaluated: false };
}

export function Evals() {
  const navigate = useNavigate();
  const projects = useAppStore((state) => state.projects);

  const rows = useMemo<EvalRow[]>(() => {
    const list = projects
      .filter((project) => project.status !== 'draft' && (project.ev || project.loss.length > 0 || project.status === 'ready'))
      .map(rowOf);
    return list.sort((a, b) => {
      if (a.loss != null && b.loss != null) return a.loss - b.loss;
      if (a.loss != null) return -1;
      if (b.loss != null) return 1;
      return b.project.updated - a.project.updated;
    });
  }, [projects]);

  const evaluated = rows.filter((row) => row.evaluated);
  const lossValues = rows.map((row) => row.loss).filter((value): value is number => value != null);
  const maxLoss = lossValues.length ? Math.max(...lossValues) : 0;
  const bestLoss = evaluated.length ? Math.min(...evaluated.map((row) => row.loss ?? Number.POSITIVE_INFINITY)) : null;
  const pplValues = evaluated.map((row) => row.ppl).filter((value): value is number => value != null);
  const bestPpl = pplValues.length ? Math.min(...pplValues) : null;
  const bestRow = bestLoss != null ? evaluated.find((row) => row.loss === bestLoss) : null;
  const untested = rows.filter((row) => row.project.status === 'ready' && !row.evaluated).length;
  const comparable = projects.filter((project) => project.status !== 'draft');
  const [leftId, setLeftId] = useState(comparable[0]?.id || '');
  const [rightId, setRightId] = useState(comparable[1]?.id || comparable[0]?.id || '');
  const left = comparable.find((project) => project.id === leftId) || null;
  const right = comparable.find((project) => project.id === rightId) || null;

  return (
    <div className="page-inner evals-page">
      <div className="page-head">
        <div>
          <h1>التقييم</h1>
          <p className="sub">قارن نتائج تدريب مشاريعك: كل تدريب يُقيَّم على جزء من البيانات لم يتدرّب عليه النموذج، لتقرر أي نسخة أفضل قبل الاختبار والنشر.</p>
        </div>
        <div className="head-actions">
          <Button variant="primary" icon={PlusCircle} onClick={() => navigate('/new')}>تجربة جديدة</Button>
        </div>
      </div>

      <Benchmarks projects={projects}/>
      {comparable.length > 1 && (
        <Card>
          <CardHead title="مقارنة نموذجين" icon={Activity} hint="Loss وPerplexity والخطوات والمعاملات" />
          <div className="two-col">
            <Field label="النموذج الأول">
              <Select value={leftId} onChange={(event) => setLeftId(event.target.value)}>
                {comparable.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
              </Select>
            </Field>
            <Field label="النموذج الثاني">
              <Select value={rightId} onChange={(event) => setRightId(event.target.value)}>
                {comparable.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
              </Select>
            </Field>
          </div>
          {left && right && (
            <table className="eval-table">
              <thead>
                <tr><th>المقياس</th><th>{left.name}</th><th>{right.name}</th></tr>
              </thead>
              <tbody>
                <tr><td>الطريقة</td><td>{METHOD_LABEL[left.method] || left.method}</td><td>{METHOD_LABEL[right.method] || right.method}</td></tr>
                <tr><td>Loss</td><td dir="ltr">{left.ev ? left.ev.loss.toFixed(4) : '—'}</td><td dir="ltr">{right.ev ? right.ev.loss.toFixed(4) : '—'}</td></tr>
                <tr><td>Perplexity</td><td dir="ltr">{left.ev ? left.ev.ppl.toFixed(2) : '—'}</td><td dir="ltr">{right.ev ? right.ev.ppl.toFixed(2) : '—'}</td></tr>
                <tr><td>الخطوات</td><td dir="ltr">{left.total || left.step || '—'}</td><td dir="ltr">{right.total || right.step || '—'}</td></tr>
                <tr><td>المعاملات</td><td dir="ltr">{left.metrics?.params != null ? left.metrics.params.toLocaleString('en-US') : '—'}</td><td dir="ltr">{right.metrics?.params != null ? right.metrics.params.toLocaleString('en-US') : '—'}</td></tr>
              </tbody>
            </table>
          )}
        </Card>
      )}
      {rows.length === 0 ? (
        <Card className="fill-card">
          <EmptyState
            icon={Activity}
            title="لا توجد تجارب لتقييمها بعد"
            text="بعد اكتمال أول تدريب ستظهر هنا نتائج Loss وPerplexity لكل مشروع لتقارن بينها وتختار الأفضل."
            action={<Button variant="primary" icon={PlusCircle} onClick={() => navigate('/new')}>إنشاء مشروع جديد</Button>}
          />
        </Card>
      ) : (
        <div className="evals-layout">
          <div className="evals-main">
            <div className="evals-stats">
              <div className="eval-stat">
                <span className="eval-stat-ico success"><TrendingDown size={17} /></span>
                <div>
                  <small>أفضل Loss (تقييم)</small>
                  <b dir="ltr">{bestLoss != null ? bestLoss.toFixed(4) : '—'}</b>
                  <em>{bestRow ? bestRow.project.name : 'لم يكتمل تقييم بعد'}</em>
                </div>
              </div>
              <div className="eval-stat">
                <span className="eval-stat-ico info"><Activity size={17} /></span>
                <div>
                  <small>أفضل Perplexity</small>
                  <b dir="ltr">{bestPpl != null ? bestPpl.toFixed(2) : '—'}</b>
                  <em>الأقل يعني ثقة أعلى بتوقّع النص</em>
                </div>
              </div>
              <div className="eval-stat">
                <span className="eval-stat-ico"><Award size={17} /></span>
                <div>
                  <small>تجارب مقيَّمة</small>
                  <b dir="ltr">{evaluated.length} / {rows.length}</b>
                  <em>{untested ? `${untested} مشروع جاهز بلا تقييم` : 'جميع المشاريع الجاهزة مقيَّمة'}</em>
                </div>
              </div>
            </div>

            <Card className="eval-table-card" pad={false}>
              <div className="eval-table-head">
                <div className="ds-card-title">
                  <span className="card-head-icon"><Activity size={15} /></span>
                  <h3>مقارنة التجارب</h3>
                  <span className="card-head-hint">مرتّبة من الأفضل (أقل Loss) — اضغط على أي صف لعرض تفاصيل المشروع</span>
                </div>
              </div>
              <div className="eval-table-wrap">
                <table className="eval-table">
                  <thead>
                    <tr>
                      <th>المشروع</th>
                      <th>الطريقة</th>
                      <th>الحالة</th>
                      <th>Loss</th>
                      <th>Perplexity</th>
                      <th>الخطوات</th>
                      <th>آخر تحديث</th>
                      <th aria-label="فتح" />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => {
                      const isBest = row.evaluated && bestLoss != null && row.loss === bestLoss;
                      const barPct = row.loss != null && maxLoss > 0 ? Math.max(6, Math.min(100, (row.loss / maxLoss) * 100)) : 0;
                      return (
                        <tr
                          key={row.project.id}
                          className={cx('eval-row', isBest && 'is-best')}
                          onClick={() => navigate(`/projects/${row.project.id}`)}
                          tabIndex={0}
                          onKeyDown={(event) => { if (event.key === 'Enter') navigate(`/projects/${row.project.id}`); }}
                        >
                          <td>
                            <div className="eval-name">
                              <b>{row.project.name}</b>
                              {isBest && <Tag tone="success"><Award size={11} /> الأفضل</Tag>}
                              {row.project.hasModel && <Tag tone="silver">نموذج</Tag>}
                            </div>
                            <span className="eval-sub ltr">{typeof row.project.cfg.base === 'string' && row.project.cfg.base ? row.project.cfg.base : (METHOD_LABEL[row.project.method] || row.project.method)}</span>
                          </td>
                          <td><MethodBadge method={row.project.method} /></td>
                          <td><StatusBadge status={row.project.status} /></td>
                          <td>
                            {row.loss != null ? (
                              <div className="eval-loss">
                                <b dir="ltr">{row.loss.toFixed(4)}</b>
                                <div className="eval-bar"><i className={isBest ? 'tone-success' : undefined} style={{ width: `${barPct}%` }} /></div>
                              </div>
                            ) : <span className="eval-na">—</span>}
                          </td>
                          <td>
                            {row.ppl != null
                              ? <b dir="ltr" className={row.ppl === bestPpl ? 'eval-ppl best' : 'eval-ppl'}>{row.ppl.toFixed(2)}</b>
                              : <span className="eval-na" title="لم يكتمل التقييم بعد">—</span>}
                          </td>
                          <td><span className="ltr eval-steps">{row.project.total || row.project.step || '—'}</span></td>
                          <td>
                            <span className="eval-time" title={formatDate(row.project.updated, true)}>{relativeTime(row.project.updated)}</span>
                          </td>
                          <td><ChevronLeft size={15} className="eval-arrow" /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>

          <aside className="evals-side">
            <Card>
              <CardHead title="كيف تقرأ النتائج؟" icon={Info} />
              <div className="eval-defs">
                <div>
                  <b>Loss (الخسارة)</b>
                  <p>متوسط خطأ النموذج في توقّع الكلمة التالية على بيانات لم يتدرّب عليها. <strong>الأقل أفضل.</strong></p>
                </div>
                <div>
                  <b>Perplexity (الحيرة)</b>
                  <p>مشتقّة من الخسارة وتعني مدى “حيرة” النموذج أمام النص. <strong>الأقل أفضل</strong> وأقرب إلى 1 يعني ثقة أعلى.</p>
                </div>
                <div>
                  <b>لماذا جزء غير مرئي؟</b>
                  <p>يُقيَّم النموذج على 10٪ من البيانات لم يرها أثناء التدريب، حتى تعرف هل تعلّم فعلاً أم حفظ فقط.</p>
                </div>
              </div>
            </Card>

            {bestRow && (
              <Card className="eval-best-card">
                <CardHead title="الأفضل حالياً" icon={Award} />
                <div className="eval-best-name">{bestRow.project.name}</div>
                <div className="eval-best-metrics">
                  <div><small>Loss</small><b dir="ltr">{bestRow.loss?.toFixed(4)}</b></div>
                  <div><small>Perplexity</small><b dir="ltr">{bestRow.ppl != null ? bestRow.ppl.toFixed(2) : '—'}</b></div>
                </div>
                <Button size="sm" variant="primary" icon={FlaskConical} onClick={() => navigate((['image', 'audio'].includes(bestRow.project.method) ? '/projects/' : '/test?model=') + bestRow.project.id)} disabled={bestRow.project.status !== 'ready'}>
                  اختبار النموذج الأفضل
                </Button>
              </Card>
            )}

            <div className="eval-tip">
              <CircleAlert size={14} />
              <p>قارن دائماً بين إعدادات مختلفة (مثل LoRA rank 8 مقابل 16) بنفس البيانات، واختبر النموذج محلياً قبل تصديره.</p>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
