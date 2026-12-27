#!/usr/bin/env node
// Reads a sanitized Codex quota checkpoint on stdin. No network, timers or files.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const WEEK = 10080
const SHORT = 300
const SKEW = 120 // epoch times can drift by a few seconds between readings
const round = n => Math.round(n * 1e8) / 1e8
const pct = n => Number.isFinite(n) && n >= 0 && n <= 100
const timestamp = n => Number.isSafeInteger(n) && n > 0 && n < 1e11
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x)
const owns = (x, k) => Object.prototype.hasOwnProperty.call(x, k)
const pause = (reason, fields = {}) => ({ action: 'pause', reason, ...fields })

// Prefer the Codex bucket. Never treat a model-specific or review limit as the week.
function readUsage(raw, now) {
  if (!object(raw)) return null
  const map = raw.rateLimitsByLimitId
  const bucket = map == null ? raw.rateLimits : map.codex ??
    (raw.rateLimits?.limitId === 'codex' ? raw.rateLimits : null)
  if (!object(bucket) || (bucket.limitId != null && bucket.limitId !== 'codex')) return null
  const windows = new Map()
  for (const w of [bucket.primary, bucket.secondary]) {
    if (w == null) continue
    const minutes = w.windowDurationMins
    if (!Number.isSafeInteger(minutes) || minutes <= 0) return null
    if (![WEEK, SHORT].includes(minutes)) continue
    if (windows.has(minutes) || !Number.isFinite(w.usedPercent) || w.usedPercent < 0 ||
        !timestamp(w.resetsAt) || w.resetsAt <= now || w.resetsAt > now + minutes * 60 + SKEW) return null
    windows.set(minutes, {
      left: round(Math.max(0, 100 - w.usedPercent)), resetAt: w.resetsAt
    })
  }
  if (!windows.has(WEEK)) return null
  return {
    week: windows.get(WEEK),
    short: windows.get(SHORT) ?? null,
    blocked: raw.ordinaryUsageAllowed === false || bucket.spendControlReached === true ||
      bucket.rateLimitReachedType != null
  }
}

// minutes is measured from the original start. An absolute until also survives rollover.
const rangeFields = ['reserve', 'cap', 'share', 'buffer']
const configFields = [...rangeFields, 'pace', 'minutes', 'until', 'renew']
const hasBudget = p => ['reserve', 'cap', 'share'].some(k => owns(p, k))
function validPolicy(p) {
  return object(p) && Object.keys(p).every(k => configFields.includes(k)) &&
    rangeFields.every(k => !owns(p, k) || pct(p[k])) && pct(p.buffer) &&
    ['fast', 'even'].includes(p.pace) && [false, true, 'once'].includes(p.renew) &&
    (!owns(p, 'minutes') || (Number.isFinite(p.minutes) && p.minutes > 0 &&
      Number.isSafeInteger(p.minutes * 60))) &&
    (!owns(p, 'until') || timestamp(p.until)) && !(owns(p, 'minutes') && owns(p, 'until'))
}

function validState(s, now) {
  return object(s) && s.version === 1 && validPolicy(s.policy) && hasBudget(s.policy) &&
    [s.origin, s.start, s.seen, s.resetAt].every(timestamp) &&
    s.origin <= s.start && s.start <= s.seen && s.seen <= now && s.seen < s.resetAt &&
    s.resetAt - s.start <= WEEK * 60 + SKEW && pct(s.startLeft) && pct(s.lastLeft) &&
    Number.isFinite(s.spent) && s.spent >= Math.max(0, round(s.startLeft - s.lastLeft))
}

function setPolicy(previous, patch) {
  if (!object(patch)) return null
  const policy = { buffer: 2, pace: 'fast', renew: false, ...previous }
  for (const [k, v] of Object.entries(patch)) {
    if (!configFields.includes(k)) return null
    if (v === null && ['reserve', 'cap', 'share', 'minutes', 'until'].includes(k)) delete policy[k]
    else policy[k] = v
  }
  return validPolicy(policy) ? policy : null
}

function advance(old, policy, week, now, newWeek) {
  if (!old || newWeek) {
    return {
      version: 1, origin: old?.origin ?? now, start: now, seen: now, resetAt: week.resetAt,
      startLeft: week.left, lastLeft: week.left, spent: 0, policy
    }
  }
  // Count all observed declines, including concurrent activity. No refunds on jitter.
  return { ...old, seen: now, lastLeft: week.left, policy,
    spent: round(old.spent + Math.max(0, old.lastLeft - week.left)) }
}

function budgetFor(s, until) {
  const p = s.policy
  const limit = Math.min(s.startLeft - (p.reserve ?? 0), p.cap ?? 100,
    s.startLeft * (p.share ?? 100) / 100)
  const total = round(Math.max(0, limit - p.buffer))
  // Preserve the planned stop line after it has been crossed. A rebound raises
  // that line because it must not restore previously consumed task budget.
  const line = round(Math.max(s.startLeft, s.lastLeft + s.spent) - limit + p.buffer)
  const available = round(Math.max(0, Math.min(total - s.spent, s.lastLeft - line)))
  return {
    total, available, stopLeft: line <= 100 ? line : null,
    endAt: Math.min(s.resetAt, until)
  }
}

