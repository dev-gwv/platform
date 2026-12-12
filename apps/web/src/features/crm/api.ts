import { useState } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  leadStrip,
  type CrmTag,
  bulkPatchResponse,
  followUpsLate,
  bulkUndoResponse,
  eraseLeadsResponse,
  cadence,
  convertLeadRequest,
  convertLeadResponse,
  createLeadRequest,
  createLeadResponse,
  createQuoteRequest,
  updateQuoteRequest,
  crmActivity,
  crmCompany,
  crmContact,
  crmForecast,
  crmIntegration,
  crmQuote,
  crmUserPrefs,
  emailSyncResponse,
  placeCallResponse,
  scheduleMeetingResponse,
  crmQuoteStatusResponse,
  sendQuoteResponse,
  timelineResponse,
  crmLead,
  crmLeadCard,
  leadsSummary,
  leadColumns,
  leadCounts,
  leadPage,
  type LeadColumns,
  type CrmLead,
  type CrmLeadCard,
  crmSettings,
  createWorkflowRequest,
  enrollWorkflowResponse,
  recomputeScoresResponse,
  scoringRule,
  outboxRow,
  workflow,
  workflowEnrollment,
  crmStats,
  crmTeamStatsRow,
  crmTemplate,
  csvImportCommitResponse,
  csvImportPreviewResponse,
  distributionRule,
  duplicateDismissal,
  duplicateGroup,
  idResponse,
  lostReason,
  mergeLeadsResponse,
  moveStageResponse,
  pipeline,
  savedView,
  sendTemplateResponse,
  resolveDuplicateResponse,
  seedWorkflowsResponse,
  type SeedWorkflowsResponse,
  type ResolveDuplicateRequest,
  unmergeLeadsResponse,
  updateLeadRequest,
  z,
  type BulkLeadPatch,
  type BulkUndoRequest,
  type ConvertLeadRequest,
  type CreateActivityRequest,
  type CreateDistributionRequest,
  type CreateLeadRequest,
  type CreateLostReasonRequest,
  type CreatePipelineRequest,
  type CreateQuoteRequest,
  type UpdateQuoteRequest,
  type CreateSavedViewRequest,
  type CreateScoringRuleRequest,
  type CreateStageRequest,
  type CreateWorkflowRequest,
  type CreateTemplateRequest,
  type UpdateTemplateRequest,
  type CrmStatsQuery,
  type CsvImportCommitRequest,
  type MergeLeadsRequest,
  type MoveStageRequest,
  type PlaceCallRequest,
  type ScheduleMeetingRequest,
  type SetQuoteOutcomeRequest,
  type SendTemplateRequest,
  type UpdateCrmUserPrefsRequest,
  type UpdateActivityRequest,
  type UpdateCrmSettingsRequest,
  type UpdateDistributionRequest,
  type UpdateIntegrationRequest,
  type UpdateLeadRequest,
  type UpdateLostReasonRequest,
  type UpdatePipelineRequest,
  type UpdateSavedViewRequest,
  type UpdateScoringRuleRequest,
  type UpdateStageRequest,
  type UpdateWorkflowRequest,
  crmTag,
  type CreateTagRequest,
  type UpdateTagRequest,
} from '@ipc/contracts'
import { callApi, SLOW_TIMEOUT_MS } from '@/shared/api/client'
import { useAuth } from '@/shared/auth/AuthProvider'
import { useAccess } from '@/shared/auth/useAccess'
import { leadsPath, placeholderLead, type LeadsOptions } from './lead-reads'
import { appendToColumn, leadColumnsPath, leadPagePath } from './lead-pages'
import {
  applyLeadPatch,
  refreshCrm,
  refreshLeadReads,
  bulkRowPatch,
  changesMembership,
  listsNeedRefresh,
  rollbackLeadPatch,
  rowPatchFrom,
  settleLeads,
  tagsFor,

} from './lead-cache'

const leadsList = crmLead.array()
const cardList = crmLeadCard.array()
const rulesList = distributionRule.array()
const noContent = z.any()

/** Every CRM read hangs off ['crm', …] so one invalidation refreshes the page. */
function useCrmQuery<T>(key: readonly unknown[], fn: () => Promise<T>, staleTime = 15_000, enabled = true) {
  const { session } = useAuth()
  const access = useAccess()
  return useQuery({
    queryKey: ['crm', ...key],
    queryFn: fn,
    enabled: enabled && !!session && access.hasModule('crm'),
    staleTime,
  })
}

/**
 * The full lead list. Most screens want {@link useLeadCards} instead: the full
 * record is ~1.1 KB a lead and only the drawer reads all of it.
 */
export function useLeads(o: LeadsOptions = {}) {
  return useCrmQuery(
    ['leads', 'full', o.outcome ?? 'live', o.includeArchived ? 'all' : 'active', o.limit ?? 0],
    () => callApi(leadsPath('full', o), { responseSchema: leadsList }),
    15_000,
    o.enabled ?? true,
  )
}

/** Slim rows for cards, lists and filters (`?shape=card`). */
export function useLeadCards(o: LeadsOptions = {}) {
  return useCrmQuery(
    ['leads', 'card', o.outcome ?? 'live', o.includeArchived ? 'all' : 'active', o.limit ?? 0],
    () => callApi(leadsPath('card', o), { responseSchema: cardList }),
    15_000,
    o.enabled ?? true,
  )
}

/**
 * One lead, whole, for the drawer. Kept under ['crm', 'leads', …] so every
 * mutation that refreshes the list refreshes it too. A card row already in
 * hand stands in while it loads, with the fields a card lacks left empty.
 */
