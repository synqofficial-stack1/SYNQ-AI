import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';

import { useTheme } from '@/hooks/use-theme';

// On a laptop or desktop the web app is shown inside a phone-sized frame, so it
// does not stretch across the whole screen. Phones, tablets and the Android app
// never see the frame. Layouts read the width of the frame rather than the
// window, which is why the frame publishes its inner width through a context.

const FRAME_WIDTH = 390;
const FRAME_HEIGHT = 844;
const FRAME_BORDER = 10;
/** Below this window width the app is simply full-screen, as on a phone. */
const FRAME_MIN_WINDOW = 600;

const subscribeHydrated = () => () => {};
const getClientHydrated = () => true;
const getServerHydrated = () => false;

const FrameWidthContext = createContext<number | null>(null);

/** The width the layout should use: the phone frame's inner width when framed, else the window's. */
export function useLayoutWidth(): number {
  const framed = useContext(FrameWidthContext);
  const { width } = useWindowDimensions();
  return framed ?? width;
}

export function PhoneFrame({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  // Defer framing until after hydration so static SSR and the first client
  // render match (avoiding React hydration error #418), and keep the same View
  // wrapper structure so children never remount when the frame activates.
  const hydrated = useSyncExternalStore(subscribeHydrated, getClientHydrated, getServerHydrated);
  const framed = hydrated && Platform.OS === 'web' && width >= FRAME_MIN_WINDOW;

  return (
    <FrameWidthContext.Provider value={framed ? FRAME_WIDTH - FRAME_BORDER * 2 : null}>
      <View style={framed ? styles.surround : styles.unframed}>
        <View style={framed ? [styles.device, { backgroundColor: theme.background }] : styles.unframed}>
          {children}
        </View>
      </View>
    </FrameWidthContext.Provider>
  );
}

const styles = StyleSheet.create({
  unframed: {
    flex: 1,
  },
  surround: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: '#050505',
  },
  device: {
    width: FRAME_WIDTH,
    height: '100%',
    maxHeight: FRAME_HEIGHT,
    borderRadius: 48,
    borderWidth: FRAME_BORDER,
    borderColor: '#1c1c22',
    overflow: 'hidden',
  },
});
