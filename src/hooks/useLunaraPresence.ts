import { useCallback, useEffect, useRef, useState } from 'react';
import { getTimeGreeting, getTimeOfDayPeriod } from '../lib/date';

export interface LunaraMessage {
  id: string;
  text: string;
}

export const LUNARA_REACTIONS = [
  {
    id: 'softness',
    label: 'A softer moment',
    message: 'You can let this moment be simple.',
  },
  {
    id: 'courage',
    label: 'A little courage',
    message: 'One small step is enough for right now.',
  },
  {
    id: 'kindness',
    label: 'A gentle reminder',
    message: 'You deserve the same kindness you offer others.',
  },
] as const;

type ReactionId = (typeof LUNARA_REACTIONS)[number]['id'];

const VISITED_KEY = 'lunara_presence_visited_v1';

const RETURNING_MESSAGES: LunaraMessage[] = [
  { id: 'welcome-back-1', text: 'Welcome back. Take this moment at your own pace.' },
  { id: 'welcome-back-2', text: 'It is good to see you again. Nothing needs to be rushed.' },
  { id: 'welcome-back-3', text: 'There is room here for a small, quiet pause.' },
];

const THOUGHTS: LunaraMessage[] = [
  { id: 'thought-1', text: 'You do not have to solve everything in one day.' },
  { id: 'thought-2', text: 'A little rest can belong in the middle of a busy day.' },
  { id: 'thought-3', text: 'Your pace is allowed to be your own.' },
  { id: 'thought-4', text: 'Notice one small thing that feels gentle right now.' },
  { id: 'thought-5', text: 'You can begin again from wherever you are.' },
  { id: 'thought-6', text: 'A quiet moment is still a meaningful moment.' },
];

const FIRST_VISIT_MESSAGE: LunaraMessage = {
  id: 'first-visit',
  text: 'I am glad you are here. We can begin with one gentle moment.',
};

const CHARACTER_MESSAGES = {
  'quiet-mode': [
    "Okaaay… I'll be a little quieter now. ✨",
    "Shhh… let's make this moment a little peaceful.",
    "I'll keep things calm over here. ☁️",
    'Hehe, quiet mode it is!',
  ],
  'sleep-mode': [
    'Yaaawn… even the moon needs a little rest. ☾',
    "I'll just take a tiny nap here… wake me whenever!",
    'Mmm… goodnight, little stars. ✨',
    'Sleepy mode activated… zzz.',
  ],
  wake: [
    "Mhm? I'm back! ✨",
    'Good morning again! Hehe.',
    'That was a nice little nap!',
    "I'm awake, I'm awake! ☾",
  ],
  wave: ['A little wave for you!', "Hi, I'm happy you're here.", 'Hello again, friend!'],
  giggle: ['Hehe, you made me smile.', 'That was fun!', 'A little giggle for you.'],
  'quiet-touch': ['I am still here, nice and quiet.', 'A calm little hello.'],
} as const;

type CharacterMessageKind = keyof typeof CHARACTER_MESSAGES;

function getDayIndex(date: Date): number {
  return Math.floor(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000
  );
}

function hasVisitedBefore(): boolean {
  try {
    return window.localStorage.getItem(VISITED_KEY) === 'true';
  } catch (error) {
    console.error('Could not read Lunara presence visit state.', error);
    return true;
  }
}

function markVisit(): void {
  try {
    window.localStorage.setItem(VISITED_KEY, 'true');
  } catch (error) {
    console.error('Could not store Lunara presence visit state.', error);
  }
}

function getInitialMessage(date: Date, firstVisit: boolean): LunaraMessage {
  if (firstVisit) return FIRST_VISIT_MESSAGE;

  const dayIndex = getDayIndex(date);
  const periodOffset = { morning: 0, afternoon: 1, evening: 2, night: 3 }[
    getTimeOfDayPeriod(date)
  ];

  if (dayIndex % 3 === 0) {
    return RETURNING_MESSAGES[(dayIndex + periodOffset) % RETURNING_MESSAGES.length];
  }

  return THOUGHTS[(dayIndex + periodOffset) % THOUGHTS.length];
}

export function useLunaraPresence() {
  const [greeting] = useState(() => getTimeGreeting());
  const [isFirstVisit] = useState(() => !hasVisitedBefore());
  const [message, setMessage] = useState(() => {
    const date = new Date();
    return getInitialMessage(date, isFirstVisit);
  });
  const messageSequence = useRef(0);
  const previousCharacterMessage = useRef<Partial<Record<CharacterMessageKind, number>>>({});

  useEffect(() => {
    markVisit();
  }, []);

  const nextThought = useCallback(() => {
    setMessage((current) => {
      const currentIndex = THOUGHTS.findIndex((thought) => thought.id === current.id);
      return THOUGHTS[(currentIndex + 1) % THOUGHTS.length];
    });
  }, []);

  const reactTo = useCallback((reactionId: ReactionId) => {
    const reaction = LUNARA_REACTIONS.find(({ id }) => id === reactionId);
    if (!reaction) throw new Error(`Unknown Lunara reaction: ${reactionId}`);
    setMessage({ id: reaction.id, text: reaction.message });
  }, []);

  const showCharacterMessage = useCallback((kind: CharacterMessageKind) => {
    const messages = CHARACTER_MESSAGES[kind];
    const previousIndex = previousCharacterMessage.current[kind];
    let index = Math.floor(Math.random() * messages.length);
    if (messages.length > 1 && index === previousIndex) {
      index = (index + 1) % messages.length;
    }
    previousCharacterMessage.current[kind] = index;
    messageSequence.current += 1;
    setMessage({ id: `character-${messageSequence.current}`, text: messages[index] });
  }, []);

  return { greeting, isFirstVisit, message, nextThought, reactTo, showCharacterMessage };
}