export function useLead(id: string | null, card?: CrmLeadCard | CrmLead | null) {
  const { session } = useAuth()
  const access = useAccess()
  return useQuery({
    queryKey: ['crm', 'leads', 'one', id],
    queryFn: () => callApi(`/crm/leads/${id}`, { responseSchema: crmLead }),
    enabled: !!id && !!session && access.hasModule('crm'),
    staleTime: 15_000,
    placeholderData: () => (card && card.id === id ? placeholderLead(card) : undefined),
  })
}

/**
 * The board, paged (speed audit, 21 Nov): each stage's first 30 cards with its
 * own total, every filter applied on the server. Kept under
 * ['crm', 'leads', 'card', …] so a stage move patches it at once (lead-cache).
 */
export function useLeadColumns(filters: string, pipelineId: string | null, enabled = true) {
  return useCrmQuery(
    ['leads', 'card', 'columns', pipelineId ?? '', filters],
    () => callApi(leadColumnsPath(filters, pipelineId ?? ''), { responseSchema: leadColumns }),
    15_000,
    enabled && !!pipelineId,
  )
}

/** Show more on one column: the next 30, added under the cards already there. */
export function useColumnMore(filters: string, pipelineId: string | null) {
  const qc = useQueryClient()
  const [loading, setLoading] = useState<string | null>(null)
  const key = ['crm', 'leads', 'card', 'columns', pipelineId ?? '', filters]
  const more = async (stageId: string | null, cursor: string) => {
    setLoading(stageId ?? 'none')
    try {
      const page = await callApi(
        leadPagePath(filters, { order: 'newest', pipelineId, stageId, cursor, limit: COLUMN_PAGE }),
        { responseSchema: leadPage },
      )
      qc.setQueryData<LeadColumns>(key, (old) => (old ? appendToColumn(old, stageId, page) : old))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'We could not load more leads.')
    } finally {
      setLoading(null)
    }
  }
  return { more, loading }
}

/** A board column's page, as the server sends it (`COLUMN_PAGE` in routes-leads.ts). */
export const COLUMN_PAGE = 30
/** The list's page. */
export const LIST_PAGE = 100

/** The list, a hundred at a time in its own order (late first), every filter on the server. */
export function useLeadPages(filters: string, enabled = true) {
  const { session } = useAuth()
  const access = useAccess()
  return useInfiniteQuery({
    queryKey: ['crm', 'leads', 'card', 'pages', filters],
    queryFn: ({ pageParam }) =>
      callApi(leadPagePath(filters, { order: 'urgency', cursor: pageParam, limit: LIST_PAGE }), { responseSchema: leadPage }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    enabled: enabled && !!session && access.hasModule('crm'),
    staleTime: 15_000,
  })
}

/** The size of every built-in view and chip, over every open lead. */
export function useLeadCounts(dayStart: string, enabled = true) {
  return useCrmQuery(
    ['leads', 'counts', dayStart],
    () => callApi(`/crm/leads/counts?day_start=${encodeURIComponent(dayStart)}`, { responseSchema: leadCounts }),
    15_000,
    enabled,
  )
}

/** The five numbers above the Leads toolbar (owner, 12 Dec): one light read. */
export function useLeadStrip(enabled = true) {
  return useCrmQuery(['leads', 'strip'], () => callApi('/crm/leads/strip', { responseSchema: leadStrip }), 30_000, enabled)
}

/** The pipeline's counts per stage, worked out on the server. */
export function useLeadsSummary(pipelineId: string | null, enabled = true) {
  return useCrmQuery(
    ['leads', 'summary', pipelineId ?? 'default'],
    () =>
      callApi(`/crm/leads/summary${pipelineId ? `?pipeline_id=${pipelineId}` : ''}`, { responseSchema: leadsSummary }),
    15_000,
    enabled,
  )
}

/** Below this, a search matches so much of the desk that the list is no help. */
export const SEARCH_MIN = 2

/**
 * Search every lead the studio has, not the page's copy of the newest 2,000.
 *
 * `GET /crm/leads` has taken a `q` since 0013 and the inbox never sent it: the
 * search box filtered the rows already in the browser. A studio past 2,000
 * leads could type a client's exact phone number and be shown nothing, with no
 * indication the list it searched had been cut off — the failure looked
 * identical to "this person is not in the CRM".
 *
 * Archived leads are included on purpose. Searching by name or number is how
 * you find out what happened to someone, and "we archived them in March" is an
 * answer; silence is not.
 */
export function useLeadSearch(term: string) {
  const needle = term.trim()
  return useCrmQuery(
    ['lead-search', needle.toLowerCase()],
    () =>
      callApi(`/crm/leads?shape=card&include_archived=1&limit=200&q=${encodeURIComponent(needle)}`, {
        responseSchema: cardList,
      }),
    30_000,
    needle.length >= SEARCH_MIN,
  )
}

/** The newest open leads, a page at a time, for a picker before anything is typed. */
export function useRecentLeads(enabled: boolean, limit = 20) {
  return useCrmQuery(
    ['lead-search', 'recent', limit],
    () => callApi(`/crm/leads?shape=card&outcome=open&limit=${limit}`, { responseSchema: cardList }),
    30_000,
    enabled,
  )
}

export function useDistribution() {
  return useCrmQuery(['distribution'], () => callApi('/crm/distribution', { responseSchema: rulesList }), 60_000)
}

export function useDuplicateGroups() {
  return useCrmQuery(['duplicates'], () => callApi('/crm/duplicates', { responseSchema: duplicateGroup.array() }), 30_000)
}

/** The live templates; with `withArchived`, the archived ones too (0286: so they can be restored). */
export function useTemplates(withArchived = false) {
  return useCrmQuery(
    ['templates', withArchived ? 'all' : 'live'],
    () => callApi(`/crm/templates${withArchived ? '?include_inactive=1' : ''}`, { responseSchema: crmTemplate.array() }),
    60_000,
  )
}

export function useCrmStats(range: CrmStatsQuery) {
  // The filters belong in the key: without them the cache would hand back
  // "all sources" for a source-filtered request.
  const qs = new URLSearchParams({ from: range.from, to: range.to })
  if (range.source) qs.set('source', range.source)
  if (range.assignee) qs.set('assignee', range.assignee)
  return useCrmQuery(['stats', range.from, range.to, range.source ?? '', range.assignee ?? ''], () =>
    callApi(`/crm/stats?${qs.toString()}`, { responseSchema: crmStats }),
  )
}

export function useTeamStats(range: CrmStatsQuery) {
  return useCrmQuery(['team-stats', range.from, range.to], () =>
    callApi(`/crm/team-stats?from=${range.from}&to=${range.to}`, { responseSchema: crmTeamStatsRow.array() }),
  )
}

function useCrmMutation<TInput, TOutput>(
  fn: (input: TInput) => Promise<TOutput>,
  success?: string | ((out: TOutput) => string),
  /**
   * 'all' (set-up changes, rare): every CRM read on screen is asked for again.
   * 'leads' (notes, calls, a new lead -- many a day): only the lead reads; the
   * pipelines, labels and settings are marked out of date, not refetched.
   */
  refresh: 'all' | 'leads' = 'all',
) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: (out) => {
      if (success) toast.success(typeof success === 'function' ? success(out) : success)
      if (refresh === 'leads') refreshLeadReads(qc)
      else void refreshCrm(qc)
    },
    onError: (e: Error) => toast.error(e.message),
  })
}

