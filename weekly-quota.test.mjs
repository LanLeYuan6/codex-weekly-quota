// Run from the directory containing weekly-quota/ with node --test weekly-quota.test.mjs.
// Mock data only. The desktop tool and shell adapter are simulated below.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decide } from './weekly-quota/scripts/plan.mjs'

const T = 1800000000
const END = T + 172800
const w = (left, reset = END, duration = 10080) => ({
  usedPercent: 100 - left, windowDurationMins: duration, resetsAt: reset
})
const short = (left, reset = T + 14400) => w(left, reset, 300)
const raw = (primary, secondary = null, extra = {}) => ({
  rateLimitsByLimitId: {codex: {limitId: 'codex', primary, secondary, ...extra}}
})
const snapshot = (left = 62, reset = END) => raw(w(left, reset))
const even = {reserve: 20, pace: 'even', minutes: 240}
const start = (patch = {reserve: 20}, usage = snapshot()) =>
  decide({event: 'start', patch, usage}, T)
const check = (s, offset, usage = snapshot(), patch = {}, attempt = 1) =>
  decide({event: 'check', state: s.state, usage, patch, attempt}, T + offset)
const pair = x => [x.action, x.reason]

test('查询只报告本周余额，不隐式创建任务预算', () => {
  const result = decide({event: 'report', usage: snapshot(73)}, T)
  assert.deepEqual(pair(result), ['report', 'snapshot'])
  assert.deepEqual(result.usage.week, {left: 73, resetAt: END})
  assert.equal(result.state, undefined)
})
test('主窗口和次窗口顺序可互换，周与 5 小时各自独立', () => {
  for (const usage of [raw(short(9), w(82)), raw(w(82), short(9))]) {
    const result = start({reserve: 40}, usage)
    assert.equal(result.usage.short.left, 9)
    assert.equal(result.usage.week.left, 82)
    assert.equal(result.budget.total, 40)
  }
})
test('优先 Codex 专属字段，兼容旧格式，拒绝其他额度桶', () => {
  const old = {rateLimits: {primary: w(74)}}
  assert.equal(start({}, old).usage.week.left, 74)
  assert.equal(start({cap: 10}, {...old, ...snapshot(36)}).state.startLeft, 36)
  for (const usage of [{rateLimits:{primary:w(80),limitId:'codex_review'}},
                       {rateLimitsByLimitId:{other:{primary:w(80)}}}]) {
    assert.equal(start({cap: 10}, usage).action, 'retry')
  }
})
test('0% 已用是有效读数，达到或超过 100% 已用不会启动', () => {
  assert.equal(start({reserve: 0}, snapshot(100)).budget.available, 98)
  for (const n of [0,-1]) {
    const r = start({reserve: 0}, snapshot(n))
    assert.equal(r.usage.week.left, 0)
    assert.equal(r.action, 'pause')
  }
})
test('空值、冲突窗口、过期时间、毫秒误用均只允许重试一次', () => {
  for (const usage of [null, {}, raw(null), raw(short(63)), raw(w(50),w(50)),
    raw({...w(20),usedPercent:null}), raw({...w(20),usedPercent:'20'}),
    raw({...w(20),windowDurationMins:null}), raw({...w(20),resetsAt:null}),
    raw(w(20,T)), raw(w(20,END*1000)), raw(w(20),short(50,T-1))]) {
    const req = {event:'start', patch:even, usage}
    assert.equal(decide(req, T).action, 'retry')
    assert.deepEqual(pair(decide({...req,attempt:2}, T)), ['pause','usage_unavailable'])
    assert.equal(decide({event:'report',usage,attempt:2}, T).action, 'report')
  }
})
test('服务已限制普通用量时，即使周余额为正也不继续工作', () => {
  for (const usage of [{...snapshot(),ordinaryUsageAllowed:false},
    raw(w(88),null,{spendControlReached:true}), raw(w(88),null,{rateLimitReachedType:'other'})]) {
    assert.deepEqual(pair(start({reserve:5}, usage)), ['pause','service_limit'])
  }
})
test('确认稿中的四个时间点，等待 1440 秒，恢复后缩小批次', () => {
  const s = start(even)
  assert.equal(s.budget.total, 40)
  assert.equal(s.batch, 'small')
  const r = check(s, 3600, snapshot(48))
  assert.deepEqual(pair(r), ['rest', 'ahead_of_pace'])
  assert.equal(r.waitSeconds, 1440)
  assert.equal(r.wakeAt, T+5040)
  assert.equal(r.budget.target, 10)
  const c = check(r, 5040, snapshot(48))
  assert.deepEqual([c.action,c.batch], ['work','small'])
  const p = check(c, 9000, snapshot(22))
  assert.deepEqual(pair(p), ['pause', 'budget_reached'])
  assert.equal(p.budget.available, 0)
})
test('未指定均匀分配就不按时等待，均匀模式滞后可增加批次', () => {
  assert.equal(check(start(), 3600, snapshot(48)).batch,'normal')
  assert.equal(check(start(even), 3600, snapshot(61)).batch,'larger')
  assert.equal(check(start(), 110, snapshot(23)).batch,'small')
})
test('周总额、余额比例、账号保留线严格区分，收尾余量只扣一次', () => {
  const c = start({reserve:20,cap:10})
  assert.deepEqual([c.budget.total, c.budget.stopLeft],[8,54])
  assert.equal(check(c,10,snapshot(54)).action,'pause')
  const f = start({share:25},snapshot(60))
  assert.equal(f.budget.total,13)
  assert.equal(check(f,300,snapshot(53)).budget.available,6)
  assert.equal(start({share:25,reserve:55,cap:10},snapshot(60)).budget.total,3)
})
test('2 个百分点的临界值、零上限与明确调整余量', () => {
  for (const patch of [{reserve:60},{reserve:75},{share:0},{cap:2},{cap:0}]) {
    assert.deepEqual(pair(start(patch)),['pause','no_headroom'])
  }
  assert.equal(start({cap:2,buffer:1}).budget.available,1)
  assert.equal(start({cap:1,buffer:0}).budget.total,1)
})
test('不猜测未指定的预算，非法参数及拼写错误均暂停', () => {
  assert.equal(start({pace:'even'}).reason,'clarify_budget')
  for (const patch of [{reserve:-1},{share:110},{cap:'5'},{reserve:25,buffer:null},
    {reserve:10,until:END,minutes:20},{reserve:20,renew:'yes'},{reserve:20,pace:'auto'},
    {reserve:20,minutes:0},{resrve:40,cap:50}]) {
    assert.equal(start(patch).reason,'invalid_policy')
  }
})
test('不把并发下降退回预算，读数反弹也不重复发放', () => {
  const other = check(start({cap:20}),15,snapshot(56))
  const refund = check(other,20,snapshot(58))
  assert.equal(refund.state.spent,6)
  const after = check(refund,25,snapshot(55))
  assert.equal(after.state.spent,9)
  assert.equal(after.budget.available,9)
})
test('同周续做使用旧起点，调整保留线后及时停止，明确放宽后可继续', () => {
  const old = check(start({reserve:25,cap:20}), 150, snapshot(55))
  const restored = JSON.parse(JSON.stringify(old))
  const revised = check(restored, 200,snapshot(54),{reserve:53})
  assert.equal(revised.action,'pause')
  assert.equal(revised.state.spent,8)
  assert.equal(revised.state.startLeft,62)
  const reopened = check(revised,210,snapshot(54),{reserve:20})
  assert.equal(reopened.budget.available,10)
  assert.equal(reopened.state.policy.cap,20)
})
test('防止重复启动、记录丢失或错误时间导致重新发预算', () => {
  const one = start()
  assert.equal(decide({event:'start',state:one.state,patch:even,usage:snapshot()},T).reason,'already_started')
  for (const state of [null,{}, {...one.state,spent:-1},{...one.state,seen:T+100}]) {
    assert.equal(check({state},1).reason,'restore_checkpoint')
  }
})
test('新保留线高于实际余额时分别报告计划和实测值', () => {
  const a = start({reserve:28,share:25,pace:'even',minutes:240},snapshot(64))
  const b = check(a,3600,snapshot(57))
  assert.equal(b.waitSeconds,3600)
  const c = check(b,7200,snapshot(57),{reserve:56})
  assert.deepEqual([c.action,c.budget.stopLeft,c.usage.week.left],['pause',58,57])
  const d = check(c,7500,snapshot(56))
  assert.deepEqual([d.budget.available,d.budget.stopLeft,d.usage.week.left],[0,58,56])
})
test('5 小时额度用完即休息，恢复时周起点与累计消耗不变', () => {
  const a = start({cap:25},raw(short(10),w(70)))
  const b = check(a,600,raw(short(0),w(65)))
  assert.deepEqual([b.reason,b.waitSeconds],['short_reset',13800])
  const c = check(b,14401,raw(short(100,T+32000),w(61)))
  assert.equal(c.state.startLeft,70)
  assert.equal(c.budget.available,14)
  assert.equal(c.newWeek,false)
  assert.equal(c.action,'work')
  assert.equal(check(c,14402,raw(short(3,T+32000),w(61))).batch,'small')
})
test('短限恢复晚于截止时间，不等过期，不违反周预算', () => {
  assert.equal(start({reserve:30,minutes:90},raw(w(72),short(0))).reason,'short_limit')
  assert.equal(check(start({cap:10}),20,raw(w(54),short(0))).reason,'budget_reached')
})
test('重新检查不推迟截止时刻，时限到达记录最新周消耗', () => {
  const s = check(start(even), 360, snapshot(58))
  const end = check(s,14400,snapshot(35))
  assert.deepEqual(pair(end),['pause','deadline'])
  assert.equal(end.state.spent,27)
  assert.equal(end.budget.endAt, T+14400)
  const change = check(s,430,snapshot(57),{minutes:null,until:T+435})
  assert.equal(check(change,435,snapshot(57)).reason,'deadline')
})
test('完成即停止，检查失败或还有余量都不会额外等待', () => {
  const state = start(even).state
  for (const usage of [snapshot(62),snapshot(1),null]) {
    const result = decide({event:'done',state,usage}, T+120)
    assert.deepEqual(pair(result),['done','verified'])
    assert.equal(result.waitSeconds,undefined)
  }
})
test('重置时刻小幅抖动不重开一周，提前大幅改变不擅自沿用', () => {
  const s = start({cap:12,renew:true})
  const r = check(s,60,snapshot(58,END+1))
  assert.equal(r.state.spent,4)
  assert.equal(r.state.resetAt,END)
  assert.equal(check(r,90,snapshot(100,END+6000)).action,'retry')
  assert.deepEqual(pair(check(r,100,snapshot(100,END+6000),{},2)),['pause','reset_unconfirmed'])
  assert.equal(check(r,172800,snapshot(99,END+1),{},2).reason,'reset_unconfirmed')
})
test('默认跨周停止，即使新的一周显示 100% 也不自行启动', () => {
  const a = start({reserve:20})
  const r = check(a,172802,snapshot(100,END+604800))
  assert.deepEqual(pair(r),['pause','week_ended'])
  assert.equal(r.state,undefined)
})
test('明确获准按周续做，须等新读数，并保留最初总时限', () => {
  const a = start({share:25,renew:true,minutes:3000},snapshot(80))
  const b = check(a,90,snapshot(62))
  assert.deepEqual([b.action,b.reason,b.wakeAt],['rest','weekly_reset',END])
  assert.equal(check(b,172802,snapshot(62),{},2).action,'pause')
  const c = check(b,172802,snapshot(96,END+604800))
  assert.deepEqual([c.newWeek,c.state.spent,c.budget.total,c.state.origin],[true,0,22,T])
  assert.equal(c.budget.endAt,T+180000)
  assert.equal(check(c,180000,snapshot(92,END+604800)).reason,'deadline')
})
test('跨周授权不能延长总时限或允许一次超额', () => {
  const s = start({...even,renew:true})
  assert.deepEqual(pair(check(s,20,snapshot(21))),['pause','budget_reached'])
  assert.equal(check(s,172801,snapshot(100,END+604800)).reason,'deadline')
})
test('仅授权下一周时，自动续做仅生效一次，错过下周不会顺延', () => {
  const s = start({reserve:25,renew:'once'})
  const week2 = check(s,172802,snapshot(88,END+604800))
  assert.equal(week2.action,'work')
  assert.equal(week2.state.policy.renew,false)
  const week3 = snapshot(98,END+2*604800)
  assert.equal(check(week2,172802+604800,week3).reason,'week_ended')
  assert.equal(check(s,172802+604800,week3).reason,'renewal_expired')
})
test('脚本命令行从标准输入读取数据，不回显账号或无关数据，非法输入停下', () => {
  const path = fileURLToPath(new URL('./weekly-quota/scripts/plan.mjs',import.meta.url))
  const cli = input => spawnSync(process.execPath,[path],{input,encoding:'utf8'})
  const now = Math.floor(Date.now()/1000)
  const usage = {...snapshot(74,now+86400),accountId:'simulated-private-id'}
  const run = cli(JSON.stringify({event:'start',usage,patch:{cap:20}}))
  assert.equal(run.status,0)
  assert.equal(JSON.parse(run.stdout).budget.available,18)
  assert.ok(!run.stdout.includes('simulated-private-id'))
  const broken = cli('%%%')
  assert.equal(JSON.parse(broken.stdout).action,'pause')
  assert.notEqual(broken.status,0)
})

