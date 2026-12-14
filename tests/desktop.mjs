import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, readFile, rm,copyFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'

const temp = await mkdtemp(join(tmpdir(), 'lightsearch-test-'))
const data = join(temp,'示例')
await mkdir(data)
await mkdir(join(data,'src'))
await writeFile(join(data,'运行日志.txt'),'服务已启动\n正在读取本地配置\nERROR 无法加载配置文件\n正在重试…\n连接成功\n\n\n\n\n\n\n收到请求\nError 请求超时\n请稍后重试\n')
await writeFile(join(data,'src','main.ts'),'function run() {\n  console.error("无法加载配置文件")\n}\n')
await writeFile(join(data,'更新记录.md'),'## 更新记录\n修复搜索框中的 Error 提示\n')
await writeFile(join(data,'large.log'),'aaaaaaaa\n'.repeat(8000))
await copyFile('examples/订单.xlsx',join(data,'订单.xlsx'))
await copyFile('examples/客户.csv',join(data,'客户.csv'))
const app = spawn(resolve('src-tauri/target/release/lightsearch.exe'),process.argv.slice(2),{
  stdio:'inherit',env:{...process.env,LIGHTSEARCH_TEST_DIR:temp,
    WEBVIEW2_USER_DATA_FOLDER:join(process.env.LOCALAPPDATA,'com.lightsearch.smoke')},timeout:680000
})
console.log('Test pid',app.pid,temp)
try {
  await new Promise((res,rej)=>app.once('exit',res).once('error',rej))
  console.log(await readFile(join(temp,'events.txt'),'utf8'))
  console.log(await readFile(join(temp,'startup.log'),'utf8'))
  const message=await readFile(join(temp,'result.json'),'utf8')
  assert.equal(message,'ok')
  console.log('Desktop checks passed')
} finally {
  await sleep(2500)
  await rm(temp,{recursive:true,force:true}).catch(e=>console.warn(e.message))
}
