import { useRef } from 'react';

/**
 * For a widget that reads history in an effect: call the returned function at the start of the effect. It is true
 * when the effect runs again only because of a reconnect (ctx.dataVersion), so the widget keeps what it shows until
 * the new data is there instead of going back to "loading".
 */
export function useQuietReload(dataVersion) {
  const last = useRef(dataVersion);
  return () => {
    const quiet = last.current !== dataVersion;
    last.current = dataVersion;
    return quiet;
  };
}