export function useAddLead() {
  return useCrmMutation(
    (input: CreateLeadRequest) =>
      callApi('/crm/leads', {
        method: 'POST',
        body: createLeadRequest.parse(input),
        responseSchema: createLeadResponse,
      }),
    (r) => (r.created ? 'Lead added' : 'We already had this number — opening that lead'),
    'leads',
  )
}

/**
 * One mutation for every field on a lead. Stage moves, the hot flag and the
 * next follow-up all go through the same PATCH, so the server stays the only
 * place that decides what a stage change timestamps.
 */
export function useUpdateLead(success?: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateLeadRequest }) =>
      callApi(`/crm/leads/${id}`, {
        method: 'PATCH',
        body: updateLeadRequest.parse(patch),
        responseSchema: noContent,
      }),
    // The card and the drawer show the change at once; what the browser cannot
    // work out itself (a new owner's name) comes with the lists' refresh.
    onMutate: ({ id, patch }) => applyLeadPatch(qc, [id], rowPatchFrom(patch)),
    onError: (e: Error, _v, snap) => {
      rollbackLeadPatch(qc, snap)
      toast.error(e.message)
    },
    onSuccess: () => {
      if (success) toast.success(success)
    },
    onSettled: (_d, e, { id, patch }, snap) =>
      settleLeads(qc, [id], { lists: !!e || listsNeedRefresh(patch, snap?.before) }),
  })
}

/**
 * Bulk edit. The response carries what every lead looked like before, and the
 * success toast offers to put it back — the undo the desk kept asking for.
 */
export function useBulkPatch() {
  const qc = useQueryClient()
  const undo = useMutation({
    mutationFn: (input: BulkUndoRequest) =>
      callApi('/crm/leads/bulk/undo', { method: 'POST', body: input, responseSchema: bulkUndoResponse }),
    onSuccess: (r) => {
      toast.success(`Restored ${r.restored} lead${r.restored === 1 ? '' : 's'}`)
      void refreshCrm(qc)
    },
    onError: (e: Error) => toast.error(e.message),
  })
  return useMutation({
    mutationFn: (input: BulkLeadPatch) =>
      callApi('/crm/leads/bulk', { method: 'POST', body: input, responseSchema: bulkPatchResponse }),
    // Ticked cards dragged together land together, before the server answers.
    onMutate: ({ ids, patch }) => applyLeadPatch(qc, ids, bulkRowPatch(patch)),
    onSuccess: (r) => {
      toast.success(`Updated ${r.updated} lead${r.updated === 1 ? '' : 's'}`, {
        action: r.previous.length
          ? { label: 'Undo', onClick: () => undo.mutate({ previous: r.previous }) }
          : undefined,
        duration: 8000,
      })
    },
    onError: (e: Error, _v, snap) => {
      rollbackLeadPatch(qc, snap)
      toast.error(e.message)
    },
    // Many leads at once is rare: everything is asked for again.
    onSettled: () => void refreshCrm(qc),
  })
}

/**
 * Delete archived leads for good, with every copy of their details. No undo,
 * so the callers ask first and the toast says what was removed.
 */
export function useEraseLeads() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (ids: string[]) =>
      callApi('/crm/leads/erase', { method: 'POST', body: { ids }, responseSchema: eraseLeadsResponse }),
    onSuccess: (r) => {
      toast.success(`Deleted ${r.erased} lead${r.erased === 1 ? '' : 's'} permanently`)
      void refreshCrm(qc)
    },
    onError: (e: Error) => toast.error(e.message),
  })
}

