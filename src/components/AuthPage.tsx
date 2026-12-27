import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Layers,
  Lock,
  Mail,
  Play,
  User as UserIcon,
} from 'lucide-react';
import { registerWithEmail, signInWithEmail, signInWithGoogle } from '../firebase';
import {
  DEFAULT_SIGNUP_TRIAL_DAYS,
  PLAN_CATALOG,
  PlanTier,
  peekPendingLaunchPlan,
  savePendingLaunchPlan,
} from '../config/plans';
import studioImg from '../assets/images/landing_v1_hero_atelier_1797914953199.jpg';

export type AuthMode = 'login' | 'register';

interface AuthPageProps {
  initialMode: AuthMode;
  onChangeMode: (mode: AuthMode) => void;
  onBackHome: () => void;
  onExploreDemo?: () => void;
}

function formatFirebaseAuthError(err: unknown, mode: AuthMode): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  if (raw.includes('auth/popup-closed-by-user')) {
    return 'Google sign-in window was closed before completing.';
  }
  if (raw.includes('auth/operation-not-allowed')) {
    return 'Email & password sign-in is not enabled on this Firebase project yet. Please click "Continue with Google" above to sign in immediately.';
  }
  if (raw.includes('auth/invalid-credential') || raw.includes('auth/wrong-password')) {
    return 'Incorrect email or password. Please check your credentials and try again.';
  }
  if (raw.includes('auth/user-not-found')) {
    return 'No account found with that email address. Switch to Register to create your shop.';
  }
  if (raw.includes('auth/email-already-in-use')) {
    return 'An account with this email already exists. Switch to Login to sign in.';
  }
  if (raw.includes('auth/weak-password')) {
    return 'Please choose a password with at least 6 characters.';
  }
  if (raw.includes('auth/invalid-email')) {
    return 'Please enter a valid email address.';
  }
  return mode === 'register'
    ? 'Could not create your account. Please try again or continue with Google.'
    : 'Unable to sign in right now. Please try again or continue with Google.';
}

