import { Moon, ShieldCheck, Sun } from 'lucide-react';
import { SOURCE_COVERAGE_STATUS } from '../data/demoData';
import type { TimeZoneCode } from '../types/market';

interface SettingsViewProps {
  theme: 'dark' | 'light';
  timeZone: TimeZoneCode;
  onChangeTheme: (theme: 'dark' | 'light') => void;
  onChangeTimeZone: (tz: TimeZoneCode) => void;
}

export function SettingsView({
  theme,
  timeZone,
  onChangeTheme,
  onChangeTimeZone,
}: SettingsViewProps) {
  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-[#F8FAFC]">
          Settings, Sources &amp; Compliance
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-[#94A3B8]">
          Display preferences, source hierarchy coverage, and regulatory transparency disclosures.
        </p>
      </div>

      {/* Preferences */}
      <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">Appearance</h2>
            <p className="text-xs text-slate-500 dark:text-[#94A3B8]">Switch between professional dark mode and daylight light mode.</p>
          </div>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B1120]">
            <button
              type="button"
              onClick={() => onChangeTheme('dark')}
              className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 text-xs font-medium rounded-md cursor-pointer ${
                theme === 'dark' ? 'bg-[#172033] text-[#F8FAFC]' : 'text-slate-600'
              }`}
            >
              <Moon className="w-3.5 h-3.5" aria-hidden="true" />
              Dark
            </button>
            <button
              type="button"
              onClick={() => onChangeTheme('light')}
              className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 text-xs font-medium rounded-md cursor-pointer ${
                theme === 'light' ? 'bg-white text-slate-900 shadow-sm' : 'text-[#94A3B8]'
              }`}
            >
              <Sun className="w-3.5 h-3.5" aria-hidden="true" />
              Light
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-4 border-t border-slate-200 dark:border-[#253249]">
          <div>
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">Display Timezone</h2>
            <p className="text-xs text-slate-500 dark:text-[#94A3B8]">Indian Standard Time (IST) is default for NSE/BSE schedules.</p>
          </div>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B1120]">
            {(['IST', 'UTC', 'EST'] as TimeZoneCode[]).map((tz) => (
              <button
                key={tz}
                type="button"
                onClick={() => onChangeTimeZone(tz)}
                className={`min-h-[36px] px-3 text-xs font-mono font-semibold rounded-md cursor-pointer ${
                  timeZone === tz
                    ? 'bg-white dark:bg-[#172033] text-slate-900 dark:text-[#F8FAFC]'
                    : 'text-slate-600 dark:text-[#94A3B8]'
                }`}
              >
                {tz}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Source Coverage Panel */}
      <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-[#253249] flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#3B82F6]" aria-hidden="true" />
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
            Source Coverage Hierarchy (Levels 1–4)
          </h2>
        </div>
        <div className="divide-y divide-slate-200 dark:divide-[#253249]">
          {SOURCE_COVERAGE_STATUS.map((row) => (
            <div key={row.tier} className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div>
                <p className="font-semibold text-slate-900 dark:text-[#F8FAFC]">{row.tier}</p>
                <p className="text-slate-500 dark:text-[#94A3B8] mt-0.5">{row.sources}</p>
              </div>
              <div className="sm:text-right shrink-0">
                <p className="font-medium text-slate-800 dark:text-slate-200">{row.status}</p>
                <p className="text-slate-500 dark:text-[#94A3B8]">{row.access}</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Compliance Notice */}
      <div className="rounded-xl border border-slate-200 dark:border-[#253249] bg-white dark:bg-[#172033] p-5 space-y-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
        <h2 className="font-display text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">
          Financial Risk &amp; Anti-Hallucination Disclosures
        </h2>
        <ul className="list-disc pl-5 space-y-1">
          <li>Demonstration Mode prices, financial statements, and historical analogs are seeded illustrative records and are never labeled as live exchange feeds.</li>
          <li>The AI Research Assistant and Headline Verifier run live Google Search grounding on the server and cite returned URLs only.</li>
          <li>Unverified rumours, social media speculation, or disputed claims automatically fail the verification gate and withhold numerical predictions.</li>
          <li>Predictions represent probabilistic research estimates — stock investments involve risk, historical performance does not guarantee future results, and automated trade execution is disabled.</li>
          <li>Before commercial deployment, review SEBI investment research regulations and authorised exchange data licensing requirements.</li>
        </ul>
      </div>
    </div>
  );
}