// Exercise the exact documented JS with local mocks, without access to a real host.
const reference = readFileSync(new URL('./weekly-quota/references/desktop.md',import.meta.url),'utf8')
const bridge = reference.split('```js\n')[1].split('\n```')[0]
function mockDesktop() {
  const memory = new Map()
  const inputs = []
  let reads = 0
  return async (event, patch, replies, now = T) => {
    const code = bridge.replace('const event = "intake"','const event = '+JSON.stringify(event))
      .replace(/^const patch = .*$/m, 'const patch = '+JSON.stringify(patch))
    let result
    const tools = {
      mcp__codex_app__get_usage_limits: async () => {
        reads++
        const response = replies.shift()
        if (!response) throw Error('offline')
        return response
      },
      exec_command: async ({cmd}) => {
        const req = JSON.parse(cmd.split('\n')[1])
        inputs.push(req)
        return {exit_code:0,output:JSON.stringify(decide(req,now))}
      }
    }
    await runInNewContext('(async () => {\n'+code+'\n})()',{
      tools, load:k=>memory.get(k), store:(k,v)=>memory.set(k,v), text:r=>{result=r}
    },{timeout:2000})
    return {result,reads,inputs,memory}
  }
}
const structured = d => ({structuredContent:d})
const plain = d => ({content:[{type:'text',text:JSON.stringify(d)}]})
test('桌面调用兼容两种响应格式，过滤身份与积分字段，结束时清理会话', async () => {
  const call = mockDesktop()
  const rawData = {...snapshot(),accountId:'dummy',rateLimitResetCredits:{id:'unused'}}
  rawData.rateLimitsByLimitId.codex.credits = {balance:888}
  const a = await call('start',even,[plain(rawData)])
  assert.deepEqual(a.inputs[0].usage,snapshot())
  const b = await call('check',{},[structured(snapshot(48))],T+3600)
  assert.equal(b.result.waitSeconds,1440)
  assert.equal(b.result.state.startLeft,62)
  const c = await call('done',{},[plain(snapshot(48))],T+3601)
  assert.equal(c.result.action,'done')
  assert.equal(c.memory.get('weekly-quota:task1'),null)
})
test('桌面读取首次失败重试成功，连续失败只重试一次且保留旧状态', async () => {
  const call = mockDesktop()
  const a = await call('start',even,[{isError:true},plain(snapshot())])
  assert.equal(a.reads,2)
  assert.equal(a.result.action,'work')
  const b = await call('check',{},[null,plain(raw(null))],T+90)
  assert.equal(b.reads,4)
  assert.equal(b.result.action,'pause')
  assert.equal(b.memory.get('weekly-quota:task1').startLeft,62)
  const c = await call('check',{},[plain(snapshot(60))],T+2000)
  assert.equal(c.result.state.spent,2)
})
test('多组预算组合都只在有剩余预算时继续，时间计划不越过终点', () => {
  for (const left of [0,1,15,40,80,100]) {
    for (const reserve of [0,20,50,100]) {
      for (const cap of [2,10,100]) {
        for (const share of [10,25,100]) {
          const s = start({reserve,cap,share,pace:'even',minutes:60},snapshot(left))
          const total = Math.max(0, Math.min(left-reserve,cap,left*share/100)-2)
          assert.equal(s.budget.total,total)
          for (const delta of [0,1,4,12,100]) {
            const r = check(s,900,snapshot(Math.max(left-delta,0)))
            assert.equal(r.budget.available,Math.max(0,total-delta))
            if (r.action === 'work') assert.ok(total > delta && delta <= total/4)
            if (r.action === 'rest') assert.ok(r.wakeAt > T+900 && r.wakeAt < T+3600)
            if (total <= delta) assert.equal(r.action,'pause')
          }
        }
      }
    }
  }
})
test('自动开工检查先询问，不提前发放预算，用户回答后重新读取', async () => {
  const call = mockDesktop()
  const a = await call('intake',{},[plain(snapshot(62))])
  assert.equal(a.result.action,'ask')
  assert.ok(a.result.question.title.includes('62%'))
  assert.equal(a.result.question.options.length,4)
  assert.equal(a.result.state,undefined)
  assert.equal(a.memory.size,0)
  const b = await call('start',{reserve:30},[plain(snapshot(57))],T+3600)
  assert.equal(b.result.action,'work')
  assert.equal(b.result.state.origin,T+3600)
  assert.equal(b.result.budget.available,25)
  const c = await call('intake',{},[plain(snapshot(57))],T+3610)
  assert.equal(c.result.reason,'already_started')
  assert.equal(c.memory.get('weekly-quota:task1').startLeft,57)
})
test('已给预算不再提问，低余额与部分时限不套用预设', () => {
  const run = (left,patch={}) => decide({event:'intake',patch,usage:snapshot(left)},T)
  assert.equal(run(62,{reserve:25}).action,'work')
  for (const r of [run(3),run(32),run(67,{minutes:30}),run(50,{pace:'even'})]) {
    assert.equal(r.action,'ask')
    assert.equal(r.question.options,undefined)
  }
})
test('无可用读数仍可询问，受限任务不得以 100% 启动',async ()=>{
  const call = mockDesktop()
  const a = await call('intake',{},[null,null])
  assert.equal(a.reads,2)
  assert.equal(a.result.action,'ask')
  assert.equal(a.result.usage,null)
  assert.equal(a.result.question.options,undefined)
  const b = await call('start',{reserve:15},[null,null])
  assert.equal(b.result.action,'pause')
  assert.equal(b.memory.size,0)
})

