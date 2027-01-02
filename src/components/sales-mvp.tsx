import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import {
  AlertCircleIcon,
  ChatIcon,
  CheckCircleIcon,
  ClockIcon,
  LinkIcon,
  RefreshIcon,
  SearchIcon,
  SendIcon,
  ShieldIcon,
} from '@/components/icons';
import { ModalSheet } from '@/components/modal-sheet';
import { TextField } from '@/components/text-field';
import { ThemedText } from '@/components/themed-text';
import {
  Button,
  Card,
  EmptyState,
  Field,
  InlineAlert,
  PageHeader,
  ProgressBar,
  SectionHeader,
  SkeletonList,
  StatusBadge,
  showToast,
  transition,
  useBreakpoint,
  type Tone,
} from '@/components/ui';
import { MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  approveSalesLead,
  createSalesCampaign,
  loadSalesMvp,
  markLeadNotInterested,
  pauseSalesLead,
  resumeSalesLead,
  stopSalesLead,
  submitFounderFeedback,
  updateSalesCampaignMode,
  type SalesMode,
  type SalesMvpState,
  type WaLead,
  type WaLeadStatus,
} from '@/lib/sales-mvp';

function statusMeta(status: WaLeadStatus): { label: string; tone: Tone } {
  switch (status) {
    case 'needs_approval':
      return { label: 'Needs approval', tone: 'warning' };
    case 'ready':
      return { label: 'Ready to send', tone: 'info' };
    case 'sent':
      return { label: 'Sent', tone: 'info' };
    case 'replied':
      return { label: 'Replied', tone: 'success' };
    case 'not_interested':
      return { label: 'Not interested', tone: 'warning' };
    case 'stopped':
      return { label: 'Opted out (STOP)', tone: 'danger' };
    case 'paused':
      return { label: 'Paused', tone: 'neutral' };
    case 'blocked':
      return { label: 'Blocked', tone: 'danger' };
    case 'failed':
      return { label: 'Failed', tone: 'danger' };
    default:
      return { label: status, tone: 'neutral' };
  }
}

