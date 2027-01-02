import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, usePathname } from 'expo-router';
import { useEffect, useState, type ComponentType } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import {
  ChartIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CrownIcon,
  GearIcon,
  MegaphoneIcon,
  type IconProps,
} from '@/components/icons';
import { Avatar, transition } from '@/components/ui';
import { SidebarCollapsedWidth, SidebarColors, SidebarWidth } from '@/constants/theme';
import { isAdmin } from '@/lib/admin';

// Stripped MVP navigation: Sales (home), Marketing (coming next),
// admin-only Control Center, and the Settings gear beside the profile row.

const MARK = require('../../assets/images/synq-mark.png');
const MARK_ASPECT = 312 / 448;
const VIOLET = '#A78BFA';

type NavEntry = {
  label: string;
  path: string;
  icon: ComponentType<IconProps>;
  matches?: (pathname: string) => boolean;
  tag?: string;
  iconColor?: string;
};

const DEPARTMENTS: NavEntry[] = [
  {
    label: 'Sales',
    path: '/sales',
    icon: ChartIcon,
    tag: 'Home',
    matches: (p) => p === '/' || p === '/sales',
  },
  {
    label: 'Marketing',
    path: '/marketing',
    icon: MegaphoneIcon,
  },
];

function NavItem({
  entry,
  active,
  collapsed,
  onPress,
}: {
  entry: NavEntry;
  active: boolean;
  collapsed: boolean;
  onPress: () => void;
}) {
  const Icon = entry.icon;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={entry.label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ hovered, pressed }) => [
        styles.navItem,
        transition,
        collapsed && styles.navItemCollapsed,
        {
          backgroundColor: active ? 'transparent' : hovered || pressed ? SidebarColors.hover : 'transparent',
          borderColor: active ? 'rgba(255, 212, 90, 0.45)' : 'transparent',
        },
        active && styles.navItemActive,
      ]}
    >
      {active ? (
        <LinearGradient
          colors={['rgba(255, 212, 90, 0.22)', 'rgba(255, 212, 90, 0.06)']}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={styles.activeFill}
          pointerEvents="none"
        />
      ) : null}
      {active ? <View style={styles.activeEdge} /> : null}
      <Icon size={20} color={active ? SidebarColors.accent : entry.iconColor ?? SidebarColors.textSecondary} />
      {collapsed ? null : (
        <>
          <Text
            numberOfLines={1}
            style={[styles.navLabel, { color: active ? SidebarColors.text : '#D6D3CC', fontWeight: active ? '700' : '500' }]}
          >
            {entry.label}
          </Text>
          {active && entry.tag ? (
            <View style={styles.tag}>
              <Text style={styles.tagText}>{entry.tag}</Text>
            </View>
          ) : null}
          {active ? null : <ChevronRightIcon size={16} color="#77736B" />}
        </>
      )}
    </Pressable>
  );
}

