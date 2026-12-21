import type { CSSProperties } from 'react';
import {
  ArrowLeft,
  BarChart2,
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleAlert,
  CircleHelp,
  CircleOff,
  Copy,
  Delete,
  ExternalLink,
  Eye,
  History,
  Lightbulb,
  Link,
  Lock,
  LogOut,
  Mail,
  Monitor,
  Moon,
  Palette,
  QrCode,
  RefreshCw,
  Scale,
  Search,
  Settings,
  Share,
  Shield,
  Shuffle,
  Smartphone,
  Sparkles,
  Sun,
  UserRoundPen,
  X,
} from 'lucide-react';

export interface IconProps {
  size?: number | string;
  strokeWidth?: number;
  className?: string;
  style?: CSSProperties;
}

export function ChevronDownIcon(props: IconProps): React.JSX.Element {
  return <ChevronDown size={14} strokeWidth={2.5} aria-hidden="true" {...props} />;
}

export function ChevronLeftIcon(props: IconProps): React.JSX.Element {
  return <ChevronLeft size={16} strokeWidth={2.5} aria-hidden="true" {...props} />;
}

export function ChevronRightIcon(props: IconProps): React.JSX.Element {
  return <ChevronRight size={16} strokeWidth={2.5} aria-hidden="true" {...props} />;
}

export function CheckIcon(props: IconProps): React.JSX.Element {
  return <Check size={18} strokeWidth={2.5} aria-hidden="true" {...props} />;
}

export function LockIcon(props: IconProps): React.JSX.Element {
  return <Lock size={12} strokeWidth={2.5} aria-hidden="true" {...props} />;
}

export function DeleteIcon(props: IconProps): React.JSX.Element {
  return <Delete size={18} strokeWidth={2.4} aria-hidden="true" {...props} />;
}

export function ShuffleIcon(props: IconProps): React.JSX.Element {
  return <Shuffle size={18} strokeWidth={2.4} aria-hidden="true" {...props} />;
}

export function ShareIcon(props: IconProps): React.JSX.Element {
  return <Share size={18} strokeWidth={2.4} aria-hidden="true" {...props} />;
}

export function CircleIcon(props: IconProps): React.JSX.Element {
  return <Circle size={21} strokeWidth={2.3} aria-hidden="true" {...props} />;
}

export function CircleOffIcon(props: IconProps): React.JSX.Element {
  return <CircleOff size={22} strokeWidth={2.3} aria-hidden="true" {...props} />;
}

export function CircleStarIcon({
  size = 22,
  strokeWidth = 2.3,
  className,
  style,
}: IconProps): React.JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      style={style}
    >
      <circle cx="12" cy="12" r="10" />
      <polygon points="12 7.5 13.4 10.4 16.5 10.8 14.2 13 14.8 16.1 12 14.6 9.2 16.1 9.8 13 7.5 10.8 10.6 10.4" />
    </svg>
  );
}

export function BulbIcon({ style, ...props }: IconProps): React.JSX.Element {
  return (
    <Lightbulb
      size="1em"
      strokeWidth={2.5}
      aria-hidden="true"
      style={{
        verticalAlign: '-0.15em',
        display: 'inline-block',
        marginLeft: '0.25em',
        ...style,
      }}
      {...props}
    />
  );
}

export function SummaryIcon(props: IconProps): React.JSX.Element {
  return (
    <Search
      size="1em"
      strokeWidth={2.5}
      aria-hidden="true"
      className="inline-block align-middle ml-1"
      {...props}
    />
  );
}

export function DistributionIcon(props: IconProps): React.JSX.Element {
  return (
    <BarChart2
      size="1em"
      strokeWidth={2.5}
      aria-hidden="true"
      className="inline-block align-middle ml-1"
      {...props}
    />
  );
}

export function PairsIcon(): React.JSX.Element {
  return (
    <span
      aria-hidden="true"
      className="inline-block ml-1"
      style={{
        fontWeight: 450,
        fontSize: '1.1em',
        lineHeight: 1,
        verticalAlign: 'baseline',
      }}
    >
      AB
    </span>
  );
}

export function CalendarIcon(props: IconProps): React.JSX.Element {
  return <Calendar size={20} strokeWidth={2.5} aria-hidden="true" {...props} />;
}

