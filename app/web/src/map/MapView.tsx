import { useEffect, useRef, type ReactElement } from 'react';
import { MapController } from './MapController';

export function MapView(): ReactElement {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const controller = new MapController(container.current!);
    return () => controller.destroy();
  }, []);
  return <div ref={container} className="map" />;
}
