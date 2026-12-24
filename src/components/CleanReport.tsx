import { formatBytes, problem } from '../services/datasets';
import type { CleanReport } from '../shared/types';
import { formatNumber } from '../shared/utils';

export function CleanReportView({ report }: { report: CleanReport }) {
  const cells: Array<[string, string]> = [
    ['قبل التنظيف', formatNumber(report.before)],
    ['بعد التنظيف', formatNumber(report.after)],
    ['المستبعد', formatNumber(Math.max(0, report.before - report.after))],
    ['الحجم', `${formatBytes(report.sizeBefore)}${report.sizeAfter != null ? ` ← ${formatBytes(report.sizeAfter)}` : ''}`],
  ];
  return (
    <div className="rp">
      {report.rejection && <div className="alert alert-danger" role="alert">{`لم تُضف البيانات: ${problem(report.rejection)}`}</div>}
      <div className="rp-stats">{cells.map(([label, value]) => <div key={label}><span className="tm-label">{label}</span><b><bdi>{value}</bdi></b></div>)}</div>
      {report.reasons.map((reason) => (
        <div className="rp-reason" key={reason.code}>
          <b>{`${problem(reason.label)}: ${formatNumber(reason.count)}`}</b>
          <span className="tm-label">{problem(reason.fix)}</span>
          {reason.code === 'duplicate' && report.duplicateLines.length > 0 && <span className="tm-label">{`أسطر: ${report.duplicateLines.join('، ')}`}</span>}
        </div>
      ))}
      {report.errors.length > 0 && (
        <details className="log-details">
          <summary>الصفوف المتضررة</summary>
          <ul>{report.errors.map((e, i) => <li key={i} dir="auto">{`${e.file} — السطر ${e.line}: ${problem(e.message)}`}</li>)}</ul>
        </details>
      )}
      {!report.reasons.length && <p className="hint">لم يُستبعد أي سجل.</p>}
    </div>
  );
}
