// 插件内置 Skill 的唯一来源：随 npm 包一起发布的 skills/ 目录。
// 运行时不读取、不扫描用户的任何本地 Skill 目录。
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))

export const BUNDLED_SKILLS_SOURCE = 'bundled'
export const BUNDLED_SKILLS_DIR = path.resolve(HERE, '..', 'skills')
