const RADIO_TIERRA_METROS = 6_371_000;

// Haversine mantiene la búsqueda independiente de extensiones opcionales de
// PostgreSQL (por ejemplo PostGIS) y devuelve metros.
export const distanciaEnMetros = (latOrigen, lngOrigen, latDestino, lngDestino) => {
  const aRad = (valor) => (valor * Math.PI) / 180;
  const dLat = aRad(latDestino - latOrigen);
  const dLng = aRad(lngDestino - lngOrigen);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(aRad(latOrigen)) * Math.cos(aRad(latDestino)) * Math.sin(dLng / 2) ** 2;

  return RADIO_TIERRA_METROS * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

export const limitesDeBusqueda = (lat, lng, radioMetros) => {
  const latitudDelta = radioMetros / 111_320;
  const cosenoLatitud = Math.cos((lat * Math.PI) / 180);
  const longitudDelta = radioMetros / Math.max(111_320 * Math.abs(cosenoLatitud), 1);

  return {
    latitudMinima: Math.max(-90, lat - latitudDelta),
    latitudMaxima: Math.min(90, lat + latitudDelta),
    longitudMinima: lng - longitudDelta,
    longitudMaxima: lng + longitudDelta,
  };
};