// No budget is selected by the planner. Only offer presets that fit the reading.
function intake(usage, policy) {
  const left = usage?.week.left
  const reset = usage && new Date(usage.week.resetAt * 1000).toLocaleString('zh-CN',
    { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZoneName: 'short' })
  const lead = usage ? '账号本周剩余 ' + left + '%，预计 ' + reset + ' 重置。' :
    '暂时无法读取可靠的周额度，受限任务会等待读数恢复。'
  const question = {
    title: lead + '这次持续任务想预留多少周额度，或最多用掉多少？可以指定时间和节奏，也可以说“本次不限额”。'
  }
  if (usage && !usage.blocked && left > 30 + policy.buffer && policy.pace === 'fast' &&
      !policy.minutes && !policy.until && !policy.renew && policy.buffer === 2) {
    question.options = [
      '至少保留周总额的 30%，尽快完成',
      '至少保留周总额的 30%，均匀用到本周重置',
      '本任务最多用周总额的 10%，尽快完成',
      '本次不额外限制'
    ]
  }
  return { action: 'ask', reason: 'choose_budget', usage, question }
}

/** All times are Unix seconds. The injectable clock is for offline tests only. */
export function decide(request, now = Math.floor(Date.now() / 1000)) {
  if (!object(request) || !timestamp(now)) return pause('invalid_request')
  const { event, state: old, patch = {}, attempt = 1 } = request
  const usage = readUsage(request.usage, now)
  if (event === 'done') return { action: 'done', reason: 'verified', usage }
  if (!['intake','report','start','check'].includes(event)) return pause('invalid_event')
  if ((event === 'start' || event === 'intake') && old != null) return pause('already_started')
  if (event === 'check' && !validState(old, now)) return pause('restore_checkpoint')
  const policy = setPolicy(old?.policy, patch)
  if (!policy) return pause('invalid_policy')
  if (event === 'intake' && !hasBudget(policy)) {
    if (!usage && attempt === 1) return { action: 'retry', reason: 'usage_unavailable' }
    return intake(usage, policy)
  }
  if (event !== 'report' && !hasBudget(policy)) return pause('clarify_budget', { usage })

  const missing = reason => attempt === 1 ? { action: 'retry', reason } :
    event === 'report' ? { action: 'report', reason, usage: null } : pause(reason)
  if (!usage) return missing('usage_unavailable')
  const { week, short, blocked } = usage
  if (event === 'report') return { action: 'report', reason: 'snapshot', usage }
  const origin = old?.origin ?? now
  const until = policy.until ?? (policy.minutes ? origin + policy.minutes * 60 : Infinity)
  const newWeek = !!old && now >= old.resetAt
  if (newWeek && now >= until) return pause('deadline', { usage })
  if (newWeek && !policy.renew) return pause('week_ended', { usage })
  if (old && (newWeek ? week.resetAt <= old.resetAt + SKEW :
                       Math.abs(week.resetAt - old.resetAt) > SKEW)) {
    return missing('reset_unconfirmed')
  }

  if (newWeek && policy.renew === 'once') {
    if (now >= old.resetAt + WEEK * 60) return pause('renewal_expired', { usage })
    policy.renew = false
  }
  const state = advance(old, policy, week, now, newWeek)
  const budget = budgetFor(state, until)
  const info = { usage, state, budget, newWeek }
  const stop = reason => pause(reason, info)
  const rest = (reason, wakeAt) => ({
    action: 'rest', reason, wakeAt, waitSeconds: wakeAt - now, ...info
  })
  const canRenew = policy.renew && until > state.resetAt
  const nextWeekOrStop = reason => canRenew ? rest('weekly_reset', state.resetAt) : stop(reason)
  if (now >= until) return stop('deadline')
  if (budget.total === 0) return stop('no_headroom')
  if (budget.available === 0) return nextWeekOrStop('budget_reached')
  if (short?.left === 0) {
    if (short.resetAt < budget.endAt) return rest('short_reset', short.resetAt)
    return nextWeekOrStop('short_limit')
  }
  if (blocked) return stop('service_limit')

  // Charge against the original timeline, including after a wake or policy edit.
  const work = (batch, reason) => ({ action: 'work', batch, reason, ...info })
  const near = budget.available <= Math.max(2, budget.total / 10) || short?.left <= 5
  if (policy.pace === 'even') {
    const span = budget.endAt - state.start
    budget.target = round(budget.total * (now - state.start) / span)
    const due = state.start + Math.ceil(round(state.spent * span / budget.total))
    if (due > now) {
      if (due >= budget.endAt) return nextWeekOrStop('no_time_for_batch')
      return rest('ahead_of_pace', due)
    }
    if (near || budget.target <= state.spent) return work('small', 'paced')
    if (budget.target - state.spent >= Math.min(1, budget.total / 10)) return work('larger', 'behind_pace')
  }
  return near ? work('small', 'near_limit') : work('normal', 'on_track')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const input = JSON.parse(readFileSync(0, 'utf8'))
    console.log(JSON.stringify(decide(input)))
  } catch {
    console.log(JSON.stringify(pause('invalid_input')))
    process.exitCode = 1
  }
}
