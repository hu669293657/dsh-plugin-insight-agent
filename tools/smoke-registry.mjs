// 冒烟脚本：验证 SkillRegistry 能读取随插件打包的 skills/（不访问任何用户本地 Skill 目录）。
import { SkillRegistry } from '../lib/registry.js'
import { BUNDLED_SKILLS_DIR } from '../lib/bundled-skills.js'
import path from 'node:path'
import os from 'node:os'

const dataDir = process.argv[2] ?? path.join(os.tmpdir(), 'insight-smoke-data')
const registry = new SkillRegistry({ bundledDir: BUNDLED_SKILLS_DIR, dataDir })
await registry.init()
console.log(JSON.stringify(registry.summary(), null, 2))
for (const e of registry.all) {
  console.log(`\n== ${e.name} [${e.status}] enabled=${e.enabled} files=${e.files?.fileCount} scripts=${e.files?.scripts?.length} refs=${e.files?.references?.length} templates=${e.files?.templates?.length}`)
  console.log('   desc:', (e.declared?.description ?? '').slice(0, 90))
  console.log('   inferred.inputs:', (e.inferred?.inputTypes ?? []).map(t => t.type).join(','))
  console.log('   inferred.outputs:', (e.inferred?.outputs ?? []).map(o => o.name).join(','))
  console.log('   heavy:', e.inferred?.heavy?.value, '| linux:', e.inferred?.requiresLinux?.value, '| tools:', (e.inferred?.externalTools ?? []).join(','), '| risks:', (e.inferred?.riskFlags ?? []).map(r => r.flag).join(','))
  console.log('   related:', (e.inferred?.relatedSkills ?? []).map(r => `${r.name}:${r.relation}`).join(', '))
  console.log('   triggers:', (e.inferred?.triggers ?? []).map(t => t.text).join(' | '))
  console.log('   deps:', JSON.stringify(e.files?.pythonDeps ?? []))
  if (e.errors?.length) console.log('   errors:', e.errors)
}
console.log('\ninventory files:', path.join(dataDir, 'registry', 'skill_inventory.json'))
