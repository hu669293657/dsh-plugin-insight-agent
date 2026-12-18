// 临时冒烟脚本：验证 DataInspector 对真实目录的只读识别
import { DataInspector } from '../lib/inspector.js'

const inspector = new DataInspector()
const paths = process.argv.slice(2)
const started = Date.now()
const result = await inspector.inspect(paths)
console.log(result.text)
console.log(`\n耗时 ${Date.now() - started} ms；识别到的数据形态: ${result.kinds.join(', ')}`)