export function useMerge() {
  return useCrmMutation(
    (input: MergeLeadsRequest) =>
      callApi('/crm/leads/merge', { method: 'POST', body: input, responseSchema: mergeLeadsResponse }),
    (r) => `Merged ${r.merged} duplicate${r.merged === 1 ? '' : 's'}`,
  )
}

export function useUnmerge() {
  return useCrmMutation(
    (survivorId: string) =>
      callApi('/crm/leads/unmerge', {
        method: 'POST',
        body: { survivor_id: survivorId },
        responseSchema: unmergeLeadsResponse,
      }),
    (r) => `Restored ${r.restored} lead${r.restored === 1 ? '' : 's'}`,
  )
}

/**
 * The two non-merge answers to a duplicate group. `keep_separate` records that
 * these really are different people so the pair stops being offered; `archive`
 * drops the duplicates without folding their notes into the survivor.
 */
/**
 * Install the 7 default automation rules. The migration that defined them only
 * seeded companies that existed at the time, so an older studio needs this.
 */
export function useSeedWorkflows() {
  return useCrmMutation<void, SeedWorkflowsResponse>(
    () => callApi('/crm/workflows/seed', { method: 'POST', responseSchema: seedWorkflowsResponse }),
    (r) => (r.seeded ? `Added ${r.seeded} automation${r.seeded === 1 ? '' : 's'}` : 'You already have all 7'),
  )
}

export function useResolveDuplicates() {
  return useCrmMutation(
    (input: ResolveDuplicateRequest) =>
      callApi('/crm/duplicates/resolve', { method: 'POST', body: input, responseSchema: resolveDuplicateResponse }),
    (r) => `Resolved ${r.resolved} duplicate${r.resolved === 1 ? '' : 's'}`,
  )
}

export function useCreateTemplate() {
  return useCrmMutation(
    (input: CreateTemplateRequest) =>
      callApi('/crm/templates', { method: 'POST', body: input, responseSchema: crmTemplate }),
    'Template saved',
  )
}

/**
 * Starter templates for a studio that has none. Additive: re-running adds only
 * what is missing, so an edited template is never overwritten.
 */
export function useSeedTemplates() {
  return useCrmMutation(
    () => callApi('/crm/templates/seed', { method: 'POST', responseSchema: z.object({ added: z.number() }) }),
    'Starter templates added',
  )
}

export function useUpdateTemplate() {
  return useCrmMutation(
    ({ id, patch }: { id: string; patch: UpdateTemplateRequest }) =>
      callApi(`/crm/templates/${id}`, { method: 'PATCH', body: patch, responseSchema: crmTemplate }),
    'Template updated',
  )
}

export function useDeleteTemplate() {
  return useCrmMutation(
    (id: string) => callApi(`/crm/templates/${id}`, { method: 'DELETE', responseSchema: noContent }),
    'Template deleted',
  )
}

/** Renders a template for a lead, records the contact, returns the link to open. */
export function useSendTemplate() {
  return useCrmMutation(({ leadId, ...body }: SendTemplateRequest & { leadId: string }) =>
    callApi(`/crm/leads/${leadId}/send-template`, {
      method: 'POST',
      body,
      responseSchema: sendTemplateResponse,
    }),
  )
}

export function useImportPreview() {
  return useMutation({
    mutationFn: (csv: string) =>
      callApi('/crm/imports/preview', { method: 'POST', body: { csv }, responseSchema: csvImportPreviewResponse, timeoutMs: SLOW_TIMEOUT_MS }),
    onError: (e: Error) => toast.error(e.message),
  })
}

export function useImportCommit() {
  return useCrmMutation(
    (input: CsvImportCommitRequest) =>
      callApi('/crm/imports/commit', { method: 'POST', body: input, responseSchema: csvImportCommitResponse, timeoutMs: SLOW_TIMEOUT_MS }),
    (r) => `Imported ${r.created}${r.skipped ? `, skipped ${r.skipped} known` : ''}`,
  )
}

export function useAddToRota() {
  return useCrmMutation(
    (input: CreateDistributionRequest) =>
      callApi('/crm/distribution', { method: 'POST', body: input, responseSchema: idResponse }),
    'Added to the rota',
  )
}

export function useUpdateDistribution() {
  return useCrmMutation(
    ({ id, patch }: { id: string; patch: UpdateDistributionRequest }) =>
      callApi(`/crm/distribution/${id}`, { method: 'PATCH', body: patch, responseSchema: noContent }),
    'Rota updated',
  )
}

export function useRemoveFromRota() {
  return useCrmMutation(
    (id: string) => callApi(`/crm/distribution/${id}`, { method: 'DELETE', responseSchema: noContent }),
    'Removed from the rota',
  )
}

// ── saved views ───────────────────────────────────────────────
export function useSavedViews() {
  return useCrmQuery(['views'], () => callApi('/crm/views', { responseSchema: savedView.array() }), 60_000)
}

export function useSaveView() {
  return useCrmMutation(
    (input: CreateSavedViewRequest) =>
      callApi('/crm/views', { method: 'POST', body: input, responseSchema: savedView }),
    'View saved',
  )
}

export function useUpdateView() {
  return useCrmMutation(
    ({ id, patch }: { id: string; patch: UpdateSavedViewRequest }) =>
      callApi(`/crm/views/${id}`, { method: 'PATCH', body: patch, responseSchema: noContent }),
    'View updated',
  )
}

export function useDeleteView() {
  return useCrmMutation((id: string) => callApi(`/crm/views/${id}`, { method: 'DELETE', responseSchema: noContent }))
}

// ── settings ──────────────────────────────────────────────────
export function useCrmSettings() {
  return useCrmQuery(['settings'], () => callApi('/crm/settings', { responseSchema: crmSettings }), 60_000)
}

