import { Redirect, Slot } from 'expo-router';
import { ActivityIndicator } from 'react-native';

import { AppShell } from '@/components/app-shell';
import { ThemedView } from '@/components/themed-view';
import { useSession } from '@/hooks/use-session';

// MVP gate: sign-in only. The workspace-setup and 7-question onboarding gates
// are stripped for the focused Sales-first beta.
export default function AppLayout() {
  const { session, isLoading } = useSession();

  if (!isLoading && !session) return <Redirect href="/(auth)/login" />;
  if (isLoading) {
    return (
      <ThemedView style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator />
      </ThemedView>
    );
  }

  return (
    <AppShell>
      <Slot />
    </AppShell>
  );
}
