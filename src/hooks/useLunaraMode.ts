import { useCallback, useState } from 'react';
import type { LunaraCharacterMode } from '../components/shared/LunaraCharacter';

const MODE_KEY = 'lunara_character_mode_v1';

function readMode(): LunaraCharacterMode {
  try {
    const storedMode = window.localStorage.getItem(MODE_KEY);
    if (storedMode === null) return 'normal';
    if (storedMode === 'normal' || storedMode === 'quiet' || storedMode === 'sleep') {
      return storedMode;
    }
    console.error('Stored Lunara mode is invalid.', storedMode);
  } catch (error) {
    console.error('Could not read Lunara mode.', error);
  }
  return 'normal';
}

export function useLunaraMode() {
  const [mode, setModeState] = useState<LunaraCharacterMode>(readMode);

  const setMode = useCallback((nextMode: LunaraCharacterMode) => {
    try {
      window.localStorage.setItem(MODE_KEY, nextMode);
    } catch (error) {
      console.error('Could not store Lunara mode.', error);
    }
    setModeState(nextMode);
  }, []);

  return { mode, setMode };
}
