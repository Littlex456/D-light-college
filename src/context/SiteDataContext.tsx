import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { DEFAULT_PUBLIC_SITE_DATA } from '../data/defaultContent';
import { PublicSiteData } from '../types/school';

interface SiteDataContextValue {
  siteData: PublicSiteData;
  isLoading: boolean;
  loadError: string | null;
  refreshSiteData: () => Promise<void>;
}

const SiteDataContext = createContext<SiteDataContextValue>({
  siteData: DEFAULT_PUBLIC_SITE_DATA,
  isLoading: false,
  loadError: null,
  refreshSiteData: async () => {},
});

export function SiteDataProvider({ children }: { children: React.ReactNode }) {
  const [siteData, setSiteData] = useState<PublicSiteData>(DEFAULT_PUBLIC_SITE_DATA);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const refreshSiteData = useCallback(async () => {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch('/api/public/site-data', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error('Could not load latest school updates.');
      }
      const payload = (await response.json()) as PublicSiteData;
      if (payload && payload.schoolInfo) {
        setSiteData(payload);
        setLoadError(null);
      }
    } catch (err) {
      console.error('Error loading site data:', err);
      setLoadError('Showing standard school directory information.');
    } finally {
      window.clearTimeout(timeoutId);
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshSiteData();
  }, [refreshSiteData]);

  return (
    <SiteDataContext.Provider value={{ siteData, isLoading, loadError, refreshSiteData }}>
      {children}
    </SiteDataContext.Provider>
  );
}

export function useSiteData() {
  return useContext(SiteDataContext);
}
