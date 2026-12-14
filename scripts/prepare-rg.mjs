import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
const name = 'ripgrep-16.0.0-x86_64-pc-windows-msvc'
const binary = 'vendor/'+name+'/rg.exe'
const hash = buf => createHash('sha256').update(buf).digest('hex')
const valid = () => existsSync(binary) && hash(readFileSync(binary)) === 'a140ac0ec5346e6aa59e13bdb09f001237632bafcede54c13b885e08efcecf64'
if (!valid()) {
  const res = await fetch('https://github.com/BurntSushi/ripgrep/releases/download/16.0.0/'+name+'.zip')
  if (!res.ok) throw Error(res.statusText)
  const zip = Buffer.from(await res.arrayBuffer())
  if (hash(zip) !== 'f418ae83e63046a94a7b5f3a44bf3a169f66e689164856ecee02547131c73931') throw Error('ripgrep archive checksum mismatch')
  mkdirSync('vendor',{recursive:true})
  execFileSync('tar.exe',['-xf','-','-C','vendor'],{input:zip})
  if (!valid()) throw Error('ripgrep binary checksum mismatch')
}
console.log('ripgrep 16.0.0 verified')
