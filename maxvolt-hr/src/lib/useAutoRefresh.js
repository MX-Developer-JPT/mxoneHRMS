// Keeps a request screen current: reads again when the screen is returned to (some stay mounted behind other pages),
// when the app comes back to the foreground, and every half minute while it is open.
import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

export default function useAutoRefresh(refresh, path, every = 30000) {
  const latest = useRef(refresh);
  latest.current = refresh;
  const seen = useRef(false);
  const { pathname } = useLocation();
  const showing = pathname.toLowerCase() === path.toLowerCase();
  useEffect(() => {
    if (!showing) return undefined;
    const run = () => { if (document.visibilityState === 'visible') latest.current(); };
    if (seen.current) run();            // the first visit is loaded by the screen itself
    seen.current = true;
    const timer = setInterval(run, every);
    document.addEventListener('visibilitychange', run);
    window.addEventListener('focus', run);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', run); window.removeEventListener('focus', run); };
  }, [showing, every]);
}
