import { ReactNode, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { KeyRound, LogOut, Menu, X } from 'lucide-react';
import { NotificationBell } from '../../components/NotificationBell';
import { OfflineIndicator } from '../../components/OfflineIndicator';
import { ActionButton, useAsyncLock } from '../../components/PortalUi';
import { PWAInstallButton } from '../../components/PWAInstallButton';
import { useAuth } from '../../context/AuthContext';

export interface PortalNavItem {
  id: string;
  label: string;
  icon: ReactNode;
}

interface PortalShellProps {
  portalTitle: string;
  navItems: PortalNavItem[];
  activeTab: string;
  onSelectTab: (tabId: string) => void;
  children: ReactNode;
}

export function PortalShell({
  portalTitle,
  navItems,
  activeTab,
  onSelectTab,
  children,
}: PortalShellProps) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { isBusy, runWithLock } = useAsyncLock();

  async function handleSignOut() {
    await runWithLock('signout', async () => {
      await logout();
      navigate('/login');
    });
  }

  return (
    <div className="min-h-screen bg-[#FAF7F0] text-[#0F213E] flex flex-col safe-area-bottom">
      <OfflineIndicator />
      {/* Top Portal Bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-[#E4DFD5] safe-area-top">
        <div className="h-16 px-4 sm:px-6 flex items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label="Toggle portal navigation"
              className="lg:hidden inline-flex items-center justify-center w-11 h-11 rounded-md border border-[#E4DFD5] text-[#0F213E] hover:bg-[#FAF7F0] cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>

            <div className="min-w-0">
              <p className="font-serif text-base sm:text-lg font-semibold text-[#0F213E] truncate">
                D&apos;Light College · {portalTitle}
              </p>
              <p className="text-xs text-[#64748B] truncate">
                {user?.displayName || 'Portal Member'}
                {user?.portalId ? ` · ${user.portalId}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <PWAInstallButton variant="portal" />
            <NotificationBell />
            <Link
              to="/"
              className="hidden md:inline-flex items-center min-h-[36px] px-3 py-1.5 text-xs font-medium text-[#475569] hover:text-[#0F213E] border border-[#E4DFD5] rounded-md"
            >
              Public Website
            </Link>
            <Link
              to="/change-password"
              className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-medium text-[#0F213E] bg-[#FAF7F0] hover:bg-[#EFEAE0] border border-[#E4DFD5] rounded-md"
            >
              <KeyRound className="w-3.5 h-3.5 text-[#8A651D]" />
              <span className="hidden sm:inline">Password</span>
            </Link>
            <ActionButton
              variant="primary"
              size="sm"
              loading={isBusy('signout')}
              loadingLabel="Signing out..."
              icon={<LogOut className="w-3.5 h-3.5" />}
              onClick={handleSignOut}
            >
              <span className="hidden xs:inline sm:inline">Sign Out</span>
            </ActionButton>
          </div>
        </div>
      </header>

      <div className="flex-1 flex max-w-[1440px] w-full mx-auto">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:block w-64 shrink-0 bg-white border-r border-[#E4DFD5] p-4">
          <nav aria-label={portalTitle} className="space-y-1">
            {navItems.map((item) => {
              const active = item.id === activeTab;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`w-full flex items-center gap-3 min-h-[42px] px-3.5 py-2.5 text-sm font-medium rounded-md text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#0F213E] text-[#FAF7F0]'
                      : 'text-[#475569] hover:bg-[#FAF7F0] hover:text-[#0F213E]'
                  }`}
                >
                  <span className={active ? 'text-[#D6B46B]' : 'text-[#8A651D]'}>{item.icon}</span>
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Mobile Nav Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden fixed inset-x-0 top-16 z-20 bg-white border-b border-[#E4DFD5] p-3 shadow-md max-h-[75vh] overflow-y-auto">
            <nav className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {navItems.map((item) => {
                const active = item.id === activeTab;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex items-center gap-2 min-h-[44px] px-3 py-2.5 text-xs font-medium rounded-md text-left cursor-pointer ${
                      active ? 'bg-[#0F213E] text-[#FAF7F0]' : 'bg-[#FAF7F0] text-[#0F213E]'
                    }`}
                  >
                    {item.icon}
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>
        )}

        {/* Main Workspace */}
        <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
