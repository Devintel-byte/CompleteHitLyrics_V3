import { useCallback, useState } from 'react';
import { Gauge, Images, Monitor, Palette, Playlist, Sliders, Trophy, UsersThree, VinylRecord, Wrench } from '@phosphor-icons/react';
import type { Icon } from '@phosphor-icons/react';
import { DEFAULT_SETTINGS } from '@shared/settings';
import { useTheme } from '../lib/use-theme';
import { BRAND } from '../lib/brand';
import { Button, NoticeProvider, SettingsProvider, admin, useLoad, useRun } from './ui';
import { SongsSection } from './sections/Songs';
import { PacksSection } from './sections/Packs';
import { BrandingSection, GameSettingsSection } from './sections/Settings';
import { CompetitionsSection, MaintenanceSection, OverviewSection, SessionsSection } from './sections/Ops';
import { ThemeSection } from './sections/Theme';
import { ScreensSection } from './sections/Screens';

type SectionId =
  | 'overview' | 'sessions' | 'competitions'
  | 'songs' | 'packs'
  | 'settings' | 'theme' | 'screens' | 'branding' | 'maintenance';

interface NavItem { id: SectionId; label: string; icon: Icon }

/**
 * Grouped so the rail reads as the operator's day: check the booth, build the show, set it up,
 * then look at what happened.
 */
const GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: 'Run',
    items: [
      { id: 'overview', label: 'Booth', icon: Gauge },
      { id: 'sessions', label: 'Sessions', icon: UsersThree },
      { id: 'competitions', label: 'Leaderboards', icon: Trophy },
    ],
  },
  {
    label: 'Build',
    items: [
      { id: 'songs', label: 'Songs', icon: VinylRecord },
      { id: 'packs', label: 'Packs', icon: Playlist },
    ],
  },
  {
    label: 'Set up',
    items: [
      { id: 'settings', label: 'Gameplay', icon: Sliders },
      { id: 'theme', label: 'Theme', icon: Palette },
      { id: 'screens', label: 'Displays', icon: Monitor },
      { id: 'branding', label: 'Logo & words', icon: Images },
      { id: 'maintenance', label: 'Backup', icon: Wrench },
    ],
  },
];

const SECTIONS = GROUPS.flatMap((g) => g.items);

/** The sentence under each section heading: what this page is for, in the operator's words. */
const BLURB: Record<SectionId, string> = {
  overview: 'Whether the booth is ready to take a player right now.',
  sessions: 'Every game played on this machine, and what happened in each round.',
  competitions: 'Scoreboards. Start a fresh one to reset the standings between events.',
  songs: 'Your library. A song needs audio, timing marks, three answers and a rights note.',
  packs: 'The five songs a player gets, in order. One pack is live at a time.',
  settings: 'Timers, scoring and captions. Changes apply to the next player, never mid-game.',
  theme: 'Colour, type and feel, across the booth, the leaderboard screen and this window.',
  screens: 'Which monitor shows the game, and whether a leaderboard runs on its own screen.',
  branding: 'Your logo, background and the words players read.',
  maintenance: 'Backups, restores and clearing out unused files.',
};

export function AdminApp() {
  return <NoticeProvider><Shell /></NoticeProvider>;
}

function Shell() {
  const [section, setSection] = useState<SectionId>('overview');
  const { run } = useRun();
  const settings = useLoad(() => admin().settingsGet());
  const theme = settings.data?.theme;
  useTheme(theme?.applyToDashboard === false ? { ...DEFAULT_SETTINGS.theme } : theme);
  const onSettingsChanged = useCallback(() => { void settings.reload(); }, [settings.reload]); // eslint-disable-line react-hooks/exhaustive-deps

  const Section = {
    overview: () => <OverviewSection onLaunch={() => run(() => admin().launchGame())} />,
    songs: SongsSection,
    packs: PacksSection,
    settings: GameSettingsSection,
    branding: BrandingSection,
    theme: ThemeSection,
    screens: ScreensSection,
    sessions: SessionsSection,
    competitions: CompetitionsSection,
    maintenance: MaintenanceSection,
  }[section];

  const current = SECTIONS.find((x) => x.id === section);

  return (
    <div className="admin-root flex h-full overflow-hidden">
      <nav className="rail flex w-56 shrink-0 flex-col py-4" aria-label="Sections">
        <div className="px-4 pb-5">
          {/* Both tones are rendered; the theme's light/dark mode decides which one shows. */}
          <img className="rail-logo on-dark" src={BRAND.logoOnDark} alt={BRAND.eventName} />
          <img className="rail-logo on-light" src={BRAND.logoOnLight} alt={BRAND.eventName} />
          <p className="rail-mark mt-2.5 text-[0.82rem] whitespace-nowrap">Complete the Hit</p>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto">
          {GROUPS.map((g) => (
            <div key={g.label}>
              <p className="px-4 pb-1.5 text-[0.7rem] font-bold text-ink-faint">{g.label}</p>
              {g.items.map((x) => (
                <button key={x.id} onClick={() => setSection(x.id)} data-testid={`nav-${x.id}`} data-active={section === x.id} className="nav-item w-full">
                  <x.icon size={16} className={section === x.id ? 'text-brand' : 'opacity-70'} aria-hidden="true" />
                  {x.label}
                </button>
              ))}
            </div>
          ))}
        </div>

        <div className="px-4 pt-4">
          <Button className="w-full" onClick={() => run(() => admin().launchGame())} data-testid="nav-launch">Launch game</Button>
        </div>
      </nav>

      <main className="min-w-0 flex-1 overflow-y-auto" data-testid={`section-${section}`}>
        <header className="sticky top-0 z-20 border-b-2 border-line bg-page">
          <div className="mx-auto max-w-[78rem] px-7 py-5">
            <h1 className="h-display text-[1.9rem]">{current?.label}</h1>
            <p className="mt-1 max-w-[70ch] text-sm text-ink-dim">{BLURB[section]}</p>
          </div>
        </header>
        {/* A measure: long lines of settings text are unreadable across a 4K monitor. */}
        <div className="mx-auto max-w-[78rem] px-7 py-6">
          <SettingsProvider onChanged={onSettingsChanged}>
            <Section />
          </SettingsProvider>
        </div>
      </main>
    </div>
  );
}
