import { useAppStore } from '../store/useAppStore';

type LogoProps = { size?: number; className?: string };

export function Logo({ size = 38, className }: LogoProps) {
  const customLogo = useAppStore(state => state.settings.logo);
  return (
    <span className={['brand-logo-custom', className].filter(Boolean).join(' ')}
      style={{ width: size, height: size }}>
      <img src={customLogo || './icon.png'} alt="MADE IN AI" draggable={false} />
    </span>
  );
}

export function Wordmark({ compact = false }: { compact?: boolean }) {
  return (
    <span className={`wordmark${compact ? ' compact' : ''}`} dir="ltr" aria-label="MADE IN AI">
      <span>MADE</span>
      <em>IN</em>
      <span>AI</span>
    </span>
  );
}