export function useUpdateCrmSettings() {
  return useCrmMutation(
    (input: UpdateCrmSettingsRequest) =>
      callApi('/crm/settings', { method: 'PATCH', body: input, responseSchema: crmSettings }),
    'CRM settings saved',
  )
}

// ── tags ──────────────────────────────────────────────────────
export function useTags() {
  return useCrmQuery(['tags'], () => callApi('/crm/tags', { responseSchema: crmTag.array() }), 60_000)
}

export function useCreateTag() {
  return useCrmMutation(
    (input: CreateTagRequest) => callApi('/crm/tags', { method: 'POST', body: input, responseSchema: crmTag }),
    (t) => `Label “${t.name}” added to your list`,
  )
}

export function useUpdateTag() {
  return useCrmMutation(
    ({ id, patch }: { id: string; patch: UpdateTagRequest }) =>
      callApi(`/crm/tags/${id}`, { method: 'PATCH', body: patch, responseSchema: noContent }),
    'Tag saved',
  )
}

export function useDeleteTag() {
  return useCrmMutation((id: string) => callApi(`/crm/tags/${id}`, { method: 'DELETE', responseSchema: noContent }), 'Tag deleted')
}

/** The drawer sends the whole set it wants, so add and remove are one call. */
export function useSetLeadTags() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, tag_ids }: { id: string; tag_ids: string[] }) =>
      callApi(`/crm/leads/${id}/tags`, { method: 'PUT', body: { tag_ids }, responseSchema: noContent }),
    onMutate: ({ id, tag_ids }) => {
      const tags = tagsFor(tag_ids, qc.getQueryData<CrmTag[]>(['crm', 'tags']))
      return applyLeadPatch(qc, [id], tags ? { tags } : {})
    },
    onError: (e: Error, _v, snap) => {
      rollbackLeadPatch(qc, snap)
      toast.error(e.message)
    },
    onSettled: (_d, _e, { id }) => {
      settleLeads(qc, [id], { lists: false })
      // A label's count of leads moves with it.
      void qc.invalidateQueries({ queryKey: ['crm', 'tags'] })
    },
  })
}

/**
 * Put a label on (or take it off) many leads at once, with Undo.
 *
 * Undo touches only the leads this call changed: a lead that already carried
 * the label keeps it when a bulk add is undone, and one that never had it is
 * not given it when a bulk removal is undone.
 */
export function useBulkLabel() {
  const qc = useQueryClient()
  const call = (ids: string[], tag_id: string, attach: boolean) =>
    callApi('/crm/leads/tags', {
      method: 'POST',
      body: { ids, tag_id, attach },
      responseSchema: z.object({ changed: z.number() }),
    })
  return useMutation({
    mutationFn: async (input: { ids: string[]; tagId: string; tagName: string; attach: boolean }) => {
      await call(input.ids, input.tagId, input.attach)
      return input
    },
    onSuccess: (v) => {
      const n = v.ids.length
      toast.success(`${v.attach ? 'Added' : 'Removed'} “${v.tagName}” ${v.attach ? 'to' : 'from'} ${n} lead${n === 1 ? '' : 's'}`, {
        action: {
          label: 'Undo',
          onClick: () =>
            void call(v.ids, v.tagId, !v.attach).then(
              () => void refreshCrm(qc),
              (e: Error) => toast.error(e.message),
            ),
        },
        duration: 8000,
      })
      void refreshCrm(qc)
    },
    onError: (e: Error) => toast.error(e.message),
  })
}

// ── cadences ──────────────────────────────────────────────────
export function useCadences() {
  return useCrmQuery(['cadences'], () => callApi('/crm/cadences', { responseSchema: cadence.array() }), 60_000)
}

