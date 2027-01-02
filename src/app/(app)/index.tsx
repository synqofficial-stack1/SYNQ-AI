import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';

import { MultiLineChart } from '@/components/charts';
import {
  ArrowIcon,
  CalendarIcon,
  ChartIcon,
  LayersIcon,
  MegaphoneIcon,
  PlayIcon,
  TargetIcon,
  UsersIcon,
} from '@/components/icons';
import { ThemedText } from '@/components/themed-text';
import {
  Card,
  EmptyState,
  ErrorState,
  IconTile,
  KpiCard,
  LinkButton,
  ListRow,
  Page,
  ProgressBar,
  SectionHeader,
  Select,
  SkeletonList,
} from '@/components/ui';
import { DataColors, Radius } from '@/constants/theme';
import { useSession } from '@/hooks/use-session';
import { useTheme } from '@/hooks/use-theme';
import { useWorkspace } from '@/hooks/use-workspace';
import { subscribeAnalytics } from '@/lib/analytics-events';
import { loadSales, loadTarget, localDate, money, salesSummary, type SalesTarget } from '@/lib/sales-workspace';
import { supabase } from '@/lib/supabase';
import {
  compare,
  loadDashboard,
  type DashboardData,
  type DashboardRange,
} from '@/lib/workspace';

// The dashboard. Every number on this screen is counted from the signed-in
// person's own rows (see lib/workspace.ts) — there is no sample series, no
// seeded activity and no analytics service behind any of it. Where something
// has not happened yet, the card says so instead of showing a plausible fake.

const ANALYTICS_TABLES = [
  'tasks',
  'sales_runs',
  'prospects',
  'calls',
  'videos',
  'messages',
  'leads',
  'social_posts',
  'sales_meetings',
  'organization_tasks',
  'outreach_campaigns',
] as const;

const VIDEO_COLOR = '#E0533D';

const RANGES: { value: `${DashboardRange}`; label: string }[] = [
  { value: '7', label: 'Last 7 days' },
  { value: '14', label: 'Last 14 days' },
  { value: '30', label: 'Last 30 days' },
];

type Go = Parameters<typeof router.push>[0];
const go = (path: string) => router.push(path as Go);

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

function Welcome({ firstName, companyName }: { firstName: string; companyName: string }) {
  const theme = useTheme();
  return (
    <View style={[styles.welcome, { borderColor: theme.border, backgroundColor: theme.surface }]}>
      <LinearGradient
        pointerEvents="none"
        colors={[theme.accentSoft, theme.surface]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0.6 }}
        style={StyleSheet.absoluteFill}
      />
      <View style={styles.welcomeBody}>
        <ThemedText type="label" themeColor="textSecondary">
          {greeting()},
        </ThemedText>
        <ThemedText type="title" style={styles.welcomeName} numberOfLines={1}>
          {firstName} 👋
        </ThemedText>
        <ThemedText type="default" themeColor="textSecondary" style={styles.welcomeText}>
          Your AI workforce is ready. What do you want to work on today?
        </ThemedText>
        {companyName ? (
          <ThemedText type="caption" themeColor="textSecondary">
            {companyName} workspace · Sales and Marketing departments
          </ThemedText>
        ) : null}
      </View>
    </View>
  );
}

