export interface MorningGreetingVariation {
  key: string;
  title: string;
  body: string;
}

export const MORNING_GREETING_VARIATIONS: MorningGreetingVariation[] = [
  {
    key: 'morning-01',
    title: 'Good morning ✨',
    body: 'A fresh day is here. Take it one moment at a time.',
  },
  {
    key: 'morning-02',
    title: 'Good morning ✨',
    body: 'Start gently today. You do not need to rush into everything at once.',
  },
  {
    key: 'morning-03',
    title: 'Good morning ✨',
    body: 'A quiet breath before the day begins. Wishing you steadiness today.',
  },
  {
    key: 'morning-04',
    title: 'Good morning ✨',
    body: 'Today is open and unhurried. Notice what feels kind and grounding.',
  },
  {
    key: 'morning-05',
    title: 'Good morning ✨',
    body: 'Even small, calm steps count as movement forward today.',
  },
  {
    key: 'morning-06',
    title: 'Good morning ✨',
    body: 'May today meet you with a little extra warmth and breathing room.',
  },
  {
    key: 'morning-07',
    title: 'Good morning ✨',
    body: 'No need to solve the whole week this morning. Just begin with today.',
  },
  {
    key: 'morning-08',
    title: 'Good morning ✨',
    body: 'Wherever your energy starts today, you are allowed to meet it gently.',
  },
  {
    key: 'morning-09',
    title: 'Good morning ✨',
    body: 'A soft beginning can set the tone for the whole day ahead.',
  },
  {
    key: 'morning-10',
    title: 'Good morning ✨',
    body: 'Give yourself a moment of calm before the noise of the day arrives.',
  },
  {
    key: 'morning-11',
    title: 'Good morning ✨',
    body: 'Carry what feels helpful today, and leave yesterday where it belongs.',
  },
  {
    key: 'morning-12',
    title: 'Good morning ✨',
    body: 'One steady breath, one simple priority at a time. Have a gentle day.',
  },
];

export const FALLBACK_AFFIRMATIONS: Array<{ key: string; body: string }> = [
  { key: 'fallback-aff-1', body: 'You are allowed to grow at your own pace.' },
  { key: 'fallback-aff-2', body: "You don't have to figure everything out today." },
  { key: 'fallback-aff-3', body: 'A small pause is still progress.' },
  { key: 'fallback-aff-4', body: 'Your feelings deserve space, not judgment.' },
  { key: 'fallback-aff-5', body: 'You can begin again without explaining yesterday.' },
  { key: 'fallback-aff-6', body: 'Rest and reflection are worthwhile, too.' },
  { key: 'fallback-aff-7', body: 'Some things take time, and that is okay.' },
];

export function selectNonRepeatingItem<T extends { key: string }>(
  items: T[],
  recentlyUsedKeys: string[],
  seedString: string
): T {
  const recentSet = new Set(recentlyUsedKeys);
  const freshPool = items.filter((item) => !recentSet.has(item.key));
  const pool = freshPool.length > 0 ? freshPool : items;

  let hash = 0;
  for (let i = 0; i < seedString.length; i++) {
    hash = (hash * 31 + seedString.charCodeAt(i)) >>> 0;
  }

  return pool[hash % pool.length];
}