export function StatsIcon(props: IconProps): React.JSX.Element {
  return <BarChart2 size={20} strokeWidth={3} aria-hidden="true" {...props} />;
}

export function CircleHelpIcon(props: IconProps): React.JSX.Element {
  return <CircleHelp size={20} strokeWidth={2.5} aria-hidden="true" {...props} />;
}

export function SettingsIcon(props: IconProps): React.JSX.Element {
  return <Settings size={20} strokeWidth={2.5} aria-hidden="true" {...props} />;
}

export function ArrowLeftIcon(props: IconProps): React.JSX.Element {
  return <ArrowLeft size={18} strokeWidth={2.5} aria-hidden="true" {...props} />;
}

export function SunIcon(props: IconProps): React.JSX.Element {
  return <Sun size={20} strokeWidth={2.5} aria-hidden="true" {...props} />;
}

export function MoonIcon(props: IconProps): React.JSX.Element {
  return <Moon size={20} strokeWidth={2.5} aria-hidden="true" {...props} />;
}

export function CopyIcon(props: IconProps): React.JSX.Element {
  return <Copy size={14} strokeWidth={1.5} aria-hidden="true" {...props} />;
}

export function EyeIcon(props: IconProps): React.JSX.Element {
  return <Eye size={14} strokeWidth={2} aria-hidden="true" {...props} />;
}

export function CloseIcon(props: IconProps): React.JSX.Element {
  return <X size={20} strokeWidth={2.5} aria-hidden="true" {...props} />;
}

export function PaletteIcon(props: IconProps): React.JSX.Element {
  return <Palette size={20} strokeWidth={2.5} aria-hidden="true" {...props} />;
}

export function MonitorIcon(props: IconProps): React.JSX.Element {
  return <Monitor size={14} strokeWidth={2.5} aria-hidden="true" {...props} />;
}

export function LinkIcon(props: IconProps): React.JSX.Element {
  return <Link size={14} strokeWidth={2.5} aria-hidden="true" {...props} />;
}

export function AlertCircleIcon(props: IconProps): React.JSX.Element {
  return <CircleAlert size={14} strokeWidth={2.5} aria-hidden="true" {...props} />;
}

export function SmartphoneIcon(props: IconProps): React.JSX.Element {
  return <Smartphone size={14} strokeWidth={2.5} aria-hidden="true" {...props} />;
}

export function SparklesIcon(props: IconProps): React.JSX.Element {
  return <Sparkles size={14} strokeWidth={2.5} aria-hidden="true" {...props} />;
}

export function MailIcon(props: IconProps): React.JSX.Element {
  return <Mail size={14} strokeWidth={2} aria-hidden="true" {...props} />;
}

export function QrCodeIcon(props: IconProps): React.JSX.Element {
  return <QrCode size={14} strokeWidth={2} aria-hidden="true" {...props} />;
}

export function RefreshCwIcon(props: IconProps): React.JSX.Element {
  return <RefreshCw size={14} strokeWidth={2} aria-hidden="true" {...props} />;
}

export function LogOutIcon(props: IconProps): React.JSX.Element {
  return <LogOut size={14} strokeWidth={2} aria-hidden="true" {...props} />;
}

export function ShieldIcon(props: IconProps): React.JSX.Element {
  return <Shield size={14} strokeWidth={2.2} aria-hidden="true" {...props} />;
}

export function ScaleIcon(props: IconProps): React.JSX.Element {
  return <Scale size={14} strokeWidth={2.2} aria-hidden="true" {...props} />;
}

export function HistoryIcon(props: IconProps): React.JSX.Element {
  return <History size={14} strokeWidth={2.2} aria-hidden="true" {...props} />;
}

export function UserRoundPenIcon(props: IconProps): React.JSX.Element {
  return <UserRoundPen size={14} strokeWidth={2.2} aria-hidden="true" {...props} />;
}

export function GitHubIcon({ size = 14, className, style }: IconProps): React.JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
      style={style}
    >
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z"
      />
    </svg>
  );
}

export function ExternalLinkIcon(props: IconProps): React.JSX.Element {
  return <ExternalLink size={12} strokeWidth={2.2} aria-hidden="true" {...props} />;
}
