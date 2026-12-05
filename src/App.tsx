import { useEffect, useState } from 'react';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { AuthProvider } from './context/AuthContext';
import { SiteDataProvider } from './context/SiteDataContext';
import { AboutPage } from './pages/AboutPage';
import { AcademicsPage } from './pages/AcademicsPage';
import { AdmissionsPage } from './pages/AdmissionsPage';
import { ChangePasswordPage } from './pages/ChangePasswordPage';
import { ContactPage } from './pages/ContactPage';
import { GalleryPage } from './pages/GalleryPage';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { OfflinePage } from './pages/OfflinePage';
import { PortalRouterPage } from './pages/portal/PortalRouterPage';

function NotFoundPage() {
  return (
    <section className="py-24 px-4 sm:px-6 lg:px-8 max-w-3xl mx-auto text-center space-y-5">
      <p className="font-mono text-xs uppercase tracking-widest text-[#8A651D]">404</p>
      <h1 className="font-serif text-4xl font-semibold text-[#0F213E]">Page Not Found</h1>
      <p className="text-base text-[#475569]">
        The page you requested could not be found. Return to the D'Light College homepage to
        explore academics, admissions, and campus life.
      </p>
      <div className="pt-2">
        <Link
          to="/"
          className="inline-flex items-center px-6 py-3 text-sm font-semibold text-[#FAF7F0] bg-[#0F213E] hover:bg-[#19335D] rounded-md transition-colors"
        >
          Back to Home
        </Link>
      </div>
    </section>
  );
}

export default function App() {
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);

  useEffect(() => {
    const handleQuotaExceeded = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuotaExceeded);
  }, []);

  return (
    <BrowserRouter>
      {gmpQuotaExceeded && (
        <div
          role="alert"
          className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm"
        >
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}
      <AuthProvider>
        <SiteDataProvider>
          <Routes>
            {/* Private Role-Scoped Portal Route */}
            <Route path="/portal" element={<PortalRouterPage />} />

            {/* Public Website + Auth Gate Routes */}
            <Route
              path="*"
              element={
                <Layout>
                  <Routes>
                    <Route path="/" element={<HomePage />} />
                    <Route path="/about" element={<AboutPage />} />
                    <Route path="/academics" element={<AcademicsPage />} />
                    <Route path="/admissions" element={<AdmissionsPage />} />
                    <Route path="/gallery" element={<GalleryPage />} />
                    <Route path="/contact" element={<ContactPage />} />
                    <Route path="/login" element={<LoginPage />} />
                    <Route path="/change-password" element={<ChangePasswordPage />} />
                    <Route path="/offline" element={<OfflinePage />} />
                    <Route path="*" element={<NotFoundPage />} />
                  </Routes>
                </Layout>
              }
            />
          </Routes>
        </SiteDataProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
