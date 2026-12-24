import { useEffect, useRef, useState } from 'react';
import { Cloud, Loader2, LogOut } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { sanitizePhotoUrl } from '../lib/firestoreValidation';

export function GoogleLogo({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

interface AuthButtonProps {
  onOpenWatchlists?: () => void;
}

export function AuthButton({ onOpenWatchlists }: AuthButtonProps) {
  const { user, authReady, signingIn, signInWithGoogle, signOutUser } = useAuth();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  if (!authReady) {
    return (
      <div
        aria-hidden="true"
        className="h-[38px] w-[86px] rounded-lg border border-slate-200 dark:border-[#253249] bg-slate-100/60 dark:bg-[#172033]/60 animate-pulse"
      />
    );
  }

  if (!user) {
    return (
      <button
        type="button"
        onClick={() => void signInWithGoogle()}
        disabled={signingIn}
        aria-label="Sign in with Google"
        className="min-h-[38px] px-2.5 sm:px-3 inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-slate-800 dark:text-[#F8FAFC] hover:border-[#3B82F6] disabled:opacity-60 whitespace-nowrap cursor-pointer"
      >
        {signingIn ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#3B82F6]" aria-hidden="true" />
        ) : (
          <GoogleLogo className="w-3.5 h-3.5 shrink-0" />
        )}
        <span className="sm:hidden">Sign in</span>
        <span className="hidden sm:inline">Sign in with Google</span>
      </button>
    );
  }

  const safePhoto = sanitizePhotoUrl(user.photoURL);
  const labelName = user.displayName || user.email?.split('@')[0] || 'Account';
  const initial = labelName.charAt(0).toUpperCase();

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={`Account menu for ${labelName}`}
        className="min-h-[38px] pl-1.5 pr-2 sm:pr-2.5 inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] text-slate-800 dark:text-[#F8FAFC] hover:border-[#3B82F6] cursor-pointer"
      >
        {safePhoto ? (
          <img
            src={safePhoto}
            alt=""
            className="w-6 h-6 rounded-full object-cover shrink-0"
            referrerPolicy="no-referrer"
          />
        ) : (
          <span className="w-6 h-6 rounded-full bg-[#3B82F6] text-white text-[11px] font-bold flex items-center justify-center shrink-0">
            {initial}
          </span>
        )}
        <span className="hidden sm:inline text-xs font-medium max-w-[110px] truncate">
          {labelName}
        </span>
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-2 w-60 rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#111827] shadow-lg p-3 space-y-2.5 z-50"
        >
          <div className="min-w-0 pb-2 border-b border-slate-200 dark:border-[#253249]">
            <p className="text-xs font-semibold text-slate-900 dark:text-[#F8FAFC] truncate">
              {labelName}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] truncate">
              {user.email}
            </p>
            <p className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-emerald-600 dark:text-[#22C55E]">
              <Cloud className="w-3 h-3" aria-hidden="true" />
              Cloud sync active
            </p>
          </div>
          {onOpenWatchlists && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onOpenWatchlists();
              }}
              className="w-full min-h-[36px] px-2.5 text-left text-xs font-medium rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#172033] cursor-pointer"
            >
              Manage Watchlists
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              void signOutUser();
            }}
            className="w-full min-h-[36px] px-2.5 inline-flex items-center gap-2 text-xs font-medium rounded-lg text-red-600 dark:text-[#EF4444] hover:bg-red-50 dark:hover:bg-[#EF4444]/10 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Sign out</span>
          </button>
        </div>
      )}
    </div>
  );
}
