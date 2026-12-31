/** The place on OpenStreetMap, which has directions to it as well. */
export function getMapUrl({ lat, lng }: { lat: number; lng: number }) {
  const [north, east] = [lat.toFixed(5), lng.toFixed(5)];
  return `https://www.openstreetmap.org/?mlat=${north}&mlon=${east}#map=17/${north}/${east}`;
}

/** The same for an address. */
export function getMapSearchUrl(place: string) {
  return `https://www.openstreetmap.org/search?query=${encodeURIComponent(place)}`;
}