export const AuthPage: React.FC<AuthPageProps> = ({
  initialMode,
  onChangeMode,
  onBackHome,
  onExploreDemo,
}) => {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busyProvider, setBusyProvider] = useState<'google' | 'email' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [photoFailed, setPhotoFailed] = useState(false);

  useEffect(() => {
    setMode(initialMode);
    setError(null);
  }, [initialMode]);

  const selectedPlan: PlanTier = peekPendingLaunchPlan() ?? 'growth';
  const selectedPlanInfo = PLAN_CATALOG[selectedPlan];

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setError(null);
    onChangeMode(nextMode);
  };

  const handleGoogleAuth = async () => {
    setBusyProvider('google');
    setError(null);
    savePendingLaunchPlan(selectedPlan);
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(formatFirebaseAuthError(err, mode));
    } finally {
      setBusyProvider(null);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === 'register' && fullName.trim().length < 2) {
      setError('Please enter your name or shop owner name.');
      return;
    }
    if (!email.trim() || !email.includes('@')) {
      setError('Please enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    setBusyProvider('email');
    savePendingLaunchPlan(selectedPlan);
    try {
      if (mode === 'register') {
        await registerWithEmail(fullName, email, password);
      } else {
        await signInWithEmail(email, password);
      }
    } catch (err) {
      setError(formatFirebaseAuthError(err, mode));
    } finally {
      setBusyProvider(null);
    }
  };

  const isBusy = busyProvider !== null;

  return (
    <div className="min-h-screen bg-[#FAF9F6] text-[#0F172A] grid grid-cols-1 lg:grid-cols-12">
      {/* Left: Focused Authentication Column */}
      <div className="lg:col-span-6 flex flex-col justify-between px-5 py-6 sm:px-10 lg:px-14 lg:py-10 bg-white border-r border-[#E7E5E4]">
        <div className="flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-2 text-xs font-medium text-[#475569] hover:text-[#0F172A] transition-colors cursor-pointer min-h-[40px]"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Back to home</span>
          </button>

          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              onBackHome();
            }}
            className="inline-flex items-center gap-2 font-display text-base font-bold tracking-tight text-[#0F172A]"
          >
            <span
              aria-hidden="true"
              className="w-7 h-7 rounded-lg bg-[#0F172A] text-white inline-flex items-center justify-center"
            >
              <Layers className="w-3.5 h-3.5" />
            </span>
            <span>SocialDesk AI</span>
          </a>
        </div>

        <div className="w-full max-w-[420px] mx-auto py-8 lg:py-10 space-y-6">
          {/* Mode Switcher Tabs */}
          <div
            role="tablist"
            aria-label="Choose authentication mode"
            className="grid grid-cols-2 p-1 rounded-lg bg-[#F1F5F9]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              onClick={() => switchMode('login')}
              className={`min-h-[38px] rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                mode === 'login'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              onClick={() => switchMode('register')}
              className={`min-h-[38px] rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                mode === 'register'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              Create shop account
            </button>
          </div>

          <div className="space-y-1.5">
            <h1 className="font-display text-2xl sm:text-[28px] font-bold tracking-tight text-[#0F172A]">
              {mode === 'login'
                ? 'Welcome back to your inbox'
                : 'Start turning DMs into orders'}
            </h1>
            <p className="text-sm text-[#475569] leading-relaxed">
              {mode === 'login'
                ? 'Sign in to manage Facebook, Instagram, WhatsApp, and TikTok messages and orders.'
                : `Launch your isolated shop workspace with a ${DEFAULT_SIGNUP_TRIAL_DAYS}-day ${selectedPlanInfo.name} trial.`}
            </p>
          </div>

          {/* Primary Google Sign-In */}
          <button
            type="button"
            onClick={() => void handleGoogleAuth()}
            disabled={isBusy}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-lg border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-sm font-semibold text-[#0F172A] transition-colors flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-50"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
              />
            </svg>
            <span>
              {busyProvider === 'google'
                ? 'Connecting Google...'
                : mode === 'login'
                  ? 'Sign in with Google'
                  : 'Register with Google'}
            </span>
          </button>

          <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-xs text-[#475569] leading-relaxed">
            <span className="font-semibold text-[#0F172A]">Invited as a salesperson?</span>{' '}
            Don&apos;t create a new shop — click{' '}
            <span className="font-medium text-[#0F172A]">Sign in with Google</span> above with the
            Google email your owner invited to open the team inbox.
          </div>

          <div className="relative flex items-center py-1">
            <div className="flex-grow border-t border-[#E2E8F0]" />
            <span className="px-3 text-xs text-[#64748B]">or continue with email</span>
            <div className="flex-grow border-t border-[#E2E8F0]" />
          </div>

          {/* Email & Password Form */}
          <form onSubmit={(e) => void handleEmailSubmit(e)} className="space-y-4">
            {mode === 'register' && (
              <div className="space-y-1.5">
                <label
                  htmlFor="auth-full-name"
                  className="block text-xs font-medium text-[#334155]"
                >
                  Your name
                </label>
                <div className="relative">
                  <UserIcon
                    className="w-4 h-4 text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="auth-full-name"
                    type="text"
                    autoComplete="name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g., Sita Sharma"
                    className="w-full min-h-[42px] pl-10 pr-3.5 py-2 rounded-lg border border-[#CBD5E1] bg-white text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15"
                  />
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="auth-email"
                className="block text-xs font-medium text-[#334155]"
              >
                Email address
              </label>
              <div className="relative">
                <Mail
                  className="w-4 h-4 text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@yourshop.com"
                  className="w-full min-h-[42px] pl-10 pr-3.5 py-2 rounded-lg border border-[#CBD5E1] bg-white text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="auth-password"
                className="block text-xs font-medium text-[#334155]"
              >
                Password
              </label>
              <div className="relative">
                <Lock
                  className="w-4 h-4 text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'Minimum 6 characters' : 'Enter your password'}
                  className="w-full min-h-[42px] pl-10 pr-10 py-2 rounded-lg border border-[#CBD5E1] bg-white text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Eye className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C] leading-relaxed"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={isBusy}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-lg bg-[#2563EB] text-white text-sm font-semibold hover:bg-[#1D4ED8] disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <span>
                {busyProvider === 'email'
                  ? mode === 'login'
                    ? 'Signing in...'
                    : 'Creating shop...'
                  : mode === 'login'
                    ? 'Sign in to SocialDesk AI'
                    : 'Create Shop Account'}
              </span>
              <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
            </button>
          </form>

          {onExploreDemo && (
            <div className="pt-2 border-t border-[#F1F5F9] flex items-center justify-between gap-3 text-xs">
              <span className="text-[#64748B]">Want to preview first?</span>
              <button
                type="button"
                onClick={onExploreDemo}
                className="inline-flex items-center gap-1.5 font-semibold text-[#0F172A] hover:text-[#2563EB] transition-colors cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Explore Live Demo</span>
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-[11px] text-[#64748B]">
          <span>Protected by Firebase Authentication</span>
          <div className="flex items-center gap-4">
            <a href="/privacy" className="hover:text-[#0F172A]">
              Privacy
            </a>
            <a href="/terms" className="hover:text-[#0F172A]">
              Terms
            </a>
          </div>
        </div>
      </div>

      {/* Right: Calm Product Context Panel */}
      <div className="hidden lg:flex lg:col-span-6 flex-col justify-between p-12 xl:p-16 bg-[#0F172A] text-white">
        <div className="space-y-4 max-w-md">
          <p className="text-xs font-mono uppercase tracking-wider text-[#93C5FD]">
            Unified social commerce
          </p>
          <h2 className="font-display text-3xl font-bold tracking-tight text-white leading-tight">
            One workspace for Facebook, Instagram, WhatsApp, and TikTok orders.
          </h2>
          <p className="text-sm text-[#CBD5E1] leading-relaxed">
            Built for small and medium shop owners who want faster replies, zero lost comments, and clear payment and dispatch tracking.
          </p>
        </div>

        <div className="my-8 rounded-2xl overflow-hidden border border-white/10 aspect-[16/10] bg-[#1E293B]">
          {photoFailed ? (
            <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-[#94A3B8]">
              <ImageIcon className="w-6 h-6" aria-hidden="true" />
              <span className="text-xs">SocialDesk AI merchant workspace</span>
            </div>
          ) : (
            <img
              src={studioImg}
              alt="Boutique studio desk with folded apparel and commerce dashboard"
              referrerPolicy="no-referrer"
              onError={() => setPhotoFailed(true)}
              className="w-full h-full object-cover"
            />
          )}
        </div>

        <ul className="space-y-3 text-sm text-[#E2E8F0] max-w-md">
          <li className="flex items-start gap-2.5">
            <Check className="w-4 h-4 text-[#60A5FA] shrink-0 mt-0.5" aria-hidden="true" />
            <span>Consolidate DMs and post comments in one team inbox</span>
          </li>
          <li className="flex items-start gap-2.5">
            <Check className="w-4 h-4 text-[#60A5FA] shrink-0 mt-0.5" aria-hidden="true" />
            <span>Turn inquiries into tracked orders with QR, wallet, or COD links</span>
          </li>
          <li className="flex items-start gap-2.5">
            <Check className="w-4 h-4 text-[#60A5FA] shrink-0 mt-0.5" aria-hidden="true" />
            <span>{DEFAULT_SIGNUP_TRIAL_DAYS}-day free Growth trial · isolated shop database</span>
          </li>
        </ul>
      </div>
    </div>
  );
};
