import { createContext, type RefObject } from 'react';

// The tab bar and Activity header should open the same prefilled form.
export const ActivityAddContext = createContext<RefObject<(() => void) | null> | null>(null);
