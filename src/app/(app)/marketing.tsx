import { router } from 'expo-router';
import { ScrollView, StyleSheet } from 'react-native';

import { LinkIcon, MegaphoneIcon } from '@/components/icons';
import { Button, Card, EmptyState, PageHeader } from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';

export default function MarketingScreen() {
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <PageHeader
        title="Marketing"
        description="Coming next — Sales launches first."
        actions={
          <Button
            label="Connect social platforms"
            variant="primary"
            icon={LinkIcon}
            onPress={() => router.push('/settings?section=accounts' as Parameters<typeof router.push>[0])}
          />
        }
      />

      <Card>
        <EmptyState
          icon={MegaphoneIcon}
          title="Coming next — Sales launches first"
          description="For the first beta we are focusing 100% on Google Maps lead discovery and WhatsApp outreach in Sales. You can already connect your social accounts via PlugKit in Settings so Marketing is ready when it rolls out."
          action={{
            label: 'Open PlugKit connector',
            icon: LinkIcon,
            onPress: () => router.push('/settings?section=accounts' as Parameters<typeof router.push>[0]),
          }}
        />
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { gap: Spacing.four, padding: 28, width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' },
});
