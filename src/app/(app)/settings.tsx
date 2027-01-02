import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';

import { DeleteAccountPanel } from '@/components/delete-account-panel';
import {
  ChevronRightIcon,
  ExternalLinkIcon,
  KeyIcon,
  LinkIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  PaletteIcon,
  ShieldIcon,
  SunIcon,
  TrashIcon,
  UserIcon,
  type IconProps,
} from '@/components/icons';
import { ModalSheet } from '@/components/modal-sheet';
import { PlugKitConnector } from '@/components/plugkit-connector';
import { TextField } from '@/components/text-field';
import { ThemedText } from '@/components/themed-text';
import {
  Avatar,
  Button,
  Card,
  ConfirmDialog,
  Field,
  InlineAlert,
  SectionHeader,
  StatusBadge,
  showToast,
  transition,
  useBreakpoint,
} from '@/components/ui';
import { PageMaxWidth, Radius, Spacing } from '@/constants/theme';
import { useSession } from '@/hooks/use-session';
import { useTheme } from '@/hooks/use-theme';
import {
  getAppearancePreference,
  setAppearancePreference,
  subscribeAppearance,
  type AppearancePreference,
} from '@/lib/appearance';
import { authErrorMessage } from '@/lib/auth';
import { supabase } from '@/lib/supabase';

// Stripped MVP Settings: Connected Accounts (PlugKit), Profile, Appearance,
// Security & Privacy, and Delete account.

type SectionKey = 'accounts' | 'profile' | 'appearance' | 'security' | 'danger';

const SECTIONS: { key: SectionKey; label: string; icon: ComponentType<IconProps> }[] = [
  { key: 'accounts', label: 'Connected Accounts', icon: LinkIcon },
  { key: 'profile', label: 'Profile', icon: UserIcon },
  { key: 'appearance', label: 'Appearance', icon: PaletteIcon },
  { key: 'security', label: 'Security & Privacy', icon: ShieldIcon },
  { key: 'danger', label: 'Delete account', icon: TrashIcon },
];

const THEMES: { value: AppearancePreference; label: string; icon: ComponentType<IconProps> }[] = [
  { value: 'light', label: 'Light', icon: SunIcon },
  { value: 'dark', label: 'Dark', icon: MoonIcon },
  { value: 'system', label: 'System', icon: MonitorIcon },
];

const MIN_PASSWORD = 6;
const NAME_MAX = 100;
const BUSINESS_MAX = 120;

function ActionRow({
  icon: Icon,
  label,
  detail,
  onPress,
  divider = true,
}: {
  icon: ComponentType<IconProps>;
  label: string;
  detail?: ReactNode;
  onPress: () => void;
  divider?: boolean;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ hovered, pressed }) => [
        styles.actionRow,
        transition,
        divider && { borderBottomWidth: 1, borderBottomColor: theme.border },
        (hovered || pressed) && { backgroundColor: theme.surfaceRaised },
      ]}
    >
      <Icon size={18} color={theme.textSecondary} />
      <Text style={[styles.actionLabel, { color: theme.text }]}>{label}</Text>
      {detail}
      <ChevronRightIcon size={16} color={theme.textTertiary} />
    </Pressable>
  );
}

