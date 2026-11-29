import React, { useState } from 'react';
import { BarChart3, Settings } from 'lucide-react';
import { useT } from '../../store/useAppStore';
import { SettingsView } from './SettingsView';
import { StatsView } from './StatsView';

export const MeView: React.FC = () => {
  const [subTab, setSubTab] = useState<'stats' | 'settings'>('stats');
  const { t } = useT();

  return (
    <div className="space-y-5">
      <div className="flex gap-2 bg-paper-2 p-1 rounded-full max-w-xs border border-line">
        <button
          type="button"
          onClick={() => setSubTab('stats')}
          className={`flex-1 h-9 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
            subTab === 'stats' ? 'bg-primary text-white shadow-subtle' : 'text-ink-2'
          }`}
        >
          <BarChart3 className="w-3.5 h-3.5" />
          <span>{t.stats.title}</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('settings')}
          className={`flex-1 h-9 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
            subTab === 'settings' ? 'bg-primary text-white shadow-subtle' : 'text-ink-2'
          }`}
        >
          <Settings className="w-3.5 h-3.5" />
          <span>{t.settings.title}</span>
        </button>
      </div>

      {subTab === 'stats' ? <StatsView /> : <SettingsView />}
    </div>
  );
};
