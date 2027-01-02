import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, usePathname } from 'expo-router';
import { type ComponentType, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import {
  BellIcon,
  ChartIcon,
  CheckCircleIcon,
  GearIcon,
  LinkIcon,
  LogOutIcon,
  MegaphoneIcon,
  MessageIcon,
  type IconProps,
} from '@/components/icons';
import { ModalSheet } from '@/components/modal-sheet';
import { Sidebar } from '@/components/sidebar';
import { ThemedText } from '@/components/themed-text';
import { TopBar } from '@/components/top-bar';
import { Button, EmptyState, IconTile, Popover, SearchInput, showToast, ToastHost, transition, useBreakpoint } from '@/components/ui';
import { DataColors, Radius } from '@/constants/theme';
import { useSession } from '@/hooks/use-session';
import { useTheme } from '@/hooks/use-theme';
import { acknowledgeFeedback, ago, isAdmin, loadFeedback, type FeedbackMessage } from '@/lib/admin';
import { loadMyFeedback, type MyFeedback } from '@/lib/feedback';
import { supabase } from '@/lib/supabase';

const TITLES: Record<string, string> = {
  '/': 'Sales',
  '/sales': 'Sales',
  '/marketing': 'Marketing',
  '/settings': 'Settings',
  '/ceo': 'Control Center',
};

const HINTS: Record<string, string> = {
  '/': '(Sales, Marketing, Connected Accounts, Settings)',
  '/sales': '(leads, WhatsApp DMs, follow-ups)',
  '/marketing': '(coming next, connect social platforms)',
  '/settings': '(PlugKit, profile, appearance, security)',
};

type Destination = {
  label: string;
  hint: string;
  path: string;
  keywords: string;
  icon: ComponentType<IconProps>;
};

const DESTINATIONS: Destination[] = [
  { label: 'Sales', hint: 'Google Maps leads, WhatsApp DMs & follow-ups', path: '/sales', keywords: 'sales leads whatsapp google maps outreach', icon: ChartIcon },
  { label: 'Marketing', hint: 'Coming next — Sales launches first', path: '/marketing', keywords: 'marketing reels social', icon: MegaphoneIcon },
  { label: 'Connected Accounts (PlugKit)', hint: 'Connect WhatsApp Business & social platforms', path: '/settings?section=accounts', keywords: 'plugkit whatsapp youtube instagram x linkedin tiktok threads facebook bluesky telegram connect', icon: LinkIcon },
  { label: 'Settings', hint: 'Profile, appearance, security & delete account', path: '/settings', keywords: 'settings profile appearance theme dark light password delete account', icon: GearIcon },
];

const COLLAPSE_KEY = 'synq-sidebar-collapsed';
const FEEDBACK_SEEN_KEY = 'synq-feedback-seen';
const FEEDBACK_POLL_MS = 60_000;

export function AppShell({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const pathname = usePathname();
  const { isWide } = useBreakpoint();
  const { session } = useSession();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const menuAnchor = useRef<View>(null);
  const notificationsAnchor = useRef<View>(null);

  useEffect(() => {
    let live = true;
    AsyncStorage.getItem(COLLAPSE_KEY)
      .then((saved) => {
        if (live && saved === '1') setCollapsed(true);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const [inbox, setInbox] = useState<FeedbackMessage[]>([]);
  const [mine, setMine] = useState<MyFeedback[]>([]);
  const [feedbackSeen, setFeedbackSeen] = useState<string | null>(null);
  const [acknowledging, setAcknowledging] = useState<string | null>(null);
  const userId = session?.user.id;
  useEffect(() => {
    if (!userId) return;
    let live = true;
    let admin = false;
    AsyncStorage.getItem(FEEDBACK_SEEN_KEY)
      .then((seen) => {
        if (live) setFeedbackSeen(seen);
      })
      .catch(() => {});
    const load = () => {
      loadMyFeedback()
        .then((next) => {
          if (live) setMine(next);
        })
        .catch(() => {});
      if (admin) {
        loadFeedback()
          .then(({ feedback }) => {
            if (live) setInbox(feedback);
          })
          .catch(() => {});
      }
    };
    const timer = setInterval(load, FEEDBACK_POLL_MS);
    isAdmin().then((yes) => {
      admin = yes;
      if (live) load();
    });
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [userId]);

  const acknowledged = mine.filter((item): item is MyFeedback & { acknowledgedAt: string } => Boolean(item.acknowledgedAt));
  const isNew = (stamp: string) => !feedbackSeen || stamp > feedbackSeen;
  const unreadFeedback =
    inbox.filter((item) => isNew(item.createdAt)).length + acknowledged.filter((item) => isNew(item.acknowledgedAt)).length;

  const openNotifications = () => {
    setNotificationsOpen(true);
    const latest = [...inbox.map((item) => item.createdAt), ...acknowledged.map((item) => item.acknowledgedAt)].sort().pop();
    if (latest && isNew(latest)) {
      setFeedbackSeen(latest);
      AsyncStorage.setItem(FEEDBACK_SEEN_KEY, latest).catch(() => {});
    }
  };

  const markLookingIntoIt = async (id: string) => {
    setAcknowledging(id);
    try {
      const { acknowledgedAt } = await acknowledgeFeedback(id);
      const stamp = acknowledgedAt ?? new Date().toISOString();
      setInbox((items) => items.map((item) => (item.id === id ? { ...item, acknowledgedAt: item.acknowledgedAt ?? stamp } : item)));
      showToast('Marked "Looking into it".', 'success');
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : 'Could not update that feedback.', 'danger');
    } finally {
      setAcknowledging(null);
    }
  };

  const toggleCollapsed = () => {
    setCollapsed((value) => {
      AsyncStorage.setItem(COLLAPSE_KEY, value ? '0' : '1').catch(() => {});
      return !value;
    });
  };

  const openSearch = useCallback(() => setSearchOpen(true), []);

  const results = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return DESTINATIONS;
    return DESTINATIONS.filter((entry) => `${entry.label} ${entry.hint} ${entry.keywords}`.toLowerCase().includes(trimmed));
  }, [query]);

  const closeSearch = () => {
    setSearchOpen(false);
    setQuery('');
  };

  const choose = (entry: Destination) => {
    closeSearch();
    router.push(entry.path as Parameters<typeof router.push>[0]);
  };

  const userName =
    (session?.user?.user_metadata?.full_name as string | undefined) ||
    session?.user?.email?.split('@')[0] ||
    'Account';
  const userRole = 'Beta founder';

  const sidebar = (inDrawer: boolean) => (
    <Sidebar
      collapsed={inDrawer ? false : collapsed}
      onToggleCollapsed={inDrawer ? undefined : toggleCollapsed}
      onNavigate={() => setDrawerOpen(false)}
      userName={userName}
      userRole={userRole}
    />
  );

  const goFromMenu = (path: string) => {
    setUserMenuOpen(false);
    router.push(path as Parameters<typeof router.push>[0]);
  };

  return (
    <View style={[styles.root, { backgroundColor: theme.background }]}>
      {isWide ? sidebar(false) : null}

      <View style={styles.main}>
        <TopBar
          title={TITLES[pathname] ?? 'Synq'}
          searchHint={HINTS[pathname] ?? HINTS['/']}
          showMenuButton={!isWide}
          onMenu={() => setDrawerOpen(true)}
          onOpenSearch={openSearch}
          onOpenNotifications={openNotifications}
          hasNotifications={unreadFeedback > 0}
          notificationsAnchor={notificationsAnchor}
          userLabel={userName}
          menuOpen={userMenuOpen}
          onToggleMenu={() => setUserMenuOpen((open) => !open)}
          menuAnchor={menuAnchor}
        />
        <View style={styles.content}>{children}</View>
      </View>

      <Modal visible={drawerOpen && !isWide} transparent animationType="fade" onRequestClose={() => setDrawerOpen(false)}>
        <View style={[styles.drawerBackdrop, { backgroundColor: theme.overlay }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close navigation"
            onPress={() => setDrawerOpen(false)}
            style={StyleSheet.absoluteFill}
          />
          <View style={styles.drawerPanel}>{sidebar(true)}</View>
        </View>
      </Modal>

      <ModalSheet
        visible={searchOpen}
        onClose={closeSearch}
        title="Jump to"
        description="Go straight to Sales, Marketing, Connected Accounts, or Settings."
        align="top"
        width={520}
      >
        <SearchInput
          placeholder="Search pages…"
          value={query}
          onChangeText={setQuery}
          autoFocus
          onSubmitEditing={() => results[0] && choose(results[0])}
        />
        <ScrollView style={styles.resultList}>
          {results.length === 0 ? (
            <EmptyState title={`No matches for “${query.trim()}”`} description="Try Sales, Marketing, PlugKit or Settings." compact />
          ) : (
            results.map((entry) => (
              <Pressable
                key={entry.label}
                accessibilityRole="button"
                accessibilityLabel={`${entry.label}: ${entry.hint}`}
                onPress={() => choose(entry)}
                style={({ hovered }) => [styles.result, transition, { backgroundColor: hovered ? theme.surfaceRaised : 'transparent' }]}
              >
                <IconTile icon={entry.icon} color={theme.textSecondary} size={34} />
                <View style={styles.resultText}>
                  <ThemedText type="smallBold">{entry.label}</ThemedText>
                  <ThemedText type="caption" themeColor="textSecondary">
                    {entry.hint}
                  </ThemedText>
                </View>
              </Pressable>
            ))
          )}
        </ScrollView>
      </ModalSheet>

      <Popover
        anchorRef={notificationsAnchor}
        visible={notificationsOpen}
        onClose={() => setNotificationsOpen(false)}
        align="right"
        width={380}
        label="Notifications"
      >
        <View style={styles.menuHead}>
          <ThemedText type="cardTitle">Notifications</ThemedText>
        </View>
        <ScrollView style={styles.notificationList}>
          {inbox.length ? (
            <View>
              <ThemedText type="caption" themeColor="textSecondary" style={styles.menuSection}>
                Feedback{inbox.some((item) => isNew(item.createdAt)) ? ` · ${inbox.filter((item) => isNew(item.createdAt)).length} new` : ''}
              </ThemedText>
              {inbox.slice(0, 8).map((item) => (
                <View key={item.id} style={[styles.menuItem, styles.feedbackItem]}>
                  <IconTile icon={MessageIcon} color={DataColors.sales} size={34} />
                  <View style={styles.resultText}>
                    <ThemedText type="smallBold" numberOfLines={1}>
                      {item.email ?? 'A deleted account'}
                    </ThemedText>
                    <ThemedText type="small" numberOfLines={4}>
                      {item.body}
                    </ThemedText>
                    <View style={styles.feedbackMeta}>
                      <ThemedText type="caption" themeColor="textSecondary">
                        {ago(item.createdAt)}
                      </ThemedText>
                      {item.acknowledgedAt ? (
                        <View style={styles.feedbackDone}>
                          <CheckCircleIcon size={14} color={theme.success} />
                          <ThemedText type="caption" themeColor="textSecondary">
                            Looking into it
                          </ThemedText>
                        </View>
                      ) : (
                        <Button
                          label="Looking into it"
                          size="sm"
                          variant="secondary"
                          loading={acknowledging === item.id}
                          onPress={() => void markLookingIntoIt(item.id)}
                        />
                      )}
                    </View>
                  </View>
                </View>
              ))}
            </View>
          ) : null}
          {acknowledged.length ? (
            <View>
              <ThemedText type="caption" themeColor="textSecondary" style={styles.menuSection}>
                Your feedback
              </ThemedText>
              {acknowledged.slice(0, 3).map((item) => (
                <View key={item.id} style={styles.menuItem}>
                  <IconTile icon={CheckCircleIcon} color={theme.success} size={34} />
                  <View style={styles.resultText}>
                    <ThemedText type="smallBold">The Synq team is looking into it</ThemedText>
                    <ThemedText type="caption" themeColor="textSecondary" numberOfLines={2}>
                      “{item.body}” · {ago(item.acknowledgedAt)}
                    </ThemedText>
                  </View>
                </View>
              ))}
            </View>
          ) : null}
          {!inbox.length && !acknowledged.length ? (
            <View style={styles.menuEmpty}>
              <EmptyState icon={BellIcon} title="You're all caught up" description="Updates show up here." compact />
            </View>
          ) : null}
        </ScrollView>
      </Popover>

      <Popover
        anchorRef={menuAnchor}
        visible={userMenuOpen}
        onClose={() => setUserMenuOpen(false)}
        align="right"
        width={240}
        label="Account menu"
      >
        <View style={[styles.menuHead, { borderBottomColor: theme.border, borderBottomWidth: 1 }]}>
          <ThemedText type="smallBold" numberOfLines={1}>
            {userName}
          </ThemedText>
          <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1}>
            {session?.user?.email ?? ''}
          </ThemedText>
        </View>
        {[
          { label: 'Sales', path: '/sales', icon: ChartIcon },
          { label: 'Marketing', path: '/marketing', icon: MegaphoneIcon },
          { label: 'Connected accounts', path: '/settings?section=accounts', icon: LinkIcon },
          { label: 'Settings', path: '/settings', icon: GearIcon },
        ].map((item) => (
          <Pressable
            key={item.path}
            accessibilityRole="menuitem"
            onPress={() => goFromMenu(item.path)}
            style={({ hovered }) => [styles.menuItem, hovered && { backgroundColor: theme.surfaceRaised }]}
          >
            <item.icon size={17} color={theme.textSecondary} />
            <Text style={[styles.menuText, { color: theme.text }]}>{item.label}</Text>
          </Pressable>
        ))}
        <View style={[styles.menuDivider, { backgroundColor: theme.border }]} />
        <Pressable
          accessibilityRole="menuitem"
          onPress={() => {
            setUserMenuOpen(false);
            supabase.auth.signOut();
          }}
          style={({ hovered }) => [styles.menuItem, hovered && { backgroundColor: theme.dangerSoft }]}
        >
          <LogOutIcon size={17} color={theme.danger} />
          <Text style={[styles.menuText, { color: theme.danger }]}>Log out</Text>
        </Pressable>
      </Popover>

      <ToastHost />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, flexDirection: 'row' },
  main: { flex: 1, minWidth: 0 },
  content: { flex: 1, minHeight: 0 },
  drawerBackdrop: { flex: 1, flexDirection: 'row' },
  drawerPanel: { height: '100%' },
  resultList: { maxHeight: 380 },
  result: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: Radius.control,
  },
  resultText: { flex: 1, minWidth: 0, gap: 1 },
  menuHead: { paddingHorizontal: 10, paddingTop: 8, paddingBottom: 10, gap: 2 },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRadius: 8,
  },
  menuText: { fontSize: 14, fontWeight: '500' },
  menuDivider: { height: 1, marginVertical: 4 },
  menuEmpty: { padding: 6 },
  menuSection: { paddingHorizontal: 10, paddingTop: 4, paddingBottom: 2 },
  notificationList: { maxHeight: 460 },
  feedbackItem: { alignItems: 'flex-start' },
  feedbackMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 6 },
  feedbackDone: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
