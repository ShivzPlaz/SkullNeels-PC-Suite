import { useState, useEffect } from 'react';
import SubTabBar from '../components/SubTabBar';
import DiscordOptimizerPanel from '../components/discord/DiscordOptimizerPanel';
import VoiceInputStudioPanel from '../components/discord/VoiceInputStudioPanel';
import WindowsAudioHygienePanel from '../components/discord/WindowsAudioHygienePanel';

const DISCORD_AUDIO_SUBTABS = [
  { id: 'discord', label: 'Discord Optimizer', icon: 'browser' },
  { id: 'voice', label: 'Voice Input Studio', icon: 'gaming' },
  { id: 'hygiene', label: 'Mic & Audio Hygiene', icon: 'optimizer' }
];

const VALID_SUBTABS = new Set(DISCORD_AUDIO_SUBTABS.map((t) => t.id));

export default function DiscordAudioTab({ onLog, initialSubTab = 'discord', subTabKey = 0 }) {
  const [subTab, setSubTab] = useState(VALID_SUBTABS.has(initialSubTab) ? initialSubTab : 'discord');

  useEffect(() => {
    if (VALID_SUBTABS.has(initialSubTab)) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab, subTabKey]);

  return (
    <div className="w-full max-w-[104rem] mx-auto space-y-5 font-sans">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SubTabBar
          tabs={DISCORD_AUDIO_SUBTABS}
          activeId={subTab}
          onChange={setSubTab}
          ariaLabel="Discord and Audio sections"
        />
      </div>

      {subTab === 'discord' && <DiscordOptimizerPanel onLog={onLog} />}
      {subTab === 'voice' && <VoiceInputStudioPanel onLog={onLog} />}
      {subTab === 'hygiene' && <WindowsAudioHygienePanel onLog={onLog} />}
    </div>
  );
}