/** This month's company target, the same numbers Sales shows. */
function TargetsCard({ attempt }: { attempt: number }) {
  const [state, setState] = useState<{ target: SalesTarget | null; wonValue: number; wonDeals: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const month = localDate().slice(0, 7) + '-01';
  useEffect(() => {
    let live = true;
    Promise.all([loadTarget(month), loadSales()])
      .then(([target, deals]) => {
        if (!live) return;
        const summary = salesSummary(deals);
        setState({ target, wonValue: summary.wonValue, wonDeals: summary.won.length });
        setFailed(false);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [attempt, month]);
  const monthLabel = new Date(month + 'T12:00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const revenueGoal = Number(state?.target?.revenue_goal ?? 0);
  const dealsGoal = Number(state?.target?.deals_goal ?? 0);
  return (
    <Card>
      <SectionHeader title="Targets" subtitle={monthLabel} action={<LinkButton label="Details" icon={ArrowIcon} onPress={() => go('/sales?view=targets')} />} />
      {failed ? (
        <EmptyState icon={TargetIcon} title="Targets are unavailable" description="Could not load this month's target. Try again in a moment." compact />
      ) : !state ? (
        <SkeletonList rows={2} />
      ) : !state.target || (revenueGoal <= 0 && dealsGoal <= 0) ? (
        <EmptyState
          icon={TargetIcon}
          title="No target for this month"
          description="Your company owner can set a monthly goal in Sales."
          action={{ label: 'Open targets', onPress: () => go('/sales?view=targets') }}
          compact
        />
      ) : (
        <View style={styles.targets}>
          {revenueGoal > 0 ? (
            <View style={styles.targetRow}>
              <View style={styles.targetHead}>
                <ThemedText type="small">Revenue won</ThemedText>
                <ThemedText type="smallBold">
                  {money(state.wonValue)} / {money(revenueGoal)}
                </ThemedText>
              </View>
              <ProgressBar value={state.wonValue / revenueGoal} label="Revenue target progress" />
            </View>
          ) : null}
          {dealsGoal > 0 ? (
            <View style={styles.targetRow}>
              <View style={styles.targetHead}>
                <ThemedText type="small">Deals won</ThemedText>
                <ThemedText type="smallBold">
                  {state.wonDeals} / {dealsGoal}
                </ThemedText>
              </View>
              <ProgressBar value={state.wonDeals / dealsGoal} color={DataColors.company} label="Deals target progress" />
            </View>
          ) : null}
        </View>
      )}
    </Card>
  );
}

export default function DashboardScreen() {
  const theme = useTheme();
  const { session } = useSession();
  const { identity } = useWorkspace();
  const [range, setRange] = useState<DashboardRange>(14);
  const [data, setData] = useState<DashboardData | null>(null);
  const [failed, setFailed] = useState(false);
  const [width, setWidth] = useState(0);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // "Try again" and every refresh bump the attempt; the effect below owns every
  // setState, so a reply that lands after the screen is gone is dropped.
  const [attempt, setAttempt] = useState(0);

  useFocusEffect(
    useCallback(() => {
      setAttempt((value) => value + 1);
    }, []),
  );

  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => {
      refreshTimer.current = null;
      setAttempt((value) => value + 1);
    }, 200);
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeAnalytics(scheduleRefresh);
    let channel = supabase.channel('dashboard-analytics');
    ANALYTICS_TABLES.forEach((table) => {
      channel = channel.on('postgres_changes', { event: '*', schema: 'public', table }, scheduleRefresh);
    });
    channel.subscribe();
    return () => {
      unsubscribe();
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      void supabase.removeChannel(channel);
    };
  }, [scheduleRefresh]);

  useEffect(() => {
    let live = true;
    loadDashboard(range)
      .then((result) => {
        if (!live) return;
        setData(result);
        setFailed(false);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [attempt, range]);

  const fullName = identity?.full_name || String(session?.user?.user_metadata?.full_name || session?.user?.user_metadata?.name || '');
  const firstName = fullName.trim().split(/\s+/)[0] || 'there';
  const unavailable = (section: string) => data?.unavailable.includes(section) ?? false;
  const departmentActions = data ? {
    current: data.departments.sales.current + data.departments.marketing.current,
    previous: data.departments.sales.previous + data.departments.marketing.previous,
  } : { current: 0, previous: 0 };
  const rangeNote = `Last ${range} days`;

  const onLayout = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width);
  const columns = width >= 760 ? 2 : 1;

  const kpis = (
    <View style={styles.kpis}>
      {[
        <KpiCard
          key="actions"
          label="Total actions"
          icon={LayersIcon}
          color={DataColors.sales}
          value={data ? (unavailable('activity') ? '—' : String(departmentActions.current)) : null}
          trend={data && !unavailable('activity') ? compare(departmentActions.current, departmentActions.previous) : undefined}
          note={data ? (unavailable('activity') ? 'Could not load activity' : `${rangeNote}${compare(departmentActions.current, departmentActions.previous) ? ', vs the period before' : ''}`) : undefined}
          spark={data?.days.map((day) => day.sales + day.marketing)}
        />,
        <KpiCard
          key="leads"
          label="Leads"
          icon={UsersIcon}
          color={DataColors.company}
          value={data ? (unavailable('leads') ? '—' : String(data.leads.total)) : null}
          note={data ? (unavailable('leads') ? 'Could not load leads' : data.leads.inRange ? `${data.leads.inRange} added, ${rangeNote.toLowerCase()}` : 'In your CRM') : undefined}
          spark={data?.leads.daily}
        />,
        <KpiCard
          key="meetings"
          label="Meetings booked"
          icon={CalendarIcon}
          color={DataColors.marketing}
          value={data ? (unavailable('meetings') ? '—' : String(data.meetings.total)) : null}
          note={data ? (unavailable('meetings') ? 'Could not load meetings' : `${data.meetings.upcoming} upcoming`) : undefined}
          spark={data?.meetings.daily}
          onPress={() => go('/sales?view=meetings')}
        />,
        <KpiCard
          key="videos"
          label="Videos published"
          icon={PlayIcon}
          color={VIDEO_COLOR}
          value={data ? (unavailable('published') ? '—' : String(data.published.total)) : null}
          note={data ? (unavailable('published') ? 'Could not load posts' : data.published.inRange ? `${data.published.inRange} ${rangeNote.toLowerCase()}` : 'To your connected accounts') : undefined}
          spark={data?.published.daily}
          onPress={() => go('/marketing')}
        />,
      ].map((card, index) => (
        <View key={index} style={[styles.kpiCell, { flexBasis: width >= 1120 ? '22%' : width >= 560 ? '40%' : '100%' }]}>
          {card}
        </View>
      ))}
    </View>
  );

  const chart = (
    <Card>
      <SectionHeader
        title="Activity overview"
        subtitle="Actions across your workspace"
        action={
          <Select
            label="Date range"
            size="sm"
            value={`${range}` as `${DashboardRange}`}
            options={RANGES}
            onChange={(value) => setRange(Number(value) as DashboardRange)}
            width={150}
          />
        }
      />
      {!data ? (
        <SkeletonList rows={3} />
      ) : unavailable('activity') ? (
        <ErrorState message="Activity could not be loaded." onRetry={() => setAttempt((value) => value + 1)} />
      ) : departmentActions.current === 0 ? (
        <EmptyState
          icon={ChartIcon}
          title="Nothing recorded yet"
          description="Sales and Marketing activity appears here as you work."
        />
      ) : (
        <>
          <View style={styles.legend}>
            {[
              { label: 'Sales', color: DataColors.sales },
              { label: 'Marketing', color: DataColors.marketing },
              { label: 'Total', color: theme.text },
            ].map((item) => (
              <View key={item.label} style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: item.color }]} />
                <ThemedText type="caption" themeColor="textSecondary">
                  {item.label}
                </ThemedText>
              </View>
            ))}
          </View>
          <MultiLineChart
            dates={data.days.map((day) => day.key)}
            height={columns === 1 ? 200 : 236}
            series={[
              { key: 'total', label: 'Total', color: theme.text, values: data.days.map((day) => day.sales + day.marketing) },
              { key: 'sales', label: 'Sales', color: DataColors.sales, values: data.days.map((day) => day.sales), fill: true },
              { key: 'marketing', label: 'Marketing', color: DataColors.marketing, values: data.days.map((day) => day.marketing) },
            ]}
          />
        </>
      )}
    </Card>
  );

  const departments = (
    <Card>
      <SectionHeader title="Departments" subtitle={`${rangeNote}, compared with the ${range} days before`} />
      {!data ? (
        <SkeletonList rows={3} />
      ) : (
        <View>
          {(
            [
              { key: 'sales', label: 'Sales', icon: ChartIcon, color: DataColors.sales, path: '/sales' },
              { key: 'marketing', label: 'Marketing', icon: MegaphoneIcon, color: DataColors.marketing, path: '/marketing' },
            ] as const
          ).map((department, index) => {
            const stats = data.departments[department.key];
            const trend = compare(stats.current, stats.previous);
            return (
              <ListRow
                key={department.key}
                title={department.label}
                subtitle={`${stats.current} ${stats.current === 1 ? 'action' : 'actions'}`}
                leading={<IconTile icon={department.icon} color={department.color} size={38} />}
                trailing={
                  trend ? (
                    <Text style={[styles.trend, { color: trend.direction === 'up' ? theme.success : trend.direction === 'down' ? theme.danger : theme.textSecondary }]}>
                      {trend.direction === 'up' ? '↑ ' : trend.direction === 'down' ? '↓ ' : ''}
                      {trend.text}
                    </Text>
                  ) : stats.current === 0 ? (
                    <ThemedText type="caption" themeColor="textSecondary">
                      No activity
                    </ThemedText>
                  ) : null
                }
                onPress={() => go(department.path)}
                accessibilityLabel={`${department.label}: ${stats.current} actions. Open ${department.label}`}
                divider={index < 2}
              />
            );
          })}
        </View>
      )}
    </Card>
  );

  const targets = <TargetsCard attempt={attempt} />;
  const layout: ReactNode[][] = columns === 1 ? [[departments, chart, targets]] : [[chart], [departments, targets]];
  const flexes = [1.35, 1];

  return (
    <Page>
      <View onLayout={onLayout} style={styles.stack}>
        <Welcome firstName={firstName} companyName={identity?.membership?.company_name ?? ''} />
        {failed ? <ErrorState message="Something went wrong loading your workspace." onRetry={() => setAttempt((value) => value + 1)} /> : null}
        {kpis}
        <View style={[styles.columns, columns === 1 && styles.columnsStacked]}>
          {layout.map((column, index) => (
            <View key={index} style={[styles.column, columns > 1 && { flex: flexes[index] }]}>
              {column.map((card, cardIndex) => (
                <View key={cardIndex}>{card}</View>
              ))}
            </View>
          ))}
        </View>
      </View>
    </Page>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 20 },
  welcome: {
    borderWidth: 1,
    borderRadius: Radius.card,
    padding: 24,
    gap: 18,
    overflow: 'hidden',
  },
  welcomeBody: { gap: 4 },
  welcomeName: { fontSize: 34, lineHeight: 40 },
  welcomeText: { maxWidth: 560 },
  welcomeActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  menuItem: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderRadius: 8 },
  menuText: { flex: 1, gap: 1 },
  kpis: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  kpiCell: { flexGrow: 1, minWidth: 0 },
  columns: { flexDirection: 'row', gap: 16, alignItems: 'flex-start' },
  columnsStacked: { flexDirection: 'column', alignItems: 'stretch' },
  column: { gap: 16, minWidth: 0, alignSelf: 'stretch' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 16, marginTop: -4 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  trend: { fontSize: 13, fontWeight: '600' },
  quickGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  quick: {
    flexGrow: 1,
    flexBasis: '30%',
    minWidth: 92,
    minHeight: 78,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 10,
    borderRadius: Radius.control + 2,
    borderWidth: 1,
  },
  quickLabel: { fontSize: 12.5, fontWeight: '500', textAlign: 'center' },
  targets: { gap: 14 },
  targetRow: { gap: 6 },
  targetHead: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
});
