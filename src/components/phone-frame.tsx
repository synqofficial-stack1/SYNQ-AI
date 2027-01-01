import type { ReactNode } from 'react';
import { useWindowDimensions } from 'react-native';

// The app is always responsive and fills the real viewport: laptops/desktops
// get the full wide layout (sidebar, top bar, multi-column grids), and phones
// or narrow windows get the compact mobile layout. Do not wrap the web app in a
// fixed phone-sized frame.

/** Returns the real viewport width so layouts adapt naturally between desktop and phone. */
export function useLayoutWidth(): number {
  const { width } = useWindowDimensions();
  return width;
}

export function PhoneFrame({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
