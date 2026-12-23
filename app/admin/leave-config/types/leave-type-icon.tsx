import { cn } from '@/lib/utils';
import { LEAVE_COLORS, LEAVE_ICONS, isLeaveColorToken, isLeaveIconKey } from '@/lib/leave-visual';

/**
 * a32e894e revision 4 — a leave type's icon on its colour, on the list and in the header of its screen: the same tokens
 * the apply screens draw (lib/leave-visual.ts, 639fdf77), a dot when no icon is chosen. Decorative: the name beside it
 * says which leave type it is, so it is hidden from assistive technology and colour is never the only signal.
 */
export function LeaveTypeIcon({ icon, color, size = 'md' }: { icon: string | null; color: string | null; size?: 'md' | 'lg' }) {
  const Icon = icon && isLeaveIconKey(icon) ? LEAVE_ICONS[icon].Icon : null;
  const tint = color && isLeaveColorToken(color) ? `${LEAVE_COLORS[color].bg} ${LEAVE_COLORS[color].text}` : 'bg-muted text-muted-foreground';
  return (
    <span aria-hidden data-leave-type-icon className={cn('flex shrink-0 items-center justify-center rounded-full', size === 'lg' ? 'size-12' : 'size-9', tint)}>
      {Icon ? (
        <Icon className={size === 'lg' ? 'size-6' : 'size-[18px]'} aria-hidden />
      ) : (
        <span className="size-2.5 rounded-full bg-current opacity-70" aria-hidden />
      )}
    </span>
  );
}