// ── lead → project ────────────────────────────────────────────
export function useConvertLead() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ leadId, ...body }: ConvertLeadRequest & { leadId: string }) =>
      callApi(`/crm/leads/${leadId}/convert`, {
        method: 'POST',
        body: convertLeadRequest.parse(body),
        responseSchema: convertLeadResponse,
      }),
    onSuccess: () => {
      toast.success('Project created')
      void refreshCrm(qc)
      void qc.invalidateQueries({ queryKey: ['projects'] })
      void qc.invalidateQueries({ queryKey: ['clients'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })
}

// ── pipelines & stages ────────────────────────────────────────
export function usePipelines() {
  return useCrmQuery(['pipelines'], () => callApi('/crm/pipelines', { responseSchema: pipeline.array() }), 60_000)
}

export function useCreatePipeline() {
  return useCrmMutation(
    (input: CreatePipelineRequest) => callApi('/crm/pipelines', { method: 'POST', body: input, responseSchema: pipeline }),
    'Pipeline created',
  )
}

export function useUpdatePipeline() {
  return useCrmMutation(
    ({ id, patch }: { id: string; patch: UpdatePipelineRequest }) =>
      callApi(`/crm/pipelines/${id}`, { method: 'PATCH', body: patch, responseSchema: noContent }),
    'Pipeline updated',
  )
}

export function useDeletePipeline() {
  return useCrmMutation(
    (id: string) => callApi(`/crm/pipelines/${id}`, { method: 'DELETE', responseSchema: noContent }),
    'Pipeline deleted',
  )
}

export function useCreateStage() {
  return useCrmMutation(
    ({ pipelineId, ...body }: CreateStageRequest & { pipelineId: string }) =>
      callApi(`/crm/pipelines/${pipelineId}/stages`, { method: 'POST', body, responseSchema: pipeline }),
    'Stage added',
  )
}

export function useUpdateStage() {
  return useCrmMutation(
    ({ id, patch }: { id: string; patch: UpdateStageRequest }) =>
      callApi(`/crm/stages/${id}`, { method: 'PATCH', body: patch, responseSchema: noContent }),
    'Stage updated',
  )
}

export function useReorderStages() {
  return useCrmMutation(({ pipelineId, stage_ids }: { pipelineId: string; stage_ids: string[] }) =>
    callApi(`/crm/pipelines/${pipelineId}/stages/reorder`, { method: 'POST', body: { stage_ids }, responseSchema: noContent }),
  )
}

export function useDeleteStage() {
  return useCrmMutation(
    (id: string) => callApi(`/crm/stages/${id}`, { method: 'DELETE', responseSchema: noContent }),
    'Stage removed',
  )
}

/**
 * The one way a deal moves between stages. The server enforces the stage's
 * WIP limit and required fields, and a lost stage needs a reason; its 422
 * message is written for the person and is shown as-is.
 */
export function useMoveStage() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ leadId, stage_id, lost_reason, lost_competitor }: MoveStageRequest & { leadId: string; stageName?: string }) =>
      callApi(`/crm/leads/${leadId}/stage`, {
        method: 'POST',
        body: { stage_id, lost_reason, lost_competitor },
        responseSchema: moveStageResponse,
      }),
    // The card lands in its new column the moment it is dropped.
    onMutate: ({ leadId, stage_id, stageName }) =>
      applyLeadPatch(qc, [leadId], { stage_id, ...(stageName !== undefined ? { stage_name: stageName } : {}) }),
    onError: (e: Error, v, snap) => {
      rollbackLeadPatch(qc, snap)
      toast.error(e.message)
      settleLeads(qc, [v.leadId], { lists: true })
    },
    onSuccess: async (r, v, snap) => {
      // The stage's kind decides the status (open / won / lost); the server says which.
      await applyLeadPatch(qc, [v.leadId], { status: r.status, stage_id: r.stage_id })
      settleLeads(qc, [v.leadId], { lists: changesMembership({ status: r.status }, snap?.before) })
    },
  })
}

// ── lost reasons ──────────────────────────────────────────────
export function useLostReasons() {
  return useCrmQuery(['lost-reasons'], () => callApi('/crm/lost-reasons', { responseSchema: lostReason.array() }), 300_000)
}

export function useCreateLostReason() {
  return useCrmMutation(
    (input: CreateLostReasonRequest) => callApi('/crm/lost-reasons', { method: 'POST', body: input, responseSchema: lostReason }),
    'Reason added',
  )
}

export function useUpdateLostReason() {
  return useCrmMutation(({ id, patch }: { id: string; patch: UpdateLostReasonRequest }) =>
    callApi(`/crm/lost-reasons/${id}`, { method: 'PATCH', body: patch, responseSchema: noContent }),
  )
}

export function useDeleteLostReason() {
  return useCrmMutation(
    (id: string) => callApi(`/crm/lost-reasons/${id}`, { method: 'DELETE', responseSchema: noContent }),
    'Reason removed',
  )
}

// ── contacts & companies ──────────────────────────────────────
export function useContacts(opts: { q?: string; includeArchived?: boolean; companyId?: string } = {}) {
  const params = new URLSearchParams()
  if (opts.q) params.set('q', opts.q)
  if (opts.includeArchived) params.set('include_archived', '1')
  if (opts.companyId) params.set('crm_company_id', opts.companyId)
  const qs = params.toString()
  return useCrmQuery(['contacts', qs], () => callApi(`/crm/contacts${qs ? `?${qs}` : ''}`, { responseSchema: crmContact.array() }), 30_000)
}

export function useCrmCompanies(includeArchived = false) {
  return useCrmQuery(
    ['companies', includeArchived ? 'all' : 'active'],
    () => callApi(`/crm/companies${includeArchived ? '?include_archived=1' : ''}`, { responseSchema: crmCompany.array() }),
    30_000,
  )
}

// ── forecast ──────────────────────────────────────────────────
export function useForecast(range: CrmStatsQuery) {
  return useCrmQuery(['forecast', range.from, range.to], () =>
    callApi(`/crm/forecast?from=${range.from}&to=${range.to}`, { responseSchema: crmForecast }),
  )
}

// ── activities ────────────────────────────────────────────────
export function useActivities(
  opts: {
    leadId?: string
    contactId?: string
    type?: string
    assignedTo?: string
    openTasks?: boolean
    mine?: boolean
    dueBefore?: string
    /** Leave out archived leads. */
    live?: boolean
    limit?: number
  } = {},
) {
  const params = new URLSearchParams()
  if (opts.leadId) params.set('lead_id', opts.leadId)
  if (opts.contactId) params.set('contact_id', opts.contactId)
  if (opts.type) params.set('type', opts.type)
  if (opts.assignedTo) params.set('assigned_to', opts.assignedTo)
  if (opts.openTasks) params.set('open_tasks', '1')
  if (opts.mine) params.set('mine', '1')
  if (opts.dueBefore) params.set('due_before', opts.dueBefore)
  if (opts.live) params.set('live', '1')
  if (opts.limit) params.set('limit', String(opts.limit))
  const qs = params.toString()
  return useCrmQuery(['activities', qs], () => callApi(`/crm/activities${qs ? `?${qs}` : ''}`, { responseSchema: crmActivity.array() }))
}

