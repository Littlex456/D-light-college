/// <reference types="google.maps" />

import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  APILoadingStatus,
  APIProvider,
  AdvancedMarker,
  Map as GoogleMap,
  MapMouseEvent,
  Pin,
  useApiLoadingStatus,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  Compass,
  Crosshair,
  Loader2,
  MapPin,
  RotateCcw,
  Search,
  AlertTriangle,
  CheckCircle2,
  X,
} from 'lucide-react';
import { haversineDistanceMeters } from '../lib/academic-helpers';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();

function isQuotaError(err: unknown): boolean {
  if (!err) return false;
  const msg = err instanceof Error ? err.message : String(err);
  const status = (err as { status?: unknown; code?: unknown })?.status;
  const code = (err as { code?: unknown })?.code;
  return (
    status === 429 ||
    code === 429 ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('QuotaExceededError')
  );
}

function usePlaceSearchSuggestions(
  inputString: string,
  biasLat: number,
  biasLng: number
) {
  const placesLib = useMapsLibrary('places');
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const lastFetchedKeyRef = useRef<string | null>(null);

  const [suggestions, setSuggestions] = useState<google.maps.places.AutocompleteSuggestion[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  const trimmed = inputString.trim();
  const biasRef = useRef({ lat: biasLat, lng: biasLng });
  biasRef.current = { lat: biasLat, lng: biasLng };
  const biasKey =
    Number.isFinite(biasLat) && Number.isFinite(biasLng)
      ? `${biasLat.toFixed(2)},${biasLng.toFixed(2)}`
      : '';

  useEffect(() => {
    if (!placesLib) return;

    if (trimmed.length < 2) {
      lastFetchedKeyRef.current = null;
      setSuggestions((prev) => (prev.length > 0 ? [] : prev));
      setError(null);
      setIsLoading(false);
      return;
    }

    const requestKey = `${trimmed}::${biasKey}::${retryCount}`;
    if (lastFetchedKeyRef.current === requestKey) return;

    let cancelled = false;
    let completed = false;

    const timerId = window.setTimeout(() => {
      if (cancelled) return;
      lastFetchedKeyRef.current = requestKey;

      const { AutocompleteSessionToken, AutocompleteSuggestion } = placesLib;
      if (!sessionTokenRef.current) {
        sessionTokenRef.current = new AutocompleteSessionToken();
      }

      const { lat: curBiasLat, lng: curBiasLng } = biasRef.current;
      const request: google.maps.places.AutocompleteRequest = {
        input: trimmed,
        sessionToken: sessionTokenRef.current,
        language: 'en',
        ...(Number.isFinite(curBiasLat) && Number.isFinite(curBiasLng)
          ? {
              locationBias: {
                center: { lat: curBiasLat, lng: curBiasLng },
                radius: 50000,
              },
            }
          : {}),
      };

      setIsLoading(true);
      setError(null);

      AutocompleteSuggestion.fetchAutocompleteSuggestions(request)
        .then((res) => {
          if (cancelled) return;
          completed = true;
          setSuggestions(res.suggestions || []);
          setIsLoading(false);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          completed = true;
          setSuggestions([]);
          setIsLoading(false);
          if (isQuotaError(err)) {
            window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          }
          setError('Unable to fetch place suggestions right now.');
          console.error('Places autocomplete request failed:', err);
        });
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
      if (!completed) {
        if (lastFetchedKeyRef.current === requestKey) {
          lastFetchedKeyRef.current = null;
        }
        setIsLoading(false);
      }
    };
  }, [placesLib, trimmed, biasKey, retryCount]);

  const retry = useCallback(() => {
    lastFetchedKeyRef.current = null;
    setError(null);
    setRetryCount((c) => c + 1);
  }, []);

  const resetSession = useCallback(() => {
    sessionTokenRef.current = null;
    lastFetchedKeyRef.current = null;
    setError(null);
    setSuggestions([]);
    setIsLoading(false);
  }, []);

  return { suggestions, isLoading, error, retry, resetSession };
}

interface InnerPickerProps {
  latitude: number;
  longitude: number;
  radiusMeters: number;
  savedLatitude: number | null;
  savedLongitude: number | null;
  onChangeCoordinates: (lat: number, lng: number) => void;
}

function CampusLocationPickerInner({
  latitude,
  longitude,
  radiusMeters,
  savedLatitude,
  savedLongitude,
  onChangeCoordinates,
}: InnerPickerProps) {
  const map = useMap();
  const mapsLib = useMapsLibrary('maps');
  const placesLib = useMapsLibrary('places');
  const loadingStatus = useApiLoadingStatus();

  const circleRef = useRef<google.maps.Circle | null>(null);
  const [searchText, setSearchText] = useState('');
  const [selectedPlaceLabel, setSelectedPlaceLabel] = useState('');
  const [resolvingPlace, setResolvingPlace] = useState(false);
  const [searchSelectError, setSearchSelectError] = useState('');
  const [gpsStatusMsg, setGpsStatusMsg] = useState('');
  const [locatingCurrentGps, setLocatingCurrentGps] = useState(false);

  const { suggestions, isLoading, error, retry, resetSession } = usePlaceSearchSuggestions(
    searchText,
    latitude,
    longitude
  );

  // Sync imperative geofence radius Circle overlay via useRef (clickable: false so map clicks always move the pin)
  useEffect(() => {
    if (!map || !mapsLib) return;

    if (!circleRef.current) {
      circleRef.current = new mapsLib.Circle({
        map,
        center: { lat: latitude, lng: longitude },
        radius: radiusMeters,
        strokeColor: '#8A651D',
        strokeOpacity: 0.9,
        strokeWeight: 2,
        fillColor: '#B58D3D',
        fillOpacity: 0.16,
        clickable: false,
      });
    } else {
      circleRef.current.setCenter({ lat: latitude, lng: longitude });
      circleRef.current.setRadius(radiusMeters);
    }
  }, [map, mapsLib, latitude, longitude, radiusMeters]);

  // Clean up imperative Circle only on unmount
  useEffect(() => {
    return () => {
      if (circleRef.current) {
        circleRef.current.setMap(null);
        circleRef.current = null;
      }
    };
  }, []);

  const handleMapClick = useCallback(
    (ev: MapMouseEvent) => {
      const ll = ev.detail.latLng;
      if (!ll) return;
      const nextLat = Number(ll.lat.toFixed(6));
      const nextLng = Number(ll.lng.toFixed(6));
      setSelectedPlaceLabel('');
      setGpsStatusMsg('');
      onChangeCoordinates(nextLat, nextLng);
    },
    [onChangeCoordinates]
  );

  const handleMarkerDragEnd = useCallback(
    (ev: google.maps.MapMouseEvent) => {
      const ll = ev.latLng;
      if (!ll) return;
      const nextLat = Number(ll.lat().toFixed(6));
      const nextLng = Number(ll.lng().toFixed(6));
      setSelectedPlaceLabel('');
      setGpsStatusMsg('');
      onChangeCoordinates(nextLat, nextLng);
    },
    [onChangeCoordinates]
  );

  const handleSelectSuggestion = useCallback(
    async (suggestion: google.maps.places.AutocompleteSuggestion) => {
      if (!placesLib || !suggestion.placePrediction) return;
      setResolvingPlace(true);
      setSearchSelectError('');
      setGpsStatusMsg('');

      try {
        const place = suggestion.placePrediction.toPlace();
        await place.fetchFields({
          fields: ['displayName', 'formattedAddress', 'location', 'viewport'],
        });

        if (place.location) {
          const nextLat = Number(place.location.lat().toFixed(6));
          const nextLng = Number(place.location.lng().toFixed(6));
          onChangeCoordinates(nextLat, nextLng);

          if (map) {
            if (place.viewport) {
              map.fitBounds(place.viewport);
            } else {
              map.panTo({ lat: nextLat, lng: nextLng });
              map.setZoom(17);
            }
          }

          const labelParts = [place.displayName, place.formattedAddress].filter(Boolean);
          setSelectedPlaceLabel(labelParts.join(' — '));
        }

        setSearchText('');
        resetSession();
      } catch (err: unknown) {
        if (isQuotaError(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        setSearchSelectError('Unable to load coordinates for that place. Please click the map pin directly.');
        console.error('Place.fetchFields failed:', err);
      } finally {
        setResolvingPlace(false);
      }
    },
    [placesLib, map, onChangeCoordinates, resetSession]
  );

  const handleCenterOnPin = useCallback(() => {
    if (!map) return;
    map.panTo({ lat: latitude, lng: longitude });
    if ((map.getZoom() ?? 15) < 16) {
      map.setZoom(17);
    }
  }, [map, latitude, longitude]);

  const handleUseCurrentGps = useCallback(() => {
    setGpsStatusMsg('');
    if (!navigator.geolocation) {
      setGpsStatusMsg('Browser geolocation is unavailable on this device.');
      return;
    }
    const isLocalhost =
      window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    if (window.location.protocol !== 'https:' && !isLocalhost) {
      setGpsStatusMsg('HTTPS is required to read your current device GPS location.');
      return;
    }

    setLocatingCurrentGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const nextLat = Number(pos.coords.latitude.toFixed(6));
        const nextLng = Number(pos.coords.longitude.toFixed(6));
        onChangeCoordinates(nextLat, nextLng);
        if (map) {
          map.panTo({ lat: nextLat, lng: nextLng });
          map.setZoom(17);
        }
        setSelectedPlaceLabel('');
        setGpsStatusMsg(`Pin moved to current device GPS (±${Math.round(pos.coords.accuracy || 0)}m accuracy).`);
        setLocatingCurrentGps(false);
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGpsStatusMsg(
            'Location access is blocked in browser settings. Enable Location permission or search/click the map instead.'
          );
        } else if (err.code === err.TIMEOUT) {
          setGpsStatusMsg('GPS lookup timed out. Search for the school address or click the map.');
        } else {
          setGpsStatusMsg('Current GPS location is unavailable on this device.');
        }
        setLocatingCurrentGps(false);
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  }, [map, onChangeCoordinates]);

  const handleResetToSaved = useCallback(() => {
    if (savedLatitude === null || savedLongitude === null) return;
    onChangeCoordinates(savedLatitude, savedLongitude);
    setSelectedPlaceLabel('');
    setGpsStatusMsg('');
    if (map) {
      map.panTo({ lat: savedLatitude, lng: savedLongitude });
      map.setZoom(17);
    }
  }, [map, savedLatitude, savedLongitude, onChangeCoordinates]);

  const hasUnsavedMove =
    savedLatitude !== null &&
    savedLongitude !== null &&
    (Math.abs(latitude - savedLatitude) > 0.000005 ||
      Math.abs(longitude - savedLongitude) > 0.000005);

  const deltaFromSavedMeters =
    hasUnsavedMove && savedLatitude !== null && savedLongitude !== null
      ? haversineDistanceMeters(latitude, longitude, savedLatitude, savedLongitude)
      : 0;

  if (loadingStatus === APILoadingStatus.FAILED || loadingStatus === APILoadingStatus.AUTH_FAILURE) {
    return (
      <div className="border border-[#FCA5A5] bg-[#FEF2F2] rounded-md p-4 text-xs text-[#991B1B] space-y-1.5">
        <p className="font-semibold flex items-center gap-1.5">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>Interactive Google Map could not load right now.</span>
        </p>
        <p>
          Check your internet connection or Google Maps API configuration. You can still inspect or
          enter exact Latitude and Longitude values below.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Search + Quick Actions Bar */}
      <div className="flex flex-col lg:flex-row gap-2.5">
        <div className="relative flex-1">
          <div className="relative flex items-center">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3 pointer-events-none" />
            <input
              type="text"
              value={searchText}
              onInput={(e: FormEvent<HTMLInputElement>) => {
                setSearchText(e.currentTarget.value);
                setSearchSelectError('');
              }}
              placeholder="Search for school name, street, or address (e.g. Soyoye, Abeokuta)..."
              aria-label="Search for school or address on Google Maps"
              className="w-full pl-9 pr-16 py-2 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md focus:outline-none focus:ring-2 focus:ring-[#B58D3D]/50"
            />
            {(isLoading || resolvingPlace) && (
              <Loader2 className="w-4 h-4 animate-spin text-[#8A651D] absolute right-8" />
            )}
            {searchText && (
              <button
                type="button"
                onClick={() => {
                  setSearchText('');
                  resetSession();
                }}
                aria-label="Clear search"
                className="absolute right-2.5 p-0.5 text-[#64748B] hover:text-[#0F213E]"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="mt-1.5 px-3 py-2 bg-[#FEF2F2] border border-[#FCA5A5] rounded-md text-xs text-[#991B1B] flex items-center justify-between gap-2"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={retry}
                className="font-semibold underline hover:text-[#7F1D1D]"
              >
                Retry
              </button>
            </div>
          )}

          {searchSelectError && (
            <p className="mt-1 text-xs text-[#991B1B]">{searchSelectError}</p>
          )}

          {suggestions.length > 0 && (
            <ul
              role="listbox"
              aria-label="Address search results"
              className="absolute z-30 left-0 right-0 mt-1 bg-white border border-[#CBD5E1] rounded-md shadow-lg max-h-60 overflow-y-auto divide-y divide-[#EFEAE0]"
            >
              {suggestions.map((suggestion, idx) => {
                const pred = suggestion.placePrediction;
                if (!pred) return null;
                return (
                  <li key={pred.placeId || `${pred.text.text}-${idx}`}>
                    <button
                      type="button"
                      onClick={() => void handleSelectSuggestion(suggestion)}
                      className="w-full text-left px-3 py-2.5 text-xs hover:bg-[#FAF7F0] flex items-start gap-2 transition-colors"
                    >
                      <MapPin className="w-3.5 h-3.5 text-[#8A651D] shrink-0 mt-0.5" />
                      <span className="text-[#0F213E] font-medium">{pred.text.text}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleCenterOnPin}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-[#CBD5E1] bg-[#FAF7F0] hover:bg-[#EFEAE0] text-[#0F213E] rounded-md transition-colors"
          >
            <Compass className="w-3.5 h-3.5 text-[#8A651D]" />
            <span>Center on Pin</span>
          </button>
          <button
            type="button"
            disabled={locatingCurrentGps}
            onClick={handleUseCurrentGps}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-[#CBD5E1] bg-[#FAF7F0] hover:bg-[#EFEAE0] text-[#0F213E] rounded-md transition-colors disabled:opacity-60"
          >
            {locatingCurrentGps ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#8A651D]" />
            ) : (
              <Crosshair className="w-3.5 h-3.5 text-[#8A651D]" />
            )}
            <span>{locatingCurrentGps ? 'Locating...' : 'Use Current GPS'}</span>
          </button>
          {hasUnsavedMove && (
            <button
              type="button"
              onClick={handleResetToSaved}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-[#FCD34D] bg-[#FEF3C7] hover:bg-[#FDE68A] text-[#92400E] rounded-md transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset to Saved</span>
            </button>
          )}
        </div>
      </div>

      {gpsStatusMsg && (
        <p className="text-xs text-[#475569] bg-[#FAF7F0] border border-[#E4DFD5] rounded-md px-3 py-2">
          {gpsStatusMsg}
        </p>
      )}

      {selectedPlaceLabel && (
        <p className="text-xs text-[#065F46] bg-[#ECFDF5] border border-[#A7F3D0] rounded-md px-3 py-2 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>
            Pinned search result: <strong>{selectedPlaceLabel}</strong>. Drag the marker or click
            the map to fine-tune the exact campus gate/building coordinate.
          </span>
        </p>
      )}

      {/* Interactive Google Map Canvas */}
      <div className="relative w-full h-[380px] sm:h-[420px] rounded-lg overflow-hidden border border-[#CBD5E1] bg-[#EFEAE0]">
        <GoogleMap
          defaultCenter={{ lat: latitude, lng: longitude }}
          defaultZoom={17}
          mapId="DEMO_MAP_ID"
          gestureHandling="greedy"
          streetViewControl={false}
          fullscreenControl={true}
          mapTypeControl={true}
          onClick={handleMapClick}
          internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
          style={{ width: '100%', height: '100%' }}
        >
          <AdvancedMarker
            position={{ lat: latitude, lng: longitude }}
            draggable={true}
            onDragEnd={handleMarkerDragEnd}
            title="D'Light College Campus Location (Drag to reposition)"
          >
            <Pin
              background="#0F213E"
              borderColor="#B58D3D"
              glyphColor="#FAF7F0"
              scale={1.2}
            />
          </AdvancedMarker>
        </GoogleMap>

        <div className="absolute bottom-3 left-3 z-10 bg-white/95 backdrop-blur-sm border border-[#E4DFD5] rounded-md px-3 py-1.5 text-[11px] text-[#0F213E] shadow-sm pointer-events-none">
          Click anywhere on the map or drag the pin · Gold circle shows <strong>{radiusMeters}m</strong>{' '}
          geofence radius
        </div>
      </div>

      {/* Live Latitude & Longitude Preview Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-[#FAF7F0] border border-[#E4DFD5] rounded-md p-3 text-xs">
        <div>
          <p className="text-[#64748B] uppercase tracking-wider text-[10px] font-semibold">
            Selected Latitude
          </p>
          <p className="font-mono font-semibold text-sm text-[#0F213E] mt-0.5">
            {latitude.toFixed(6)}
          </p>
        </div>
        <div>
          <p className="text-[#64748B] uppercase tracking-wider text-[10px] font-semibold">
            Selected Longitude
          </p>
          <p className="font-mono font-semibold text-sm text-[#0F213E] mt-0.5">
            {longitude.toFixed(6)}
          </p>
        </div>
        <div>
          <p className="text-[#64748B] uppercase tracking-wider text-[10px] font-semibold">
            Location Status
          </p>
          {hasUnsavedMove ? (
            <p className="text-[#92400E] font-semibold mt-0.5">
              Unsaved change ({deltaFromSavedMeters}m from saved pin)
            </p>
          ) : (
            <p className="text-[#065F46] font-semibold mt-0.5">
              Matches saved campus coordinates
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

export interface CampusLocationPickerProps {
  latitude: number;
  longitude: number;
  radiusMeters: number;
  savedLatitude: number | null;
  savedLongitude: number | null;
  onChangeCoordinates: (lat: number, lng: number) => void;
}

export function CampusLocationPicker(props: CampusLocationPickerProps) {
  if (!MAPS_API_KEY) {
    return (
      <div className="border border-[#FCD34D] bg-[#FEF3C7] rounded-md p-4 text-xs text-[#92400E] space-y-1">
        <p className="font-semibold">Google Maps API key is not configured.</p>
        <p>
          Set <code>VITE_GOOGLE_MAPS_API_KEY</code> to enable the interactive map location picker.
          You can still enter campus coordinates manually below.
        </p>
      </div>
    );
  }

  return (
    <APIProvider apiKey={MAPS_API_KEY} language="en" region="NG">
      <CampusLocationPickerInner {...props} />
    </APIProvider>
  );
}
