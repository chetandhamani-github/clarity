import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { getLocalTodayYmd } from '@/utils/date';

export function useLocalToday(enabled = true): string {
  const [today, setToday] = useState(getLocalTodayYmd);

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout>;

    const refresh = () => {
      clearTimeout(timer);
      setToday(getLocalTodayYmd());
      const midnight = new Date();
      midnight.setHours(24, 0, 0, 0);
      timer = setTimeout(refresh, Math.max(1, midnight.getTime() - Date.now()));
    };

    refresh();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [enabled]);

  return today;
}
