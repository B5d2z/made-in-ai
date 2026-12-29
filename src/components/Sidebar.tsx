import { NavLink } from 'react-router-dom';
import {
  Activity, Boxes, Database, FlaskConical, FolderKanban, LayoutDashboard, Library, MessageCircle, MessagesSquare, PlusCircle, Plug, Rocket, Settings, TestTube,
  type LucideIcon,
} from 'lucide-react';
import { BRAND } from '../shared/catalog';
import { cx } from '../shared/utils';
import { useAppStore } from '../store/useAppStore';
import { useUiStore } from '../store/useUiStore';
import { NotifyBell } from './Notifications';
import { SidebarUpdate } from './Updates';
import { Logo, Wordmark } from './Brand';

type NavItem = { to: string; label: string; icon: LucideIcon; end?: boolean; tour?: string; badge?: 'projects' | 'pairs' | 'providers' };

const GROUPS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: 'العمل',
    items: [
      { to: '/', label: 'لوحة التحكم', icon: LayoutDashboard, end: true },
      { to: '/new', label: 'مشروع جديد', icon: PlusCircle, tour: 'new' },
      { to: '/projects', label: 'المشاريع', icon: FolderKanban, badge: 'projects' },
      { to: '/chat', label: 'دردشة محلية', icon: MessageCircle },
      { to: '/chat-training', label: 'التدريب بالمحادثة', icon: MessagesSquare, tour: 'chat', badge: 'pairs' },
      { to: '/test', label: 'اختبار النموذج', icon: FlaskConical },
    ],
  },
  {
    label: 'الأصول',
    items: [
      { to: '/datasets', label: 'مجموعات البيانات', icon: Database },
      { to: '/models', label: 'النماذج', icon: Boxes },
      { to: '/evals', label: 'التقييم · Benchmarks', icon: Activity },
      { to: '/deploy', label: 'النشر والتصدير', icon: Rocket },
      { to: '/mcp', label: 'MCP Center', icon: Activity },
      { to: '/lab', label: 'المختبر', icon: TestTube },
    ],
  },
  {
    label: 'النظام',
    items: [
      { to: '/providers', label: 'المزودون', icon: Plug, tour: 'providers', badge: 'providers' },
      { to: '/library', label: 'المكتبة', icon: Library },
      { to: '/settings', label: 'الإعدادات', icon: Settings, tour: 'settings' },
    ],
  },
];

export function Sidebar() {
  const projects = useAppStore((state) => state.projects);
  const providers = useAppStore((state) => state.providers);
  const chatProjectId = useAppStore((state) => state.chatTrainingProjectId);
  const closeTour = useUiStore((state) => state.closeTour);

  const trainingCount = projects.filter((project) => project.status === 'training').length;
  const connectedCount = Object.values(providers).filter((provider) => provider.connected).length;
  const chatProject = projects.find((project) => project.id === chatProjectId);
  const untrained = chatProject?.teach?.pairs.filter((pair) => !pair.trained).length || 0;

  const badgeFor = (kind: NavItem['badge']) => {
    if (kind === 'projects') return trainingCount > 0 ? `${projects.length} · ${trainingCount} يعمل` : projects.length ? String(projects.length) : '';
    if (kind === 'pairs') return untrained > 0 ? String(untrained) : '';
    if (kind === 'providers') return connectedCount > 0 ? String(connectedCount) : '';
    return '';
  };

  return (
    <aside className="sidebar" data-tour="sidebar">
      <div className="sidebar-brand">
        <Logo size={40} />
        <div className="sidebar-brand-text">
          <Wordmark />
          <small dir="ltr">{BRAND.tagline}</small>
        </div>
        <NotifyBell />
      </div>

      <nav className="nav" aria-label="التنقل الرئيسي">
        {GROUPS.map((group) => (
          <div className="nav-group" key={group.label}>
            <div className="nav-label">{group.label}</div>
            {group.items.map((item) => {
              const Icon = item.icon;
              const badge = badgeFor(item.badge);
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  data-tour={item.tour ? `nav-${item.tour}` : undefined}
                  className={({ isActive }) => cx('nav-item', isActive && 'active')}
                  onClick={() => closeTour()}
                >
                  <Icon size={17} />
                  <span>{item.label}</span>
                  {badge && <em className="nav-badge">{badge}</em>}
                </NavLink>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="sidebar-foot">
        <SidebarUpdate />
        <div className="sidebar-foot-row">
          <span className="foot-version" dir="ltr">v{BRAND.version==='1.0.0'?'1.00':BRAND.version}</span>
          <a className="x-link" href={BRAND.xUrl} target="_blank" rel="noreferrer" title="حساب MADE IN AI على منصة X">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
            </svg>
            <span dir="ltr">{BRAND.handle}</span>
          </a>
        </div>
        <div className="sidebar-copy">© {BRAND.year} MADE IN AI · جميع الحقوق محفوظة</div>
      </div>
    </aside>
  );
}