/**
 * How many open follow-ups are late in the board's scope (the Leads header's
 * "N late"): counted on the server, so Leads never downloads the whole board
 * for one number. Under ['crm', 'activities'], so a follow-up saved, moved or
 * done refreshes it with the board.
 */
export function useLateFollowUps(scope: 'mine' | 'all') {
  return useCrmQuery(['activities', 'late', scope], () =>
    callApi(`/crm/activities/late${scope === 'mine' ? '?mine=1' : ''}`, { responseSchema: followUpsLate }),
  )
}

/** The deal's stage trail and activities, newest first, a page at a time. */
export function useTimeline(leadId: string) {
  const { session } = useAuth()
  return useInfiniteQuery({
    queryKey: ['crm', 'timeline', leadId],
    queryFn: ({ pageParam }) =>
      callApi(`/crm/leads/${leadId}/timeline?limit=40${pageParam ? `&before=${encodeURIComponent(pageParam)}` : ''}`, {
        responseSchema: timelineResponse,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    enabled: !!session && !!leadId,
  })
}

export function useLogActivity() {
  return useCrmMutation(
    (input: CreateActivityRequest) => callApi('/crm/activities', { method: 'POST', body: input, responseSchema: crmActivity }),
    (a) => (a.type === 'task' ? 'Task added' : 'Logged'),
    'leads',
  )
}

export function useUpdateActivity() {
  return useCrmMutation(({ id, patch }: { id: string; patch: UpdateActivityRequest }) =>
    callApi(`/crm/activities/${id}`, { method: 'PATCH', body: patch, responseSchema: noContent }),
    undefined,
    'leads',
  )
}

export function useDeleteActivity() {
  return useCrmMutation((id: string) => callApi(`/crm/activities/${id}`, { method: 'DELETE', responseSchema: noContent }), 'Removed', 'leads')
}

/** Rings the agent then the lead when Twilio is connected; otherwise logs a manual call and hands back tel:. */
export function usePlaceCall() {
  return useCrmMutation((input: PlaceCallRequest) =>
    callApi('/crm/activities/call', { method: 'POST', body: input, responseSchema: placeCallResponse }),
    undefined,
    'leads',
  )
}

export function useScheduleMeeting() {
  return useCrmMutation(
    (input: ScheduleMeetingRequest) =>
      callApi('/crm/activities/meeting', { method: 'POST', body: input, responseSchema: scheduleMeetingResponse }),
    'Meeting scheduled',
    'leads',
  )
}

export function useEmailSync() {
  return useCrmMutation(
    (sinceDays: number) =>
      callApi('/crm/activities/email/sync', { method: 'POST', body: { since_days: sinceDays }, responseSchema: emailSyncResponse, timeoutMs: SLOW_TIMEOUT_MS }),
    (r) =>
      r.status === 'ok'
        ? `Synced ${r.imported} new message${r.imported === 1 ? '' : 's'}${r.unmatched ? ` · ${r.unmatched} unmatched` : ''}`
        : (r.message ?? 'Mailbox sync is not configured.'),
  )
}

export function useIntegrations() {
  return useCrmQuery(['integrations'], () => callApi('/crm/integrations', { responseSchema: crmIntegration.array() }), 60_000)
}

export function useUpdateIntegration() {
  return useCrmMutation(
    ({ provider, patch }: { provider: string; patch: UpdateIntegrationRequest }) =>
      callApi(`/crm/integrations/${provider}`, { method: 'PUT', body: patch, responseSchema: noContent }),
    'Integration updated',
  )
}

// ── workflows ─────────────────────────────────────────────────
export function useWorkflows() {
  return useCrmQuery(['workflows'], () => callApi('/crm/workflows', { responseSchema: workflow.array() }), 60_000)
}

export function useCreateWorkflow() {
  return useCrmMutation(
    (input: CreateWorkflowRequest) =>
      callApi('/crm/workflows', { method: 'POST', body: createWorkflowRequest.parse(input), responseSchema: workflow }),
    'Workflow saved',
  )
}

export function useUpdateWorkflow() {
  return useCrmMutation(
    ({ id, patch }: { id: string; patch: UpdateWorkflowRequest }) =>
      callApi(`/crm/workflows/${id}`, { method: 'PATCH', body: patch, responseSchema: noContent }),
    'Workflow updated',
  )
}

export function useDeleteWorkflow() {
  return useCrmMutation(
    (id: string) => callApi(`/crm/workflows/${id}`, { method: 'DELETE', responseSchema: noContent }),
    'Workflow deleted',
  )
}

export function useWorkflowEnrollments(workflowId: string) {
  return useCrmQuery(['workflow-enrollments', workflowId], () =>
    callApi(`/crm/workflows/${workflowId}/enrollments`, { responseSchema: workflowEnrollment.array() }),
  )
}

export function useLeadEnrollments(leadId: string) {
  return useCrmQuery(['lead-enrollments', leadId], () =>
    callApi(`/crm/leads/${leadId}/enrollments`, { responseSchema: workflowEnrollment.array() }),
  )
}

export function useEnrollWorkflow() {
  return useCrmMutation(
    ({ workflowId, lead_ids }: { workflowId: string; lead_ids: string[] }) =>
      callApi(`/crm/workflows/${workflowId}/enroll`, { method: 'POST', body: { lead_ids }, responseSchema: enrollWorkflowResponse }),
    (r) => (r.enrolled === 0 ? 'Already enrolled' : `Enrolled ${r.enrolled} deal${r.enrolled === 1 ? '' : 's'}`),
  )
}

export function useExitEnrollment() {
  return useCrmMutation(
    (id: string) => callApi(`/crm/enrollments/${id}/exit`, { method: 'POST', body: {}, responseSchema: noContent }),
    'Stopped',
  )
}

/** What workflows queued to send, and what became of it. */
export function useCrmOutbox() {
  return useCrmQuery(['outbox'], () => callApi('/crm/outbox', { responseSchema: outboxRow.array() }), 30_000)
}

// ── scoring ───────────────────────────────────────────────────
export function useScoringRules() {
  return useCrmQuery(['scoring-rules'], () => callApi('/crm/scoring-rules', { responseSchema: scoringRule.array() }), 60_000)
}

export function useCreateScoringRule() {
  return useCrmMutation(
    (input: CreateScoringRuleRequest) => callApi('/crm/scoring-rules', { method: 'POST', body: input, responseSchema: scoringRule }),
    'Rule added',
  )
}

export function useUpdateScoringRule() {
  return useCrmMutation(({ id, patch }: { id: string; patch: UpdateScoringRuleRequest }) =>
    callApi(`/crm/scoring-rules/${id}`, { method: 'PATCH', body: patch, responseSchema: noContent }),
  )
}

export function useDeleteScoringRule() {
  return useCrmMutation(
    (id: string) => callApi(`/crm/scoring-rules/${id}`, { method: 'DELETE', responseSchema: noContent }),
    'Rule removed',
  )
}

export function useRecomputeScores() {
  return useCrmMutation(
    (_: void) => callApi('/crm/scoring/recompute', { method: 'POST', body: {}, responseSchema: recomputeScoresResponse }),
    (r) => `Rescored ${r.rescored} deal${r.rescored === 1 ? '' : 's'}`,
  )
}

// ── quotes ──────────────────────────────────────────────────
export function useQuotes(leadId?: string) {
  const qs = leadId ? `?lead_id=${encodeURIComponent(leadId)}` : ''
  return useCrmQuery(['quotes', leadId ?? 'all'], () =>
    callApi(`/crm/quotes${qs}`, { responseSchema: crmQuote.array() }),
  )
}

export function useCreateQuote() {
  return useCrmMutation(
    (input: CreateQuoteRequest) =>
      callApi('/crm/quotes', {
        method: 'POST',
        body: createQuoteRequest.parse(input),
        responseSchema: crmQuote,
      }),
    (q) => `Quote ${q.quote_number} created`,
  )
}

export function useUpdateQuote() {
  return useCrmMutation(
    ({ id, patch }: { id: string; patch: UpdateQuoteRequest }) =>
      callApi(`/crm/quotes/${id}`, {
        method: 'PATCH',
        body: updateQuoteRequest.parse(patch),
        responseSchema: crmQuote,
      }),
    (q) => `Quote ${q.quote_number} updated`,
  )
}

export function useSendQuote() {
  return useCrmMutation(({ id, ...body }: { id: string; channel: 'none' | 'whatsapp' | 'email'; ttl_hours?: number }) =>
    callApi(`/crm/quotes/${id}/send`, { method: 'POST', body, responseSchema: sendQuoteResponse }),
  )
}

/** Record an answer the client gave off the link — by phone, in person. */
export function useSetQuoteOutcome() {
  return useCrmMutation(
    ({ id, ...body }: SetQuoteOutcomeRequest & { id: string }) =>
      callApi(`/crm/quotes/${id}/outcome`, { method: 'POST', body, responseSchema: crmQuoteStatusResponse }),
    (r) => (r.status === 'sent' ? 'Quote reopened' : `Quote marked ${r.status}`),
  )
}

/** A sent, expired or declined quote copied into a new draft with the next number (0286). */
export function useReviseQuote() {
  return useCrmMutation(
    (id: string) => callApi(`/crm/quotes/${id}/revise`, { method: 'POST', responseSchema: crmQuote }),
    (q) => `Draft ${q.quote_number} made from it — change it and send it`,
  )
}

/** Booked by mistake: the lead goes back to the first open stage; the project stays (0286). */
export function useUnbookLead() {
  const qc = useQueryClient()
  return useCrmMutation(
    (leadId: string) => callApi(`/crm/leads/${leadId}/unbook`, { method: 'POST', responseSchema: noContent }).then((r) => {
      void qc.invalidateQueries({ queryKey: ['projects'] })
      return r
    }),
    'Booking undone — the lead is open again',
  )
}

/** Pairs set aside as "not duplicates" (0286). */
export function useDismissedDuplicates(enabled: boolean) {
  return useCrmQuery(
    ['duplicates', 'dismissed'],
    () => callApi('/crm/duplicates/dismissed', { responseSchema: duplicateDismissal.array() }),
    15_000,
    enabled,
  )
}

export function useUndoDismissal() {
  return useCrmMutation(
    (body: { lead_a: string; lead_b: string }) =>
      callApi('/crm/duplicates/dismissed/undo', { method: 'POST', body, responseSchema: noContent }),
    'They show as possible duplicates again',
  )
}

export function useDeleteQuote() {
  return useCrmMutation(
    (id: string) => callApi(`/crm/quotes/${id}`, { method: 'DELETE', responseSchema: noContent }),
    'Quote deleted',
  )
}

// ── per-person preferences ──────────────────────────────────
export function useCrmPrefs() {
  return useCrmQuery(['prefs'], () => callApi('/crm/prefs', { responseSchema: crmUserPrefs }), 60_000)
}

export function useUpdateCrmPrefs() {
  return useCrmMutation(
    (input: UpdateCrmUserPrefsRequest) =>
      callApi('/crm/prefs', { method: 'PUT', body: input, responseSchema: crmUserPrefs }),
    'Preferences saved',
  )
}
