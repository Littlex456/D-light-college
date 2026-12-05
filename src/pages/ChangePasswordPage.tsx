import { FormEvent, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { KeyRound, ShieldAlert } from 'lucide-react';
import { ActionButton, StatusBanner, useAsyncLock } from '../components/PortalUi';
import { useAuth } from '../context/AuthContext';

export function ChangePasswordPage() {
  const navigate = useNavigate();
  const { user, changePassword, logout } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const { isBusy, runWithLock } = useAsyncLock();
  const submitting = isBusy();
  const [errorMessage, setErrorMessage] = useState('');

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMessage('');
    if (newPassword !== confirmPassword) {
      setErrorMessage('New password and confirmation do not match.');
      return;
    }

    await runWithLock('save_password', async () => {
      try {
        await changePassword(currentPassword, newPassword);
        navigate('/portal', { replace: true });
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Unable to update password.');
      }
    });
  }

  return (
    <section className="py-16 sm:py-24 px-4 sm:px-6 lg:px-8 max-w-lg mx-auto">
      <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 sm:p-8 shadow-xs space-y-6">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-widest text-[#8A651D]">
            <KeyRound className="w-4 h-4" />
            <span>Portal Security</span>
          </div>
          <h1 className="font-serif text-2xl sm:text-3xl font-semibold text-[#0F213E]">
            {user.mustChangePassword ? 'Set Your Personal Password' : 'Change Portal Password'}
          </h1>
          <p className="text-sm text-[#475569] leading-relaxed">
            {user.mustChangePassword
              ? `Welcome, ${user.displayName || user.portalId}. Because you signed in with a temporary six-digit code, please create a strong personal password before opening your dashboard.`
              : `Update the password for ${user.portalId || user.email || 'your account'}.`}
          </p>
        </div>

        {user.mustChangePassword && (
          <div className="flex items-start gap-2.5 bg-[#FAF7F0] border border-[#E4DFD5] rounded-md p-3.5 text-xs text-[#475569]">
            <ShieldAlert className="w-4 h-4 text-[#B58D3D] shrink-0 mt-0.5" />
            <span>
              Choose at least 8 characters including both letters and numbers. Do not share your new
              password with anyone.
            </span>
          </div>
        )}

        {errorMessage && (
          <StatusBanner
            type="error"
            message={errorMessage}
            onDismiss={() => setErrorMessage('')}
          />
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {user.role !== 'principal' && (
            <div>
              <label htmlFor="currentPw" className="block text-sm font-medium text-[#0F213E] mb-1.5">
                {user.mustChangePassword ? 'Temporary 6-Digit Password' : 'Current Password'}
              </label>
              <input
                id="currentPw"
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
              />
            </div>
          )}

          {user.role === 'principal' && !user.mustChangePassword && (
            <div>
              <label htmlFor="currentPrincipalPw" className="block text-sm font-medium text-[#0F213E] mb-1.5">
                Current Password (leave blank if setting for the first time)
              </label>
              <input
                id="currentPrincipalPw"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
              />
            </div>
          )}

          <div>
            <label htmlFor="newPw" className="block text-sm font-medium text-[#0F213E] mb-1.5">
              New Password
            </label>
            <input
              id="newPw"
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Minimum 8 characters with letters & numbers"
              className="w-full px-3.5 py-2.5 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
            />
          </div>

          <div>
            <label htmlFor="confirmPw" className="block text-sm font-medium text-[#0F213E] mb-1.5">
              Confirm New Password
            </label>
            <input
              id="confirmPw"
              type="password"
              required
              minLength={8}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
            />
          </div>

          <div className="pt-2 flex items-center justify-between gap-3">
            <ActionButton
              type="button"
              variant="ghost"
              disabled={submitting}
              loading={isBusy('logout')}
              loadingLabel="Signing out..."
              onClick={() => {
                if (user.mustChangePassword) {
                  void runWithLock('logout', async () => {
                    await logout();
                    navigate('/login');
                  });
                } else {
                  navigate('/portal');
                }
              }}
            >
              {user.mustChangePassword ? 'Sign Out' : 'Cancel'}
            </ActionButton>

            <ActionButton
              type="submit"
              variant="primary"
              loading={isBusy('save_password')}
              disabled={submitting}
              loadingLabel="Updating..."
            >
              Save Password &amp; Continue
            </ActionButton>
          </div>
        </form>
      </div>
    </section>
  );
}
