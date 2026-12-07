import { FormEvent, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { ActionButton, StatusBanner, useAsyncLock } from '../components/PortalUi';
import { useAuth } from '../context/AuthContext';

type LoginTab = 'staff_student' | 'principal' | 'director';

export function LoginPage() {
  const navigate = useNavigate();
  const { user, loginWithCredentials, loginPrincipalWithGoogle } = useAuth();
  const [tab, setTab] = useState<LoginTab>('staff_student');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [principalIdentifier, setPrincipalIdentifier] = useState('PR-PRINCIPAL');
  const [principalPassword, setPrincipalPassword] = useState('');
  const [directorIdentifier, setDirectorIdentifier] = useState('DR-DIRECTOR');
  const [directorPassword, setDirectorPassword] = useState('');
  const { isBusy, runWithLock } = useAsyncLock();
  const submitting = isBusy();
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    if (user) {
      if (user.mustChangePassword) {
        navigate('/change-password', { replace: true });
      } else {
        navigate('/portal', { replace: true });
      }
    }
  }, [user, navigate]);

  async function handleStaffStudentSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMessage('');
    await runWithLock('staff_login', async () => {
      try {
        const signedIn = await loginWithCredentials(identifier.trim(), password, [
          'student',
          'teacher',
        ]);
        if (signedIn.mustChangePassword) {
          navigate('/change-password', { replace: true });
        } else {
          navigate('/portal', { replace: true });
        }
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Sign in failed.');
      }
    });
  }

  async function handlePrincipalGoogle() {
    setErrorMessage('');
    await runWithLock('principal_google', async () => {
      try {
        await loginPrincipalWithGoogle();
        navigate('/portal', { replace: true });
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Google Principal sign-in failed.');
      }
    });
  }

  async function handlePrincipalCredentials(e: FormEvent) {
    e.preventDefault();
    setErrorMessage('');
    await runWithLock('principal_creds', async () => {
      try {
        const signedIn = await loginWithCredentials(
          principalIdentifier.trim(),
          principalPassword,
          ['principal']
        );
        if (signedIn.mustChangePassword) {
          navigate('/change-password', { replace: true });
        } else {
          navigate('/portal', { replace: true });
        }
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Principal sign-in failed.');
      }
    });
  }

  async function handleDirectorCredentials(e: FormEvent) {
    e.preventDefault();
    setErrorMessage('');
    await runWithLock('director_creds', async () => {
      try {
        const signedIn = await loginWithCredentials(
          directorIdentifier.trim(),
          directorPassword,
          ['director']
        );
        if (signedIn.mustChangePassword) {
          navigate('/change-password', { replace: true });
        } else {
          navigate('/portal', { replace: true });
        }
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Director sign-in failed.');
      }
    });
  }

  return (
    <section className="py-16 sm:py-24 px-4 sm:px-6 lg:px-8 max-w-5xl mx-auto">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
        {/* Left Guidance Column */}
        <div className="lg:col-span-5 space-y-5">
          <p className="font-mono text-xs uppercase tracking-widest text-[#8A651D]">
            D'Light College Portal
          </p>
          <h1 className="font-serif text-3xl sm:text-4xl font-semibold text-[#0F213E] leading-tight">
            School Management &amp; Learning Portal
          </h1>
          <p className="text-sm text-[#475569] leading-relaxed">
            Access your D'Light College account using the Student ID (
            <span className="font-mono text-[#0F213E]">DS-XXXXXX</span>) or Teacher ID (
            <span className="font-mono text-[#0F213E]">WT-XXXXXX</span>) issued by the Principal's Office.
          </p>

          <div className="bg-white border border-[#E4DFD5] rounded-lg p-5 space-y-3">
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-[#8A651D] shrink-0 mt-0.5" />
              <div className="text-xs text-[#475569] space-y-1.5 leading-relaxed">
                <p className="font-semibold text-[#0F213E]">Account Issuance Policy</p>
                <p>
                  There is no public student or teacher self-registration. New accounts and
                  temporary passwords are issued solely by the Principal.
                </p>
                <p>
                  First-time users are required to replace their six-digit temporary password
                  immediately upon sign-in.
                </p>
              </div>
            </div>
          </div>

          <p className="text-xs text-[#64748B]">
            Prospective families looking to apply?{' '}
            <Link to="/admissions#apply" className="font-medium text-[#0F213E] underline">
              Submit an Admission Application
            </Link>
            .
          </p>
        </div>

        {/* Right Login Form Card */}
        <div className="lg:col-span-7 bg-white border border-[#E4DFD5] rounded-lg p-6 sm:p-8 shadow-xs space-y-6">
          <div className="grid grid-cols-3 border border-[#E4DFD5] rounded-md p-1 bg-[#FAF7F0]">
            <button
              type="button"
              disabled={submitting}
              onClick={() => {
                setTab('staff_student');
                setErrorMessage('');
              }}
              className={`min-h-[42px] py-2 px-2 text-xs sm:text-sm font-semibold rounded-sm transition-colors cursor-pointer disabled:opacity-60 ${
                tab === 'staff_student'
                  ? 'bg-[#0F213E] text-[#FAF7F0]'
                  : 'text-[#475569] hover:text-[#0F213E]'
              }`}
            >
              Student &amp; Teacher
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => {
                setTab('principal');
                setErrorMessage('');
              }}
              className={`min-h-[42px] py-2 px-2 text-xs sm:text-sm font-semibold rounded-sm transition-colors cursor-pointer disabled:opacity-60 ${
                tab === 'principal'
                  ? 'bg-[#0F213E] text-[#FAF7F0]'
                  : 'text-[#475569] hover:text-[#0F213E]'
              }`}
            >
              Principal Office
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => {
                setTab('director');
                setErrorMessage('');
              }}
              className={`min-h-[42px] py-2 px-2 text-xs sm:text-sm font-semibold rounded-sm transition-colors cursor-pointer disabled:opacity-60 ${
                tab === 'director'
                  ? 'bg-[#0F213E] text-[#FAF7F0]'
                  : 'text-[#475569] hover:text-[#0F213E]'
              }`}
            >
              Director Office
            </button>
          </div>

          {errorMessage && (
            <StatusBanner
              type="error"
              message={errorMessage}
              onDismiss={() => setErrorMessage('')}
            />
          )}

          {tab === 'staff_student' ? (
            <form onSubmit={handleStaffStudentSubmit} className="space-y-5">
              <div>
                <label htmlFor="portalId" className="block text-sm font-medium text-[#0F213E] mb-1.5">
                  Student ID or Teacher ID
                </label>
                <input
                  id="portalId"
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="e.g. DS-482910 or WT-731504"
                  autoComplete="username"
                  className="w-full px-3.5 py-2.5 text-sm font-mono uppercase bg-[#FAF7F0] border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
                />
              </div>

              <div>
                <label htmlFor="portalPassword" className="block text-sm font-medium text-[#0F213E] mb-1.5">
                  Password
                </label>
                <input
                  id="portalPassword"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password or 6-digit temporary code"
                  autoComplete="current-password"
                  className="w-full px-3.5 py-2.5 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
                />
              </div>

              <ActionButton
                type="submit"
                variant="primary"
                loading={isBusy('staff_login')}
                disabled={submitting}
                loadingLabel="Signing in..."
                icon={<Lock className="w-4 h-4" />}
                className="w-full"
              >
                Sign In to Portal
              </ActionButton>
            </form>
          ) : tab === 'principal' ? (
            <div className="space-y-6">
              <div className="space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-[#475569]">
                  Verified Google Sign-In
                </p>
                <ActionButton
                  type="button"
                  variant="primary"
                  onClick={handlePrincipalGoogle}
                  loading={isBusy('principal_google')}
                  disabled={submitting}
                  loadingLabel="Verifying Google sign-in..."
                  icon={<KeyRound className="w-4 h-4 text-[#D6B46B]" />}
                  className="w-full"
                >
                  Sign In as Principal with Google
                </ActionButton>
              </div>

              <div className="relative">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-[#E4DFD5]" />
                </div>
                <div className="relative flex justify-center text-xs uppercase">
                  <span className="bg-white px-3 text-[#64748B]">Or Principal Credentials</span>
                </div>
              </div>

              <form onSubmit={handlePrincipalCredentials} className="space-y-4">
                <div>
                  <label htmlFor="principalId" className="block text-sm font-medium text-[#0F213E] mb-1.5">
                    Principal ID or Email
                  </label>
                  <input
                    id="principalId"
                    type="text"
                    required
                    value={principalIdentifier}
                    onChange={(e) => setPrincipalIdentifier(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
                  />
                </div>
                <div>
                  <label htmlFor="principalPassword" className="block text-sm font-medium text-[#0F213E] mb-1.5">
                    Portal Password
                  </label>
                  <input
                    id="principalPassword"
                    type="password"
                    required
                    value={principalPassword}
                    onChange={(e) => setPrincipalPassword(e.target.value)}
                    placeholder="Configured Principal portal password"
                    className="w-full px-3.5 py-2.5 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
                  />
                </div>
                <ActionButton
                  type="submit"
                  variant="secondary"
                  loading={isBusy('principal_creds')}
                  disabled={submitting}
                  loadingLabel="Signing in..."
                  className="w-full bg-[#FAF7F0] hover:bg-[#EFEAE0]"
                >
                  Sign In with Principal Password
                </ActionButton>
              </form>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="bg-[#FAF7F0] border border-[#E4DFD5] rounded-md p-3.5 text-xs text-[#475569] leading-relaxed">
                <p className="font-semibold text-[#0F213E] mb-0.5">
                  Executive Read-Only Oversight Portal
                </p>
                <p>
                  The Director account inspects academic, attendance, financial, and audit records
                  across D&apos;Light College without altering operational school data.
                </p>
              </div>

              <form onSubmit={handleDirectorCredentials} className="space-y-4">
                <div>
                  <label htmlFor="directorId" className="block text-sm font-medium text-[#0F213E] mb-1.5">
                    Director ID or Email
                  </label>
                  <input
                    id="directorId"
                    type="text"
                    required
                    value={directorIdentifier}
                    onChange={(e) => setDirectorIdentifier(e.target.value)}
                    placeholder="e.g. DR-DIRECTOR"
                    autoComplete="username"
                    className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#FAF7F0] border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
                  />
                </div>
                <div>
                  <label htmlFor="directorPassword" className="block text-sm font-medium text-[#0F213E] mb-1.5">
                    Director Password
                  </label>
                  <input
                    id="directorPassword"
                    type="password"
                    required
                    value={directorPassword}
                    onChange={(e) => setDirectorPassword(e.target.value)}
                    placeholder="Enter Director portal password"
                    autoComplete="current-password"
                    className="w-full px-3.5 py-2.5 text-sm bg-[#FAF7F0] border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
                  />
                </div>
                <ActionButton
                  type="submit"
                  variant="primary"
                  loading={isBusy('director_creds')}
                  disabled={submitting}
                  loadingLabel="Signing in..."
                  icon={<Lock className="w-4 h-4" />}
                  className="w-full"
                >
                  Sign In to Director Oversight
                </ActionButton>
              </form>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
