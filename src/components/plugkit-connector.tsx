import * as Linking from 'expo-linking';
import { useCallback, useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';

import {
  ChatIcon,
  CheckCircleIcon,
  GlobeIcon,
  LinkIcon,
  PlugIcon,
  RefreshIcon,
  UnlinkIcon,
} from '@/components/icons';
import { ModalSheet } from '@/components/modal-sheet';
import { TextField } from '@/components/text-field';
import { ThemedText } from '@/components/themed-text';
import {
  Button,
  Card,
  Field,
  IconTile,
  InlineAlert,
  SectionHeader,
  StatusBadge,
  showToast,
  useBreakpoint,
} from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  disconnectPlugKitAccount,
  getPlugKitStatus,
  PLUGKIT_PLATFORMS,
  startPlugKitConnect,
  syncPlugKitAccounts,
  type PlugKitAccount,
  type PlugKitPlatform,
} from '@/lib/plugkit';

function openAuthUrl(url: string) {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.location.assign(url);
    return;
  }
  void Linking.openURL(url);
}

export function PlugKitConnector() {
  const theme = useTheme();
  const { width } = useBreakpoint();
  const twoCol = width >= 860;

  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [setupMessage, setSetupMessage] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<PlugKitAccount[]>([]);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const [telegramOpen, setTelegramOpen] = useState(false);
  const [telegramToken, setTelegramToken] = useState('');
  const [blueskyOpen, setBlueskyOpen] = useState(false);
  const [blueskyHandle, setBlueskyHandle] = useState('');

  const load = useCallback(async (isSync = false) => {
    if (isSync) setSyncing(true);
    else setLoading(true);
    setError('');
    try {
      const status = isSync ? await syncPlugKitAccounts() : await getPlugKitStatus();
      setConfigured(status.configured);
      setSetupMessage(status.message ?? null);
      setAccounts(status.accounts ?? []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load PlugKit status.');
    } finally {
      setLoading(false);
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    let live = true;
    getPlugKitStatus()
      .then((status) => {
        if (!live) return;
        setConfigured(status.configured);
        setSetupMessage(status.message ?? null);
        setAccounts(status.accounts ?? []);
      })
      .catch((cause) => {
        if (!live) return;
        setError(cause instanceof Error ? cause.message : 'Could not load PlugKit status.');
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, []);

  const connectedFor = (platformId: string) =>
    accounts.find((acc) => acc.platform === platformId && acc.status === 'connected');

  const handleConnect = async (platform: PlugKitPlatform) => {
    if (!configured) {
      showToast('Add PLUGKIT_API_KEY in Supabase Edge Function secrets first.', 'info');
      return;
    }
    if (platform.authKind === 'bot_token') {
      setTelegramToken('');
      setTelegramOpen(true);
      return;
    }
    if (platform.authKind === 'bluesky') {
      setBlueskyHandle('');
      setBlueskyOpen(true);
      return;
    }
    setBusyId(platform.id);
    setError('');
    try {
      const res = await startPlugKitConnect(platform.id);
      if (res.authUrl) {
        openAuthUrl(res.authUrl);
      } else {
        showToast(`Could not open ${platform.name} sign-in.`, 'danger');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not connect ${platform.name}.`);
    } finally {
      setBusyId(null);
    }
  };

  const submitTelegram = async () => {
    if (!telegramToken.trim()) return;
    setBusyId('telegram');
    setError('');
    try {
      const res = await startPlugKitConnect('telegram', { token: telegramToken.trim() });
      setAccounts(res.accounts ?? accounts);
      setTelegramOpen(false);
      setTelegramToken('');
      showToast('Telegram bot connected.', 'success');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not connect Telegram bot.');
    } finally {
      setBusyId(null);
    }
  };

  const submitBluesky = async () => {
    if (!blueskyHandle.trim()) return;
    setBusyId('bluesky');
    setError('');
    try {
      const res = await startPlugKitConnect('bluesky', { handle: blueskyHandle.trim() });
      setBlueskyOpen(false);
      if (res.authUrl) openAuthUrl(res.authUrl);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not connect Bluesky.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDisconnect = async (platform: PlugKitPlatform, account: PlugKitAccount) => {
    setBusyId(platform.id);
    setError('');
    try {
      const res = await disconnectPlugKitAccount(account.account_id);
      setAccounts(res.accounts ?? []);
      showToast(`${platform.name} disconnected.`, 'info');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not disconnect ${platform.name}.`);
    } finally {
      setBusyId(null);
    }
  };

  const salesPlatforms = PLUGKIT_PLATFORMS.filter((p) => p.group === 'sales');
  const socialPlatforms = PLUGKIT_PLATFORMS.filter((p) => p.group === 'social');
  const connectedCount = accounts.filter((a) => a.status === 'connected').length;

  const renderTile = (platform: PlugKitPlatform, featured = false) => {
    const account = connectedFor(platform.id);
    const busy = busyId === platform.id;
    return (
      <View
        key={platform.id}
        style={[
          styles.tile,
          featured && styles.tileFeatured,
          twoCol && !featured && styles.tileHalf,
          {
            backgroundColor: theme.surfaceRaised,
            borderColor: account ? theme.success : featured ? theme.accentBorder : theme.border,
          },
        ]}
      >
        <View style={styles.tileHead}>
          <IconTile
            icon={platform.id === 'whatsapp' ? ChatIcon : platform.group === 'social' ? GlobeIcon : PlugIcon}
            color={platform.accent}
            size={36}
          />
          <View style={styles.tileTitleWrap}>
            <View style={styles.tileTitleRow}>
              <Text style={[styles.tileName, { color: theme.text }]} numberOfLines={1}>
                {platform.name}
              </Text>
              {featured ? <StatusBadge label="Sales MVP" tone="accent" dot={false} /> : null}
            </View>
            <StatusBadge
              label={
                account
                  ? account.account_name
                    ? `Connected · ${account.account_name}`
                    : 'Connected'
                  : configured === null
                    ? 'Checking…'
                    : configured
                      ? 'Not connected'
                      : 'Setup required'
              }
              tone={account ? 'success' : configured === false ? 'warning' : 'neutral'}
            />
          </View>
        </View>
        <ThemedText type="caption" themeColor="textSecondary" style={styles.tileDesc}>
          {platform.description}
        </ThemedText>
        <View style={styles.tileActions}>
          {account ? (
            <Button
              label="Disconnect"
              size="sm"
              variant="secondary"
              icon={UnlinkIcon}
              loading={busy}
              onPress={() => void handleDisconnect(platform, account)}
            />
          ) : (
            <Button
              label={configured === null ? 'Checking…' : configured ? `Connect ${platform.name}` : 'Connect (key needed)'}
              size="sm"
              variant={featured ? 'primary' : 'secondary'}
              icon={LinkIcon}
              loading={busy}
              disabled={loading || configured !== true}
              onPress={() => void handleConnect(platform)}
            />
          )}
        </View>
      </View>
    );
  };

  return (
    <>
      <Card>
        <SectionHeader
          title="Connected Accounts (PlugKit)"
          subtitle="Connect WhatsApp Business and multiple social media platforms through one PlugKit integration."
          action={
            <Button
              label="Refresh"
              size="sm"
              variant="ghost"
              icon={RefreshIcon}
              loading={syncing}
              disabled={loading || syncing}
              onPress={() => void load(true)}
            />
          }
        />

        {configured === null ? (
          <ThemedText type="small" themeColor="textSecondary">
            Checking PlugKit configuration…
          </ThemedText>
        ) : !configured ? (
          <InlineAlert
            tone="warning"
            title="PlugKit API key not configured yet"
            message={
              setupMessage ??
              'Add PLUGKIT_API_KEY in Supabase Edge Function secrets to activate OAuth connections for WhatsApp Business and social media platforms. No mock connections are shown.'
            }
          />
        ) : (
          <View style={styles.statusRow}>
            <CheckCircleIcon size={16} color={theme.success} />
            <ThemedText type="small" themeColor="textSecondary">
              PlugKit connected · {connectedCount} {connectedCount === 1 ? 'platform' : 'platforms'} linked.
            </ThemedText>
          </View>
        )}

        {error ? <InlineAlert tone="danger" message={error} /> : null}

        <View style={styles.group}>
          <ThemedText type="smallBold">Sales sender</ThemedText>
          {salesPlatforms.map((platform) => renderTile(platform, true))}
          <ThemedText type="caption" themeColor="textSecondary">
            WhatsApp Cloud API note: use a real WhatsApp Business number (Meta test numbers expire after 24 hours). First DMs require an approved Meta message template.
          </ThemedText>
        </View>

        <View style={styles.group}>
          <ThemedText type="smallBold">Social platforms (Marketing phase & cross-posting)</ThemedText>
          <View style={[styles.grid, twoCol && styles.gridTwo]}>
            {socialPlatforms.map((platform) => renderTile(platform, false))}
          </View>
        </View>
      </Card>

      <ModalSheet
        visible={telegramOpen}
        onClose={() => setTelegramOpen(false)}
        title="Connect Telegram bot"
        description="Paste the bot token from @BotFather. It is sent securely to the server and never stored in your browser."
      >
        <Field label="Bot token" required>
          <TextField
            accessibilityLabel="Telegram bot token"
            value={telegramToken}
            onChangeText={setTelegramToken}
            placeholder="123456:ABC-DEF..."
            autoCapitalize="none"
            secureTextEntry
          />
        </Field>
        <View style={styles.modalActions}>
          <Button label="Cancel" variant="ghost" onPress={() => setTelegramOpen(false)} />
          <Button
            label="Connect bot"
            variant="primary"
            loading={busyId === 'telegram'}
            disabled={!telegramToken.trim()}
            onPress={() => void submitTelegram()}
          />
        </View>
      </ModalSheet>

      <ModalSheet
        visible={blueskyOpen}
        onClose={() => setBlueskyOpen(false)}
        title="Connect Bluesky"
        description="Enter your Bluesky handle to begin the PlugKit sign-in flow."
      >
        <Field label="Bluesky handle" required helper="Example: yourbrand.bsky.social">
          <TextField
            accessibilityLabel="Bluesky handle"
            value={blueskyHandle}
            onChangeText={setBlueskyHandle}
            placeholder="yourbrand.bsky.social"
            autoCapitalize="none"
          />
        </Field>
        <View style={styles.modalActions}>
          <Button label="Cancel" variant="ghost" onPress={() => setBlueskyOpen(false)} />
          <Button
            label="Continue"
            variant="primary"
            loading={busyId === 'bluesky'}
            disabled={!blueskyHandle.trim()}
            onPress={() => void submitBluesky()}
          />
        </View>
      </ModalSheet>
    </>
  );
}

const styles = StyleSheet.create({
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  group: { gap: Spacing.two },
  grid: { gap: Spacing.two },
  gridTwo: { flexDirection: 'row', flexWrap: 'wrap' },
  tile: {
    borderWidth: 1,
    borderRadius: Radius.control + 2,
    padding: 14,
    gap: 10,
  },
  tileFeatured: { width: '100%' },
  tileHalf: { width: '48.8%', flexGrow: 1 },
  tileHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  tileTitleWrap: { flex: 1, minWidth: 0, gap: 4, alignItems: 'flex-start' },
  tileTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  tileName: { fontSize: 15, fontWeight: '700' },
  tileDesc: { lineHeight: 18 },
  tileActions: { flexDirection: 'row', justifyContent: 'flex-start', marginTop: 2 },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
});
