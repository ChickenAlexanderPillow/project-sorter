import { memo, startTransition, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import './ClientDetails.css';

// Keep the closing workspace untouched until scrolling and any Delivery retry
// finish, then release its media, listeners and file views together.
const WorkspaceContent = memo(function WorkspaceContent({ render, expansion }: { render: (expansion: number) => ReactNode; active: boolean; expansion: number }) {
  return render(expansion);
}, (previous, next) => !next.active || (previous.expansion === next.expansion && previous.render === next.render));

export function ClientDetails({ open, keepMounted = false, children }: { open: boolean; keepMounted?: boolean; children: (expansion: number) => ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  const [{ wasOpen, expansion }, setExpansion] = useState({ wasOpen: open, expansion: 0 });
  if (open !== wasOpen) setExpansion({ wasOpen: open, expansion: open ? expansion + 1 : expansion });
  const lastHeight = useRef(320);
  const shouldMount = open || keepMounted;

  useLayoutEffect(() => {
    if (open) return;
    root.current?.querySelectorAll<HTMLMediaElement>('video,audio').forEach(media => media.pause());
  }, [open]);

  useEffect(() => {
    if (mounted === shouldMount) return;
    const element = root.current;
    if (!element) return;
    const viewport = element.closest<HTMLElement>('.table-scroll');
    let frame = 0;
    let paints = 0;
    const settle = () => {
      // Give the header and scroll motion a paint before doing media work.
      if (++paints < 2 || (!open && viewport?.dataset.clientScrolling === 'true')) {
        frame = requestAnimationFrame(settle);
        return;
      }
      startTransition(() => setMounted(shouldMount));
    };
    frame = requestAnimationFrame(settle);
    return () => cancelAnimationFrame(frame);
  }, [open, mounted, shouldMount]);

  useEffect(() => {
    const element = root.current;
    if (!element || !mounted || !open) return;
    const observer = new ResizeObserver(() => {
      if (element.clientHeight) lastHeight.current = element.clientHeight;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [mounted, open]);

  return <div ref={root} className="client-details" hidden={!open} inert={!open} aria-busy={open && !mounted}>
    {mounted ? <WorkspaceContent active={open} expansion={expansion} render={children} /> : open ?
      <div className="client-details-placeholder" style={{ height: lastHeight.current }} role="status" aria-label="Loading client workspace">
        <span /><span /><span />
      </div> : null}
  </div>;
}
