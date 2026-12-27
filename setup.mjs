#!/usr/bin/env node
// Local installer. No network access, no config.toml changes, no background jobs.
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync, cpSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const source = fileURLToPath(new URL('./weekly-quota/', import.meta.url))
const home = resolve(process.env.CODEX_HOME || join(homedir(), '.codex'))
const target = join(home, 'skills', 'weekly-quota')
const guide = join(home, 'AGENTS.md')
const override = join(home, 'AGENTS.override.md')
const first = '<!-- weekly-quota:start -->'
const last = '<!-- weekly-quota:end -->'
const rule = [
  first,
  '## 持续任务的周额度',
  '',
  '当宿主明确启用 Persistent mode，或用户明确要求启动持续任务时，每项新任务或现有任务首次切入该模式，在实际工作前读取并使用 $weekly-quota。即使用户没有提及额度也要执行。先查周余额与重置时间，未指定使用要求时主动询问一次并等用户答复。已说明预算或明确不限额时按要求执行。同一任务的补充、进度查询和恢复不重复询问。普通模式、单纯讨论持续模式、维护技能和子任务不自动触发。仅有持续模式的说明、工具可用或任务很长都不表示已开启。',
  last
].join('\n') + '\n'

function readFile(path) {
  const stat = lstatSync(path, {throwIfNoEntry:false})
  if (!stat) return ''
  if (!stat.isFile() || stat.nlink !== 1) throw Error('Expected a plain file at ' + path)
  return readFileSync(path,'utf8')
}

function install() {
  if (existsSync(target)) throw Error('Already installed. Keep the existing folder or back it up before installing.')
  mkdirSync(join(home,'skills'),{recursive:true})
  cpSync(source,target,{recursive:true,force:false,errorOnExist:true})
  console.log('Installed weekly-quota.')
}

function configure(enable) {
  if (enable && !existsSync(join(target,'SKILL.md'))) throw Error('Run node setup.mjs install first.')
  if (enable && readFile(override).trim()) throw Error('AGENTS.override.md is active. No files changed.')
  const before = readFile(guide)
  const parts = before.split(rule)
  const marked = before.includes(first) || before.includes(last)
  if (marked && (parts.length !== 2 || parts.join('').includes(first) || parts.join('').includes(last))) {
    throw Error('Existing weekly-quota rule was changed. Check AGENTS.md manually.')
  }
  if (enable === marked) {
    console.log('Already ' + (enable ? 'enabled.' : 'disabled.'))
    return
  }
  if (enable) {
    mkdirSync(home,{recursive:true})
    // Prepend a self-contained block so removal preserves the original bytes.
    writeFileSync(guide,rule+before,{flag:existsSync(guide)?'w':'wx'})
  } else {
    const after = parts.join('')
    if (after) writeFileSync(guide,after)
    else unlinkSync(guide)
  }
  console.log(enable ? 'Enabled automatic budget questions for new persistent tasks.' :
    'Removed the automatic rule. Manual invocation is still available.')
}

try {
  switch (process.argv[2]) {
    case 'install': install(); break
    case 'enable': configure(true); break
    case 'disable': configure(false); break
    default: throw Error('Usage: node setup.mjs install | enable | disable')
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