export function SalesMvp() {
  const theme = useTheme();
  const { width } = useBreakpoint();
  const isWide = width >= 1000;

  const [state, setState] = useState<SalesMvpState | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  // New campaign form
  const [offer, setOffer] = useState('');
  const [location, setLocation] = useState('');
  const [category, setCategory] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [mode, setMode] = useState<SalesMode>('autonomous');
  const [creating, setCreating] = useState(false);

  // Selected lead for thread / feedback / edit draft
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [draftsByLead, setDraftsByLead] = useState<Record<string, string>>({});
  const [leadBusy, setLeadBusy] = useState<string | null>(null);

  // Soft "Not interested" founder feedback modal
  const [feedbackLead, setFeedbackLead] = useState<WaLead | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [founderFeedback, setFounderFeedback] = useState('');
  const [savingFeedback, setSavingFeedback] = useState(false);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const next = await loadSalesMvp();
      setState(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load Sales workspace.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let live = true;
    loadSalesMvp()
      .then((next) => {
        if (live) setState(next);
      })
      .catch((cause) => {
        if (live) setError(cause instanceof Error ? cause.message : 'Could not load Sales workspace.');
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, []);

  const selectedLead = useMemo(
    () => state?.leads.find((l) => l.id === selectedLeadId) ?? state?.leads[0] ?? null,
    [state, selectedLeadId],
  );

  const leadDraft = selectedLead ? (draftsByLead[selectedLead.id] ?? selectedLead.first_dm_draft ?? '') : '';

  const leadMessages = useMemo(
    () => (state && selectedLead ? state.messages.filter((m) => m.lead_id === selectedLead.id) : []),
    [state, selectedLead],
  );

  const needsFeedback = useMemo(
    () => (state?.leads ?? []).filter((l) => l.status === 'not_interested' && !l.founder_feedback),
    [state],
  );

  const handleCreate = async () => {
    if (!offer.trim() || !location.trim()) {
      setError('Enter both what you sell and a target city or area.');
      return;
    }
    setCreating(true);
    setError('');
    try {
      const res = await createSalesCampaign({
        offer: offer.trim(),
        location: location.trim(),
        category: category.trim() || undefined,
        templateName: templateName.trim() || undefined,
        mode,
      });
      showToast(res.message, res.blocked ? 'info' : 'success');
      setOffer('');
      setCategory('');
      await load(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not start campaign.');
    } finally {
      setCreating(false);
    }
  };

  const runLeadAction = async (label: string, leadId: string, fn: () => Promise<unknown>) => {
    setLeadBusy(leadId);
    setError('');
    try {
      await fn();
      showToast(label, 'success');
      await load(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Action failed.');
    } finally {
      setLeadBusy(null);
    }
  };

  const openFeedback = (lead: WaLead) => {
    setFeedbackLead(lead);
    setRejectionReason(lead.rejection_reason ?? '');
    setFounderFeedback(lead.founder_feedback ?? '');
  };

  const saveFeedback = async () => {
    if (!feedbackLead) return;
    setSavingFeedback(true);
    try {
      await submitFounderFeedback({
        leadId: feedbackLead.id,
        rejectionReason: rejectionReason.trim(),
        founderFeedback: founderFeedback.trim(),
      });
      setFeedbackLead(null);
      showToast('Feedback saved. Future outreach can learn from this.', 'success');
      await load(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save feedback.');
    } finally {
      setSavingFeedback(false);
    }
  };

  const leadsUsed = state?.limits.leadsUsedToday ?? 0;
  const leadsDaily = state?.limits.leadsDaily ?? 20;
  const repliesUsed = state?.limits.repliesUsedToday ?? 0;
  const repliesDaily = state?.limits.repliesDaily ?? 50;
  const readiness = state?.readiness;

  return (
    <ScrollView style={styles.fill} contentContainerStyle={[styles.page, { padding: width < 640 ? Spacing.three : 28 }]}>
      <PageHeader
        title="Sales"
        description="Find businesses on Google Maps, message them on WhatsApp via PlugKit, and automate 24h/72h follow-ups."
        actions={
          <>
            <Button
              label="Connect WhatsApp"
              icon={LinkIcon}
              variant={readiness?.whatsappConnected ? 'secondary' : 'primary'}
              onPress={() => router.push('/settings?section=accounts' as Parameters<typeof router.push>[0])}
            />
            <Button
              label="Refresh"
              icon={RefreshIcon}
              variant="ghost"
              loading={refreshing}
              onPress={() => void load(true)}
            />
          </>
        }
      />

      {error ? <InlineAlert tone="danger" message={error} /> : null}

      {/* Readiness checklist — honest live status, never fake green */}
      {readiness && (!readiness.placesConfigured || !readiness.plugkitConfigured || !readiness.whatsappConnected) ? (
        <Card>
          <SectionHeader
            title="Setup needed before live sending"
            subtitle="You can draft campaigns now. Connect these items to discover real leads and send WhatsApp messages."
          />
          <View style={styles.readinessList}>
            <View style={styles.readinessItem}>
              {readiness.placesConfigured ? (
                <CheckCircleIcon size={17} color={theme.success} />
              ) : (
                <AlertCircleIcon size={17} color={theme.warning} />
              )}
              <ThemedText type="small" style={styles.readinessText}>
                {readiness.placesConfigured
                  ? 'Google Maps Places API connected'
                  : 'GOOGLE_PLACES_API_KEY missing in Supabase Edge Function secrets (lead discovery paused)'}
              </ThemedText>
            </View>
            <View style={styles.readinessItem}>
              {readiness.plugkitConfigured && readiness.whatsappConnected ? (
                <CheckCircleIcon size={17} color={theme.success} />
              ) : (
                <AlertCircleIcon size={17} color={theme.warning} />
              )}
              <ThemedText type="small" style={styles.readinessText}>
                {!readiness.plugkitConfigured
                  ? 'PLUGKIT_API_KEY missing in Supabase Edge Function secrets'
                  : readiness.whatsappConnected
                    ? `WhatsApp Business connected (${readiness.whatsappAccountName ?? 'Active'})`
                    : 'WhatsApp Business not connected yet — link it in Settings → Connected Accounts (PlugKit)'}
              </ThemedText>
            </View>
            <View style={styles.readinessItem}>
              <ShieldIcon size={17} color={theme.textSecondary} />
              <ThemedText type="small" themeColor="textSecondary" style={styles.readinessText}>
                Meta requires an approved outbound message template for cold first DMs. Free-form AI replies work inside the 24h customer window.
              </ThemedText>
            </View>
          </View>
        </Card>
      ) : null}

      {/* Beta limits + 3-step summary */}
      <View style={[styles.kpiRow, isWide && styles.kpiRowWide]}>
        <Card style={styles.kpiCard}>
          <View style={styles.kpiHead}>
            <ThemedText type="smallBold">Leads today (beta cap)</ThemedText>
            <StatusBadge label={`${leadsUsed} / ${leadsDaily}`} tone={leadsUsed >= leadsDaily ? 'danger' : 'accent'} dot={false} />
          </View>
          <ProgressBar value={leadsDaily ? leadsUsed / leadsDaily : 0} label="Daily lead cap" />
          <ThemedText type="caption" themeColor="textSecondary">
            Google Maps Places API · max 20 leads/day
          </ThemedText>
        </Card>

        <Card style={styles.kpiCard}>
          <View style={styles.kpiHead}>
            <ThemedText type="smallBold">AI replies today (beta cap)</ThemedText>
            <StatusBadge label={`${repliesUsed} / ${repliesDaily}`} tone={repliesUsed >= repliesDaily ? 'danger' : 'info'} dot={false} />
          </View>
          <ProgressBar value={repliesDaily ? repliesUsed / repliesDaily : 0} label="Daily AI reply cap" />
          <ThemedText type="caption" themeColor="textSecondary">
            24h & 72h follow-ups (max 2) · STOP permanently suppressed ({state?.suppressedCount ?? 0} opted out)
          </ThemedText>
        </Card>
      </View>

      {/* Founder feedback alert for soft rejections */}
      {needsFeedback.length > 0 ? (
        <Card>
          <SectionHeader
            title={`${needsFeedback.length} lead${needsFeedback.length === 1 ? '' : 's'} said "Not interested"`}
            subtitle="What is the reason they are not interested, and what can we do to make them more interested?"
          />
          <View style={styles.feedbackList}>
            {needsFeedback.slice(0, 5).map((lead) => (
              <View key={lead.id} style={[styles.feedbackItem, { borderColor: theme.border, backgroundColor: theme.surfaceRaised }]}>
                <View style={styles.feedbackTextWrap}>
                  <Text style={[styles.leadName, { color: theme.text }]}>{lead.business_name}</Text>
                  <ThemedText type="caption" themeColor="textSecondary">
                    {lead.rejection_reason ? `Reason: ${lead.rejection_reason}` : 'Paused automatically. Add founder feedback to improve outreach.'}
                  </ThemedText>
                </View>
                <Button label="Add feedback" size="sm" variant="primary" onPress={() => openFeedback(lead)} />
              </View>
            ))}
          </View>
        </Card>
      ) : null}

      {/* Main 2-column desktop / 1-column mobile workspace */}
      <View style={[styles.workspace, isWide && styles.workspaceWide]}>
        {/* Left column: Step 1 Find & launch */}
        <View style={[styles.leftCol, isWide && styles.leftColWide]}>
          <Card>
            <SectionHeader
              title="1. Find leads & launch outreach"
              subtitle="Idea → Google Maps leads → PlugKit WhatsApp DM → 24h/72h follow-ups."
            />

            <Field label="What do you sell?" required helper="Example: AI receptionist for dental clinics at $199/mo">
              <TextField
                accessibilityLabel="What do you sell"
                value={offer}
                onChangeText={setOffer}
                placeholder="Describe your product or service..."
                multiline
              />
            </Field>

            <Field label="City or area" required helper="Example: Austin, TX or Indiranagar, Bengaluru">
              <TextField
                accessibilityLabel="Target city or area"
                value={location}
                onChangeText={setLocation}
                placeholder="Enter city or neighborhood..."
              />
            </Field>

            <Field label="Business category (optional)" helper="Example: Dental clinics, Gyms, Cafes">
              <TextField
                accessibilityLabel="Business category"
                value={category}
                onChangeText={setCategory}
                placeholder="e.g. Dental clinics"
              />
            </Field>

            <Field label="Approved Meta template name (optional)" helper="Required before sending cold first DMs on WhatsApp Cloud API.">
              <TextField
                accessibilityLabel="Meta template name"
                value={templateName}
                onChangeText={setTemplateName}
                placeholder="e.g. synq_intro_v1"
                autoCapitalize="none"
              />
            </Field>

            <Field label="Sending mode">
              <View style={styles.modeRow}>
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ checked: mode === 'autonomous' }}
                  onPress={() => setMode('autonomous')}
                  style={({ hovered }) => [
                    styles.modeOption,
                    transition,
                    {
                      borderColor: mode === 'autonomous' ? theme.accent : theme.border,
                      borderWidth: mode === 'autonomous' ? 2 : 1,
                      backgroundColor: mode === 'autonomous' ? theme.accentSoft : hovered ? theme.surfaceRaised : theme.surface,
                    },
                  ]}
                >
                  <Text style={[styles.modeTitle, { color: theme.text }]}>Autonomous</Text>
                  <ThemedText type="caption" themeColor="textSecondary">
                    Default · auto-send & follow up
                  </ThemedText>
                </Pressable>
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ checked: mode === 'approval' }}
                  onPress={() => setMode('approval')}
                  style={({ hovered }) => [
                    styles.modeOption,
                    transition,
                    {
                      borderColor: mode === 'approval' ? theme.accent : theme.border,
                      borderWidth: mode === 'approval' ? 2 : 1,
                      backgroundColor: mode === 'approval' ? theme.accentSoft : hovered ? theme.surfaceRaised : theme.surface,
                    },
                  ]}
                >
                  <Text style={[styles.modeTitle, { color: theme.text }]}>Require my approval</Text>
                  <ThemedText type="caption" themeColor="textSecondary">
                    Review each DM before send
                  </ThemedText>
                </Pressable>
              </View>
            </Field>

            <Button
              label={readiness?.placesConfigured ? 'Find up to 20 leads' : 'Save campaign draft'}
              variant="primary"
              icon={SearchIcon}
              loading={creating}
              disabled={!offer.trim() || !location.trim() || creating}
              onPress={() => void handleCreate()}
            />
          </Card>

          {(state?.campaigns ?? []).length > 0 ? (
            <Card>
              <SectionHeader title="Recent campaigns" />
              <View style={styles.campaignList}>
                {(state?.campaigns ?? []).slice(0, 6).map((camp) => (
                  <View key={camp.id} style={[styles.campaignRow, { borderColor: theme.border }]}>
                    <View style={styles.campaignInfo}>
                      <Text style={[styles.leadName, { color: theme.text }]} numberOfLines={1}>
                        {camp.category || camp.offer}
                      </Text>
                      <ThemedText type="caption" themeColor="textSecondary" numberOfLines={2}>
                        {camp.location} · {camp.blocked_reason ?? `Mode: ${camp.mode === 'autonomous' ? 'Autonomous' : 'Require approval'}`}
                      </ThemedText>
                    </View>
                    <View style={styles.campaignActions}>
                      <StatusBadge
                        label={camp.status === 'blocked' ? 'Blocked' : camp.mode === 'autonomous' ? 'Auto' : 'Approval'}
                        tone={camp.status === 'blocked' ? 'warning' : 'info'}
                        dot={false}
                      />
                      <Button
                        label={camp.mode === 'autonomous' ? 'Require approval' : 'Go auto'}
                        size="sm"
                        variant="ghost"
                        onPress={() =>
                          void runLeadAction(
                            `Switched to ${camp.mode === 'autonomous' ? 'Require approval' : 'Autonomous'} mode.`,
                            camp.id,
                            () => updateSalesCampaignMode(camp.id, camp.mode === 'autonomous' ? 'approval' : 'autonomous'),
                          )
                        }
                      />
                    </View>
                  </View>
                ))}
              </View>
            </Card>
          ) : null}
        </View>

        {/* Right column: Steps 2 & 3 Leads, WhatsApp DM draft, follow-up thread */}
        <View style={[styles.rightCol, isWide && styles.rightColWide]}>
          <Card>
            <SectionHeader
              title="2. WhatsApp DMs & 3. Follow-ups"
              subtitle="Approve drafts, pause threads, record STOP opt-outs, or capture founder feedback."
            />
            {loading ? (
              <SkeletonList rows={3} />
            ) : !state || state.leads.length === 0 ? (
              <EmptyState
                icon={ChatIcon}
                title="No leads yet"
                description={
                  readiness?.placesConfigured
                    ? 'Launch your first campaign on the left to pull real businesses from Google Maps.'
                    : 'Add GOOGLE_PLACES_API_KEY in Supabase Edge Function secrets to pull real businesses from Google Maps. Zero fake leads are ever generated.'
                }
              />
            ) : (
              <View style={styles.leadSplit}>
                <View style={styles.leadList}>
                  {state.leads.map((lead) => {
                    const meta = statusMeta(lead.status);
                    const active = selectedLead?.id === lead.id;
                    return (
                      <Pressable
                        key={lead.id}
                        accessibilityRole="button"
                        onPress={() => setSelectedLeadId(lead.id)}
                        style={({ hovered }) => [
                          styles.leadRow,
                          transition,
                          {
                            borderColor: active ? theme.accentBorder : theme.border,
                            backgroundColor: active ? theme.accentSoft : hovered ? theme.surfaceRaised : theme.surface,
                          },
                        ]}
                      >
                        <View style={styles.leadRowTop}>
                          <Text style={[styles.leadName, { color: theme.text }]} numberOfLines={1}>
                            {lead.business_name}
                          </Text>
                          <StatusBadge label={meta.label} tone={meta.tone} />
                        </View>
                        <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1}>
                          {lead.phone ?? 'No phone listed'} · {lead.followup_count}/2 follow-ups
                        </ThemedText>
                        {lead.error ? (
                          <ThemedText type="caption" style={{ color: theme.danger }} numberOfLines={2}>
                            {lead.error}
                          </ThemedText>
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>

                {selectedLead ? (
                  <View style={[styles.detailPane, { borderColor: theme.border, backgroundColor: theme.surfaceRaised }]}>
                    <View style={styles.detailHead}>
                      <View style={styles.detailTitleWrap}>
                        <ThemedText type="cardTitle">{selectedLead.business_name}</ThemedText>
                        <ThemedText type="caption" themeColor="textSecondary">
                          {[selectedLead.category, selectedLead.phone, selectedLead.address].filter(Boolean).join(' · ') || 'Google Maps lead'}
                        </ThemedText>
                      </View>
                      <StatusBadge label={statusMeta(selectedLead.status).label} tone={statusMeta(selectedLead.status).tone} />
                    </View>

                    <Field label="First WhatsApp DM draft">
                      <TextField
                        accessibilityLabel="First WhatsApp DM draft"
                        value={leadDraft}
                        onChangeText={(text) =>
                          setDraftsByLead((prev) => ({ ...prev, [selectedLead.id]: text }))
                        }
                        multiline
                        editable={selectedLead.status !== 'stopped'}
                      />
                    </Field>

                    <View style={styles.detailActions}>
                      {selectedLead.status === 'needs_approval' ? (
                        <Button
                          label="Approve DM"
                          size="sm"
                          variant="primary"
                          icon={SendIcon}
                          loading={leadBusy === selectedLead.id}
                          onPress={() =>
                            void runLeadAction('DM approved.', selectedLead.id, () =>
                              approveSalesLead(selectedLead.id, leadDraft),
                            )
                          }
                        />
                      ) : null}
                      {selectedLead.status === 'paused' ? (
                        <Button
                          label="Resume"
                          size="sm"
                          variant="secondary"
                          loading={leadBusy === selectedLead.id}
                          onPress={() =>
                            void runLeadAction('Lead resumed.', selectedLead.id, () => resumeSalesLead(selectedLead.id))
                          }
                        />
                      ) : selectedLead.status !== 'stopped' ? (
                        <Button
                          label="Pause"
                          size="sm"
                          variant="secondary"
                          loading={leadBusy === selectedLead.id}
                          onPress={() =>
                            void runLeadAction('Thread paused.', selectedLead.id, () => pauseSalesLead(selectedLead.id))
                          }
                        />
                      ) : null}
                      {selectedLead.status !== 'stopped' ? (
                        <Button
                          label="Not interested"
                          size="sm"
                          variant="ghost"
                          onPress={() => {
                            void runLeadAction('Paused — tell us why so we can improve.', selectedLead.id, () =>
                              markLeadNotInterested(selectedLead.id),
                            );
                            openFeedback(selectedLead);
                          }}
                        />
                      ) : null}
                      {selectedLead.status !== 'stopped' ? (
                        <Button
                          label="STOP opt-out"
                          size="sm"
                          variant="danger"
                          loading={leadBusy === selectedLead.id}
                          onPress={() =>
                            void runLeadAction('Number permanently suppressed.', selectedLead.id, () =>
                              stopSalesLead(selectedLead.id),
                            )
                          }
                        />
                      ) : null}
                    </View>

                    {selectedLead.rejection_reason || selectedLead.founder_feedback ? (
                      <InlineAlert
                        tone="info"
                        title="Founder feedback saved"
                        message={[selectedLead.rejection_reason, selectedLead.founder_feedback].filter(Boolean).join(' — ')}
                      />
                    ) : null}

                    <View style={styles.threadBox}>
                      <View style={styles.threadHead}>
                        <ClockIcon size={15} color={theme.textSecondary} />
                        <ThemedText type="smallBold">Message thread</ThemedText>
                      </View>
                      {leadMessages.length === 0 ? (
                        <ThemedText type="caption" themeColor="textSecondary">
                          No messages sent yet. Connect WhatsApp Business via PlugKit with an approved Meta template to start sending.
                        </ThemedText>
                      ) : (
                        leadMessages.map((msg) => (
                          <View
                            key={msg.id}
                            style={[
                              styles.bubble,
                              {
                                alignSelf: msg.direction === 'outbound' ? 'flex-end' : 'flex-start',
                                backgroundColor: msg.direction === 'outbound' ? theme.accentSoft : theme.surface,
                                borderColor: msg.direction === 'outbound' ? theme.accentBorder : theme.border,
                              },
                            ]}
                          >
                            <ThemedText type="small">{msg.body}</ThemedText>
                            <ThemedText type="caption" themeColor="textSecondary">
                              {msg.direction === 'outbound' ? msg.kind : 'inbound'} · {new Date(msg.created_at).toLocaleString()}
                            </ThemedText>
                          </View>
                        ))
                      )}
                    </View>
                  </View>
                ) : null}
              </View>
            )}
          </Card>
        </View>
      </View>

      <ModalSheet
        visible={Boolean(feedbackLead)}
        onClose={() => setFeedbackLead(null)}
        title={`Not interested · ${feedbackLead?.business_name ?? ''}`}
        description="This thread is paused. Share what happened so future outreach improves."
      >
        <Field label="What is the reason they are not interested?" required>
          <TextField
            accessibilityLabel="Reason they are not interested"
            value={rejectionReason}
            onChangeText={setRejectionReason}
            placeholder="e.g. Already using an agency, price too high, wrong timing..."
            multiline
          />
        </Field>
        <Field label="What can we do to make them more interested?" required>
          <TextField
            accessibilityLabel="What we can do to make them more interested"
            value={founderFeedback}
            onChangeText={setFounderFeedback}
            placeholder="e.g. Offer a free 7-day pilot or shorter first message..."
            multiline
          />
        </Field>
        <View style={styles.modalActions}>
          <Button label="Skip" variant="ghost" onPress={() => setFeedbackLead(null)} />
          <Button
            label="Save feedback"
            variant="primary"
            loading={savingFeedback}
            disabled={!rejectionReason.trim() && !founderFeedback.trim()}
            onPress={() => void saveFeedback()}
          />
        </View>
      </ModalSheet>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { width: '100%', maxWidth: MaxContentWidth + 180, alignSelf: 'center', gap: Spacing.four },
  readinessList: { gap: 8 },
  readinessItem: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  readinessText: { flex: 1 },
  kpiRow: { gap: Spacing.three },
  kpiRowWide: { flexDirection: 'row' },
  kpiCard: { flex: 1 },
  kpiHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  feedbackList: { gap: 8 },
  feedbackItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    padding: 12,
    borderWidth: 1,
    borderRadius: Radius.control,
  },
  feedbackTextWrap: { flex: 1, minWidth: 0, gap: 2 },
  workspace: { gap: Spacing.three },
  workspaceWide: { flexDirection: 'row', alignItems: 'flex-start' },
  leftCol: { gap: Spacing.three },
  leftColWide: { flex: 1, maxWidth: 460 },
  rightCol: { gap: Spacing.three },
  rightColWide: { flex: 1.4, minWidth: 0 },
  modeRow: { flexDirection: 'row', gap: 10 },
  modeOption: { flex: 1, padding: 12, borderRadius: Radius.control + 2, gap: 2 },
  modeTitle: { fontSize: 14, fontWeight: '700' },
  campaignList: { gap: 8 },
  campaignRow: { borderWidth: 1, borderRadius: Radius.control, padding: 10, gap: 8 },
  campaignInfo: { gap: 2 },
  campaignActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  leadSplit: { gap: Spacing.three },
  leadList: { gap: 8 },
  leadRow: { borderWidth: 1, borderRadius: Radius.control, padding: 12, gap: 4 },
  leadRowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  leadName: { fontSize: 14.5, fontWeight: '700', flex: 1 },
  detailPane: { borderWidth: 1, borderRadius: Radius.control + 2, padding: 14, gap: 12 },
  detailHead: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  detailTitleWrap: { flex: 1, minWidth: 0, gap: 2 },
  detailActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  threadBox: { gap: 8, paddingTop: 4 },
  threadHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  bubble: { maxWidth: '88%', padding: 10, borderRadius: Radius.control, borderWidth: 1, gap: 4 },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
});