export default function SettingsScreen() {
  const theme = useTheme();
  const { width } = useBreakpoint();
  const { session } = useSession();
  const params = useLocalSearchParams<{ section?: string }>();
  const appearance = useSyncExternalStore(subscribeAppearance, getAppearancePreference, getAppearancePreference);

  const sideNav = width >= 1100;
  const twoColumns = width >= 1240;

  const scrollRef = useRef<ScrollView>(null);
  const bodyY = useRef(0);
  const contentY = useRef(0);
  const sectionY = useRef<Partial<Record<SectionKey, number>>>({});
  const [active, setActive] = useState<SectionKey>('accounts');

  const [name, setName] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [savedProfile, setSavedProfile] = useState({ name: '', business: '' });
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState('');

  const [passwordOpen, setPasswordOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState('');

  const [signOutAllOpen, setSignOutAllOpen] = useState(false);
  const [signOutBusy, setSignOutBusy] = useState(false);

  const userId = session?.user.id;
  const email = session?.user.email ?? '';
  const provider = String(session?.user.app_metadata?.provider ?? 'email');

  useEffect(() => {
    if (!userId) return;
    let live = true;
    void supabase
      .from('profiles')
      .select('full_name,business_name')
      .eq('id', userId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!live) return;
        if (error) setProfileError('Could not load your profile. Refresh the page to try again.');
        const loaded = { name: data?.full_name ?? '', business: data?.business_name ?? '' };
        setName(loaded.name);
        setBusinessName(loaded.business);
        setSavedProfile(loaded);
        setProfileLoaded(true);
      });
    return () => {
      live = false;
    };
  }, [userId]);

  const jump = (key: SectionKey) => {
    setActive(key);
    const y = sectionY.current[key];
    if (y !== undefined) {
      scrollRef.current?.scrollTo({ y: Math.max(0, bodyY.current + contentY.current + y - 16), animated: true });
    }
  };

  const requested = SECTIONS.find((section) => section.key === params.section)?.key;
  const jumped = useRef(false);
  function onCardLayout(key: SectionKey, event: LayoutChangeEvent) {
    sectionY.current[key] = event.nativeEvent.layout.y;
    if (requested === key && !jumped.current) {
      jumped.current = true;
      setTimeout(() => jump(key), 0);
    }
  }

  const nameError = !name.trim() ? 'Enter your name.' : name.trim().length > NAME_MAX ? `Use ${NAME_MAX} characters or fewer.` : null;
  const profileDirty = name.trim() !== savedProfile.name.trim() || businessName.trim() !== savedProfile.business.trim();

  async function saveProfile() {
    if (!userId || nameError || businessName.trim().length > BUSINESS_MAX) return;
    setProfileBusy(true);
    setProfileError('');
    const next = { name: name.trim(), business: businessName.trim() };
    const { error } = await supabase
      .from('profiles')
      .upsert({ id: userId, full_name: next.name, business_name: next.business || null }, { onConflict: 'id' });
    setProfileBusy(false);
    if (error) {
      setProfileError('Could not save your profile. Please try again.');
      return;
    }
    setSavedProfile(next);
    showToast('Profile saved.');
  }

  async function chooseTheme(next: AppearancePreference) {
    if (next === appearance) return;
    const saved = await setAppearancePreference(next);
    if (!saved) showToast('Theme changed for now, but it could not be saved. Try again in a moment.', 'info');
  }

  function closePassword() {
    if (passwordBusy) return;
    setPasswordOpen(false);
    setPassword('');
    setConfirmPassword('');
    setPasswordError('');
  }

  async function changePassword() {
    if (password.length < MIN_PASSWORD) {
      setPasswordError(`Use a password of at least ${MIN_PASSWORD} characters.`);
      return;
    }
    if (password !== confirmPassword) {
      setPasswordError('The two passwords do not match.');
      return;
    }
    setPasswordBusy(true);
    setPasswordError('');
    const { error } = await supabase.auth.updateUser({ password });
    setPasswordBusy(false);
    if (error) {
      setPasswordError(authErrorMessage(error));
      return;
    }
    setPasswordOpen(false);
    setPassword('');
    setConfirmPassword('');
    showToast('Password updated.');
  }

  async function signOutEverywhere() {
    setSignOutBusy(true);
    const { error } = await supabase.auth.signOut({ scope: 'global' });
    setSignOutBusy(false);
    if (error) {
      setSignOutAllOpen(false);
      showToast('Could not sign out of your other devices. Please try again.', 'danger');
    }
  }

  const accountsCard = (
    <View key="accounts" onLayout={(event) => onCardLayout('accounts', event)}>
      <PlugKitConnector />
    </View>
  );

  const profileCard = (
    <View key="profile" onLayout={(event) => onCardLayout('profile', event)}>
      <Card>
        <SectionHeader title="Profile" subtitle="Your name and business details." />
        <View style={styles.identity}>
          <Avatar name={name || email || 'You'} size={64} />
          <View style={styles.identityText}>
            <ThemedText type="sectionTitle" numberOfLines={1}>
              {savedProfile.name || 'Add your name'}
            </ThemedText>
            <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
              {email}
            </ThemedText>
          </View>
        </View>
        <Field
          label="Full name"
          required
          error={profileLoaded && name !== savedProfile.name ? nameError : null}
          count={{ value: name.length, max: NAME_MAX }}
        >
          <TextField
            accessibilityLabel="Full name"
            value={name}
            onChangeText={setName}
            maxLength={NAME_MAX}
            editable={profileLoaded}
            autoComplete="name"
          />
        </Field>
        <Field label="Email address" helper="Your sign-in email. It cannot be changed here.">
          <TextField
            accessibilityLabel="Email address"
            value={email}
            editable={false}
            style={{ backgroundColor: theme.surfaceRaised, color: theme.textSecondary }}
          />
        </Field>
        <Field
          label="Business name"
          helper="Optional. Used as your PlugKit workspace name."
          count={{ value: businessName.length, max: BUSINESS_MAX }}
        >
          <TextField
            accessibilityLabel="Business name"
            value={businessName}
            onChangeText={setBusinessName}
            maxLength={BUSINESS_MAX}
            editable={profileLoaded}
            placeholder="e.g. Kaapi House"
          />
        </Field>
        {profileError ? <InlineAlert tone="danger" message={profileError} /> : null}
        <View style={styles.cardFooter}>
          {profileDirty ? (
            <Button
              label="Discard"
              variant="ghost"
              onPress={() => {
                setName(savedProfile.name);
                setBusinessName(savedProfile.business);
              }}
            />
          ) : null}
          <Button
            label="Save changes"
            variant="primary"
            loading={profileBusy}
            disabled={!profileDirty || !!nameError || profileBusy}
            onPress={() => void saveProfile()}
          />
        </View>
      </Card>
    </View>
  );

  const appearanceCard = (
    <View key="appearance" onLayout={(event) => onCardLayout('appearance', event)}>
      <Card>
        <SectionHeader title="Appearance" subtitle="Saved to your account across devices." />
        <View style={styles.themes} accessibilityRole="radiogroup" accessibilityLabel="Theme">
          {THEMES.map((option) => {
            const selected = appearance === option.value;
            return (
              <Pressable
                key={option.value}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                accessibilityLabel={`${option.label} theme`}
                onPress={() => void chooseTheme(option.value)}
                style={({ hovered }) => [
                  styles.themeOption,
                  transition,
                  {
                    borderColor: selected ? theme.accent : theme.border,
                    borderWidth: selected ? 2 : 1,
                    backgroundColor: selected ? theme.accentSoft : hovered ? theme.surfaceRaised : theme.surface,
                  },
                ]}
              >
                <option.icon size={20} color={selected ? theme.accentText : theme.textSecondary} />
                <Text style={[styles.themeLabel, { color: selected ? theme.text : theme.textSecondary, fontWeight: selected ? '700' : '500' }]}>
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <ThemedText type="caption" themeColor="textSecondary">
          System follows your device&apos;s light or dark setting. The sidebar stays dark in every theme.
        </ThemedText>
      </Card>
    </View>
  );

  const securityCard = (
    <View key="security" onLayout={(event) => onCardLayout('security', event)}>
      <Card>
        <SectionHeader title="Security & Privacy" subtitle="Keep your account secure." />
        <View style={[styles.list, { borderColor: theme.border }]}>
          <ActionRow
            icon={KeyIcon}
            label={provider === 'email' ? 'Change password' : 'Set a password'}
            detail={provider !== 'email' ? <StatusBadge label={`Signed in with ${provider[0].toUpperCase()}${provider.slice(1)}`} dot={false} /> : undefined}
            onPress={() => setPasswordOpen(true)}
          />
          <ActionRow icon={LogOutIcon} label="Sign out of this device" onPress={() => void supabase.auth.signOut()} />
          <ActionRow icon={ShieldIcon} label="Sign out of all devices" onPress={() => setSignOutAllOpen(true)} />
          <ActionRow icon={ExternalLinkIcon} label="Privacy policy" onPress={() => router.push('/privacy')} divider={false} />
        </View>
      </Card>
    </View>
  );

  const dangerCard = (
    <View key="danger" onLayout={(event) => onCardLayout('danger', event)}>
      <Card tone="danger">
        <SectionHeader title="Delete account" subtitle="Permanently remove your account and everything in it." />
        <DeleteAccountPanel />
      </Card>
    </View>
  );

  const nav = (
    <View
      accessibilityRole="tablist"
      accessibilityLabel="Settings sections"
      style={sideNav ? [styles.sideNav, { backgroundColor: theme.surface, borderColor: theme.border }] : styles.chipNav}
    >
      {SECTIONS.map((section) => {
        const selected = active === section.key;
        const danger = section.key === 'danger';
        return (
          <Pressable
            key={section.key}
            accessibilityRole="tab"
            accessibilityLabel={section.label}
            accessibilityState={{ selected }}
            onPress={() => jump(section.key)}
            style={({ hovered }) => [
              sideNav ? styles.navItem : styles.chip,
              transition,
              !sideNav && { borderColor: selected ? theme.accentBorder : theme.border },
              { backgroundColor: selected ? theme.accentSoft : hovered ? theme.surfaceRaised : sideNav ? 'transparent' : theme.surface },
              sideNav && danger && styles.navDanger,
              sideNav && danger && { borderTopColor: theme.border },
            ]}
          >
            <section.icon size={18} color={danger ? theme.danger : selected ? theme.accentText : theme.textSecondary} />
            <Text style={[styles.navLabel, { color: danger ? theme.danger : theme.text, fontWeight: selected ? '700' : '500' }]}>
              {section.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );

  return (
    <>
      <ScrollView ref={scrollRef} style={styles.fill} contentContainerStyle={[styles.page, { padding: width < 640 ? Spacing.three : 28 }]}>
        <View style={styles.header}>
          <ThemedText type="pageTitle" accessibilityRole="header">
            Settings
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Connect PlugKit platforms and manage your account.
          </ThemedText>
        </View>

        <View
          style={[styles.body, sideNav && styles.bodyRow]}
          onLayout={(event) => {
            bodyY.current = event.nativeEvent.layout.y;
          }}
        >
          {sideNav ? <View style={styles.navColumn}>{nav}</View> : nav}
          <View
            style={styles.content}
            onLayout={(event) => {
              contentY.current = event.nativeEvent.layout.y;
            }}
          >
            {accountsCard}
            <View style={[styles.columns, !twoColumns && styles.columnsStack]}>
              <View style={styles.column}>
                {profileCard}
              </View>
              <View style={styles.column}>
                {appearanceCard}
                {securityCard}
              </View>
            </View>
            {dangerCard}
          </View>
        </View>
      </ScrollView>

      <ModalSheet
        visible={passwordOpen}
        onClose={closePassword}
        title={provider === 'email' ? 'Change password' : 'Set a password'}
        description={
          provider === 'email'
            ? 'Choose a new password for signing in with your email.'
            : `You can keep signing in with ${provider}; a password adds email sign-in as well.`
        }
      >
        <Field label="New password" helper={`At least ${MIN_PASSWORD} characters.`}>
          <TextField
            accessibilityLabel="New password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="password-new"
            textContentType="newPassword"
          />
        </Field>
        <Field label="Confirm new password">
          <TextField
            accessibilityLabel="Confirm new password"
            value={confirmPassword}
            onChangeText={setConfirmPassword}
            secureTextEntry
            autoComplete="password-new"
            onSubmitEditing={() => void changePassword()}
          />
        </Field>
        {passwordError ? <InlineAlert tone="danger" message={passwordError} /> : null}
        <View style={styles.cardFooter}>
          <Button label="Cancel" variant="ghost" onPress={closePassword} disabled={passwordBusy} />
          <Button
            label="Update password"
            variant="primary"
            loading={passwordBusy}
            disabled={!password || !confirmPassword || passwordBusy}
            onPress={() => void changePassword()}
          />
        </View>
      </ModalSheet>

      <ConfirmDialog
        visible={signOutAllOpen}
        title="Sign out of all devices?"
        description="Every phone and browser signed in to your account, including this one, will need to sign in again."
        confirmLabel="Sign out everywhere"
        busy={signOutBusy}
        onConfirm={() => void signOutEverywhere()}
        onClose={() => setSignOutAllOpen(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { width: '100%', maxWidth: PageMaxWidth, alignSelf: 'center', gap: Spacing.four },
  header: { gap: 4 },
  body: { gap: Spacing.three },
  bodyRow: { flexDirection: 'row', alignItems: 'flex-start' },
  navColumn: { width: 248 },
  sideNav: { padding: 8, borderWidth: 1, borderRadius: Radius.card, gap: 2 },
  navItem: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 11, borderRadius: Radius.control },
  navDanger: { marginTop: 6, borderTopWidth: 1, borderTopLeftRadius: 0, borderTopRightRadius: 0, paddingTop: 13 },
  chipNav: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderRadius: Radius.pill, borderWidth: 1 },
  navLabel: { fontSize: 14 },
  content: { flex: 1, minWidth: 0, gap: Spacing.three },
  columns: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.three },
  columnsStack: { flexDirection: 'column', alignItems: 'stretch' },
  column: { flex: 1, minWidth: 0, gap: Spacing.three },
  identity: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  identityText: { flex: 1, minWidth: 0, gap: 4, alignItems: 'flex-start' },
  cardFooter: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  list: { borderWidth: 1, borderRadius: Radius.control + 2, overflow: 'hidden' },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, minHeight: 48 },
  actionLabel: { flex: 1, fontSize: 14, fontWeight: '500' },
  themes: { flexDirection: 'row', gap: 10 },
  themeOption: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 14, borderRadius: Radius.control + 2 },
  themeLabel: { fontSize: 13 },
});
