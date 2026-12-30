import { memo, startTransition, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import './ClientDetails.css';

// Keep the closing workspace untouched until scrolling and any Delivery retry
// finish, then release its media, listeners and file views together.
const WorkspaceContent = memo(function WorkspaceContent({ render, expansion }: { render: (expansion: number) => ReactNode; active: boolean; expansion: number }) {
  return render(expansion);
}, (previous, next) => !next.active || (previous.expansion === next.expansion && previous.render === next.render));

export function ClientDetails({ open, keepMounted = false, children }: { open: boolean; keepMounted?: boolean; children: (expansion: number) => ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(open || keepMounted);
  const [{ wasOpen, expansion }, setExpansion] = useState({ wasOpen: open, expansion: 0 });
  if (open !== wasOpen) setExpansion({ wasOpen: open, expansion: open ? expansion + 1 : expansion });
  // Render the real workspace on the first paint so its height stays stable during alignment.
  const shouldMount = open || keepMounted;
  if (shouldMount && !mounted) setMounted(true);

  useLayoutEffect(() => {
    if (open) return;
    root.current?.querySelectorAll<HTMLMediaElement>('video,audio').forEach(media => media.pause());
  }, [open]);

  useEffect(() => {
    if (!mounted || shouldMount) return;
    const element = root.current;
    if (!element) return;
    const viewport = element.closest<HTMLElement>('.table-scroll');
    let frame = 0;
    let paints = 0;
    const settle = () => {
      // Defer teardown while another client scrolls into place.
      if (++paints < 2 || viewport?.dataset.clientScrolling === 'true') {
        frame = requestAnimationFrame(settle);
        return;
      }
      startTransition(() => setMounted(false));
    };
    frame = requestAnimationFrame(settle);
    return () => cancelAnimationFrame(frame);
  }, [mounted, shouldMount]);

  return <div ref={root} className="client-details" hidden={!open} inert={!open}>
    {mounted && <WorkspaceContent active={open} expansion={expansion} render={children} />}
  </div>;
}