function temporaryHome(t) {
  const home = mkdtempSync(join(tmpdir(),'weekly-quota-'))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  const cmd = op => spawnSync(process.execPath,[fileURLToPath(new URL('./setup.mjs',import.meta.url)),op],
    {encoding:'utf8',env:{...process.env,CODEX_HOME:home}}).status
  return {home,cmd,guide:join(home,'AGENTS.md')}
}
test('自动规则可重复启用，关闭后完整保留原有指令和技能',t=>{
  const {home,cmd,guide}=temporaryHome(t)
  const before = '# Existing\r\n人工约定不变'
  writeFileSync(guide,before)
  assert.equal(cmd('enable'),1)
  assert.equal(cmd('install'),0)
  assert.equal(cmd('install'),1)
  assert.equal(cmd('enable'),0)
  assert.equal(cmd('enable'),0)
  assert.equal(readFileSync(guide,'utf8').split('weekly-quota:start').length,2)
  assert.equal(cmd('disable'),0)
  assert.equal(cmd('disable'),0)
  assert.equal(readFileSync(guide,'utf8'),before)
  assert.ok(existsSync(join(home,'skills','weekly-quota','SKILL.md')))
})
test('遇到全局覆盖规则或已编辑的自定义段落时不改写',t=>{
  const {home,cmd,guide}=temporaryHome(t)
  assert.equal(cmd('install'),0)
  const override=join(home,'AGENTS.override.md')
  writeFileSync(override,'override')
  assert.equal(cmd('enable'),1)
  assert.equal(existsSync(guide),false)
  rmSync(override)
  assert.equal(cmd('enable'),0)
  assert.equal(cmd('disable'),0)
  assert.equal(existsSync(guide),false)
  const customized='<!-- weekly-quota:start -->\ncustom rule'
  writeFileSync(guide,customized)
  assert.equal(cmd('enable'),1)
  assert.equal(cmd('disable'),1)
  assert.equal(readFileSync(guide,'utf8'),customized)
})
