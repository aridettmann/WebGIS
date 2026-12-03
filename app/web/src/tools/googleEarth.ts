// Google Earth Web link that centres on a point and drops a visible pin on it.

export function googleEarthUrl(lat: number, lng: number): string {
  const ll = `${lat.toFixed(6)},${lng.toFixed(6)}`;
  return `https://earth.google.com/web/search/${ll}/@${ll},0a,1500d,35y,0h,0t,0r`;
}

export const formatLatLng = (lat: number, lng: number): string => `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
