import React from 'react';
import { Moon, RefreshCw, Wind } from 'lucide-react';
import { LunaraCharacter } from '../components/shared/LunaraCharacter';
import { PageHeader } from '../components/shared/PageHeader';
import { Button } from '../components/ui/Button';
import { LUNARA_REACTIONS, useLunaraPresence } from '../hooks/useLunaraPresence';
import { useLunaraMode } from '../hooks/useLunaraMode';

export const LunaraPage: React.FC = () => {
  const presence = useLunaraPresence();
  const { mode, setMode } = useLunaraMode();

  const toggleQuiet = () => {
    if (mode === 'sleep') return;
    if (mode === 'quiet') {
      setMode('normal');
      return;
    }
    presence.showCharacterMessage('quiet-mode');
    setMode('quiet');
  };

  const toggleSleep = () => {
    if (mode === 'sleep') {
      presence.showCharacterMessage('wake');
      setMode('normal');
      return;
    }
    presence.showCharacterMessage('sleep-mode');
    setMode('sleep');
  };

  return (
    <div className="space-y-5 md:space-y-6">
      <PageHeader
        eyebrow={presence.greeting}
        title="A moment with Lunara"
        description="A quiet place to pause, choose a gentle thought, or simply be here."
      />

      <section
        aria-label="Lunara's celestial stage"
        data-mode={mode}
        className={`relative isolate flex min-h-[clamp(16rem,48vh,28rem)] items-center justify-center overflow-hidden rounded-[26px] border border-[var(--border-subtle)] transition-colors duration-500 motion-reduce:transition-none ${
          mode === 'quiet'
            ? 'bg-[var(--surface-blue)]/25'
            : mode === 'sleep'
              ? 'bg-[var(--surface-lavender)]/30'
              : 'bg-[var(--surface-main)]/20'
        }`}
      >
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 transition-opacity duration-500 motion-reduce:transition-none ${
            mode === 'normal'
              ? 'opacity-100'
              : mode === 'quiet'
                ? 'opacity-40'
                : 'opacity-25'
          }`}
          style={{
            background:
              'radial-gradient(ellipse at 50% 45%, rgba(155,112,220,0.2), transparent 62%)',
          }}
        />
        <LunaraCharacter
          mode={mode}
          firstGreeting={presence.isFirstVisit}
          onReaction={presence.showCharacterMessage}
          className="relative z-10 aspect-video w-full max-w-[min(44rem,calc(48vh*1.7778))]"
        />
        {mode === 'sleep' && (
          <div className="absolute right-4 top-4 z-20 inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-main)]/75 px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] backdrop-blur-sm sm:right-6 sm:top-6">
            <Moon className="h-3.5 w-3.5" aria-hidden="true" />
            Resting quietly
          </div>
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(18rem,0.65fr)]">
        <section className="rounded-[22px] border border-[var(--border-subtle)] bg-[var(--surface-main)]/75 p-4 shadow-[var(--shadow-card)] sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-[var(--lavender-strong)]">
                A little thought
              </p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={presence.nextThought}
              disabled={mode === 'sleep'}
            >
              Another thought
            </Button>
          </div>

          <p
            key={presence.message.id}
            aria-live="polite"
            aria-atomic="true"
            className="lunara-message-enter mt-3 font-display text-xl leading-relaxed text-[var(--text-primary)] sm:text-2xl"
          >
            {presence.message.text}
          </p>

          <div className="mt-4 flex flex-wrap gap-2">
            {LUNARA_REACTIONS.map((reaction) => (
              <Button
                key={reaction.id}
                variant="outline"
                size="sm"
                onClick={() => presence.reactTo(reaction.id)}
                disabled={mode === 'sleep'}
              >
                {reaction.label}
              </Button>
            ))}
          </div>
        </section>

        <section className="rounded-[22px] border border-[var(--border-subtle)] bg-[var(--surface-main)]/75 p-4 shadow-[var(--shadow-card)] sm:p-5">
          <div className="flex items-center gap-2">
            <Moon className="h-4 w-4 text-[var(--lavender-strong)]" aria-hidden="true" />
            <h2 className="font-display text-lg font-medium text-[var(--text-primary)]">
              Presence
            </h2>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Button
              variant={mode === 'quiet' ? 'primary' : 'outline'}
              size="sm"
              leftIcon={<Wind className="h-4 w-4" />}
              aria-pressed={mode === 'quiet'}
              onClick={toggleQuiet}
              disabled={mode === 'sleep'}
            >
              Quiet
            </Button>
            <Button
              variant={mode === 'sleep' ? 'primary' : 'outline'}
              size="sm"
              leftIcon={<Moon className="h-4 w-4" />}
              aria-pressed={mode === 'sleep'}
              onClick={toggleSleep}
              className="whitespace-normal"
            >
              {mode === 'sleep' ? 'Wake' : 'Sleep'}
            </Button>
          </div>
          <p aria-live="polite" className="mt-3 text-xs leading-relaxed text-[var(--text-muted)]">
            {mode === 'quiet'
              ? 'Quiet is on. Lunara will keep things calm until you switch it off.'
              : mode === 'sleep'
                ? 'Lunara is resting. Wake her whenever you are ready.'
                : 'Lunara moves gently on her own. Tap her for an occasional playful hello.'}
          </p>
        </section>
      </div>
    </div>
  );
};