export function Sidebar({
  onNavigate,
  collapsed = false,
  onToggleCollapsed,
  userName,
  userRole,
}: {
  onNavigate?: () => void;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  userName: string;
  userRole: string;
}) {
  const pathname = usePathname();

  const [showControlCenter, setShowControlCenter] = useState(false);
  useEffect(() => {
    let live = true;
    isAdmin().then((allowed) => {
      if (live) setShowControlCenter(allowed);
    });
    return () => {
      live = false;
    };
  }, []);

  const go = (path: string) => {
    router.push(path as Parameters<typeof router.push>[0]);
    onNavigate?.();
  };

  const isActive = (entry: NavEntry) => (entry.matches ? entry.matches(pathname) : pathname === entry.path);

  const departments: NavEntry[] = showControlCenter
    ? [...DEPARTMENTS, { label: 'Control Center', path: '/ceo', icon: CrownIcon, iconColor: VIOLET }]
    : DEPARTMENTS;

  const onSettings = pathname === '/settings';

  return (
    <View
      role="navigation"
      accessibilityLabel="Main navigation"
      style={[styles.sidebar, { width: collapsed ? SidebarCollapsedWidth : SidebarWidth }]}
    >
      <View style={[styles.brandRow, collapsed && styles.brandRowCollapsed]}>
        <Pressable accessibilityRole="link" accessibilityLabel="Synq Sales" onPress={() => go('/sales')} style={styles.brand}>
          <Image source={MARK} style={collapsed ? styles.logo : styles.logoBeside} contentFit="contain" accessibilityLabel="" />
          {collapsed ? null : <Text style={styles.wordmark}>Synq</Text>}
        </Pressable>
        {onToggleCollapsed ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onPress={onToggleCollapsed}
            style={({ hovered }) => [styles.collapse, transition, hovered && { backgroundColor: SidebarColors.hover }]}
          >
            {collapsed ? (
              <ChevronRightIcon size={16} color={SidebarColors.textSecondary} />
            ) : (
              <ChevronLeftIcon size={16} color={SidebarColors.textSecondary} />
            )}
          </Pressable>
        ) : null}
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <View style={styles.group}>
          {departments.map((entry) => (
            <NavItem
              key={entry.label}
              entry={entry}
              active={isActive(entry)}
              collapsed={collapsed}
              onPress={() => go(entry.path)}
            />
          ))}
        </View>
      </ScrollView>

      <View style={[styles.profile, collapsed && styles.profileCollapsed]}>
        <View>
          <Avatar name={userName} size={collapsed ? 34 : 40} />
          <View style={[styles.online, collapsed && styles.onlineSmall]} accessibilityLabel="Signed in" />
        </View>
        {collapsed ? null : (
          <View style={styles.profileText}>
            <Text numberOfLines={1} style={styles.profileName}>
              {userName}
            </Text>
            <Text numberOfLines={1} style={styles.profileRole}>
              {userRole}
            </Text>
          </View>
        )}
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Settings"
          accessibilityState={{ selected: onSettings }}
          onPress={() => go('/settings')}
          style={({ hovered }) => [
            styles.profileSettings,
            transition,
            {
              backgroundColor: onSettings ? SidebarColors.activeBackground : hovered ? SidebarColors.hover : 'transparent',
              borderColor: onSettings ? SidebarColors.activeBorder : SidebarColors.border,
            },
          ]}
        >
          <GearIcon size={16} color={onSettings ? SidebarColors.accent : SidebarColors.textSecondary} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sidebar: {
    height: '100%',
    backgroundColor: SidebarColors.background,
    paddingHorizontal: 12,
    paddingTop: 20,
    paddingBottom: 14,
    gap: 12,
    overflow: 'hidden',
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 8, paddingBottom: 6 },
  brandRowCollapsed: { flexDirection: 'column', gap: 12, paddingLeft: 0 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  logo: { height: 30, width: 30 * MARK_ASPECT },
  logoBeside: { height: 34, width: 34 * MARK_ASPECT },
  wordmark: { color: SidebarColors.text, fontSize: 28, fontWeight: '700', letterSpacing: -0.8 },
  collapse: {
    width: 32,
    height: 32,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: SidebarColors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: { flex: 1 },
  scrollContent: { gap: 6, paddingBottom: 4 },
  group: { gap: 3 },
  navItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    height: 44,
    paddingLeft: 14,
    paddingRight: 10,
    borderRadius: 11,
    borderWidth: 1,
    overflow: 'hidden',
  },
  navItemActive: {
    shadowColor: '#FFD45A',
    shadowOpacity: 0.18,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 0 },
  },
  navItemCollapsed: { justifyContent: 'center', paddingLeft: 0, paddingRight: 0 },
  activeFill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  activeEdge: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 3,
    backgroundColor: SidebarColors.accent,
  },
  navLabel: { flex: 1, fontSize: 14.5 },
  tag: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999, backgroundColor: 'rgba(255, 212, 90, 0.18)' },
  tagText: { color: SidebarColors.accent, fontSize: 12, fontWeight: '700' },
  profile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 10,
    borderRadius: 14,
    backgroundColor: SidebarColors.raised,
  },
  profileCollapsed: { flexDirection: 'column', justifyContent: 'center', padding: 8, gap: 8 },
  online: {
    position: 'absolute',
    right: -1,
    bottom: -1,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#22C55E',
    borderWidth: 2,
    borderColor: SidebarColors.raised,
  },
  onlineSmall: { width: 10, height: 10, borderRadius: 5 },
  profileText: { flex: 1, minWidth: 0 },
  profileName: { color: SidebarColors.text, fontSize: 14.5, fontWeight: '700' },
  profileRole: { color: SidebarColors.textSecondary, fontSize: 12.5, marginTop: 1 },
  profileSettings: { width: 34, height: 34, borderRadius: 9, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
});
