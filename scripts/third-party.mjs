// 生成 public/ThirdParty.txt。
// 列出随程序分发的 ripgrep、打包进界面的前端依赖、编译进主程序的 Rust 组件，以及各自的版权声明和许可证全文。
// 用法：npm run third-party
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = file => readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
const json = file => JSON.parse(read(file))
const cargoHome = process.env.CARGO_HOME || join(homedir(), '.cargo')
const cargo = existsSync(join(cargoHome, 'bin', 'cargo.exe')) ? join(cargoHome, 'bin', 'cargo.exe') : 'cargo'
const TARGET = 'x86_64-pc-windows-msvc'
const tree = args => execFileSync(cargo, ['tree', '--offline', '--manifest-path', 'src-tauri/Cargo.toml', '--target', TARGET, '--prefix', 'none', '--format', '{p}', ...args], { cwd: root, encoding: 'utf8' })
const parseTree = text => {
  const crates = new Map()
  for (const line of text.split('\n')) {
    const m = line.trim().match(/^(\S+) v(\S+?)(?: \(\*\))?(?: \((proc-macro)\))?$/)
    if (m && m[1] !== 'lightsearch') crates.set(m[1] + '-' + m[2], { name: m[1], version: m[2] })
  }
  return [...crates.values()].sort((a, b) => a.name.localeCompare(b.name))
}

// 实际编译进 Windows 主程序的 crate，不含其他平台的依赖和仅构建时使用的依赖
const bundled = parseTree(tree(['-e', 'normal']))
const registry = join(cargoHome, 'registry', 'src')
const registries = existsSync(registry) ? readdirSync(registry) : []
const crateDir = key => registries.map(r => join(registry, r, key)).find(existsSync)

function packageSection(toml) {
  const start = toml.indexOf('[package]')
  return start < 0 ? toml : toml.slice(start).split(/\n\[/)[0]
}
function crateMeta(dir) {
  const section = packageSection(read(join(dir, 'Cargo.toml')))
  const field = name => (section.match(new RegExp('^' + name + '\\s*=\\s*"([^"]*)"', 'm')) || [])[1] || ''
  const authors = (section.match(/^authors\s*=\s*\[([\s\S]*?)\]/m) || ['', ''])[1]
  return { license: field('license'), licenseFile: field('license-file'), repository: field('repository'), authors: [...authors.matchAll(/"([^"]*)"/g)].map(m => m[1]) }
}
function npmMeta(dir) {
  const pkg = json(join(dir, 'package.json'))
  const spdx = existsSync(join(dir, 'LICENSE.spdx')) ? read(join(dir, 'LICENSE.spdx')) : ''
  const copyright = (spdx.match(/^PackageCopyrightText:\s*(.+)$/m) || [])[1] || ''
  const homepage = (typeof pkg.homepage === 'string' ? pkg.homepage : pkg.repository?.url || pkg.repository || '').replace(/^git\+/, '').replace(/\.git$/, '').replace(/#.*$/, '')
  return { license: pkg.license || '', repository: homepage, authors: copyright ? ['Copyright ' + copyright] : [] }
}
// 许可证正文文件。SPDX 描述文件只用来取版权信息，不算正文。
const licenseNames = dir => readdirSync(dir, { withFileTypes: true }).filter(e => e.isFile() && /^(licen[cs]e|copying|copyright|unlicense)/i.test(e.name) && !/\.spdx$/i.test(e.name)).map(e => e.name).sort()

// 版权声明行与许可证正文分开。正文按空白和大小写归一后合并成一段，声明逐条列出。
const PLACEHOLDER = /\[yyyy\]|<year>|\byyyy\b|name of (the )?copyright owner/i
function isNotice(line) {
  const t = line.trim()
  if (!t || t.length > 300 || PLACEHOLDER.test(t)) return false
  if (!/^(copyright\b|©|\(c\)\s*(\d{4}|copyright\b))/i.test(t)) return false
  return /\d{4}|©|\(c\)/i.test(t)
}
const ID_BY_NAME = { MIT: 'MIT', APACHE: 'Apache-2.0', 'APACHE-2.0': 'Apache-2.0', BSD: 'BSD-3-Clause', ISC: 'ISC', UNLICENSE: 'Unlicense', 'MPL-2.0': 'MPL-2.0', ZLIB: 'Zlib', '0BSD': '0BSD', 'BSL-1.0': 'BSL-1.0', CC0: 'CC0-1.0', 'CC0-1.0': 'CC0-1.0', UNICODE: 'Unicode-3.0', 'UNICODE-3.0': 'Unicode-3.0' }
// 每项是 [判断函数, SPDX 标识]，判断对象是去掉换行差异后的全文。
// MIT、ISC 的开头与 Unicode、0BSD、BSL 等许可相近，所以同时要求各自的特征句。
const TEXT_IDS = [
  [t => /Apache License/i.test(t), 'Apache-2.0'],
  [t => /Mozilla Public License/i.test(t), 'MPL-2.0'],
  [t => /free and unencumbered software/i.test(t), 'Unlicense'],
  [t => /Unicode License/i.test(t), 'Unicode-3.0'],
  [t => /Boost Software License/i.test(t), 'BSL-1.0'],
  [t => /Zero-Clause BSD/i.test(t), '0BSD'],
  [t => /Redistribution and use in source and binary forms/i.test(t), 'BSD-3-Clause'],
  [t => /copy, modify, and\/or distribute this software for any purpose with or without fee/i.test(t) && /copyright notice and this permission notice appear in all copies/i.test(t), 'ISC'],
  [t => /Permission is hereby granted, free of charge/i.test(t) && /deal in the Software without restriction/i.test(t), 'MIT'],
  [t => /altered source versions must be plainly marked/i.test(t), 'Zlib'],
  [t => /Creative Commons Legal Code/i.test(t), 'CC0-1.0'],
  [t => /MIT licen[cs]e/i.test(t), 'MIT'],
  [t => /\bUnlicense\b/i.test(t), 'Unlicense'],
]
const ids = expr => (expr.match(/[A-Za-z0-9.\-+]+/g) || []).filter(id => !/^(OR|AND|WITH)$/.test(id))
function idsByFile(name, text, expr) {
  const key = (name.match(/^licen[cs]e[-._](.+)$/i) || [])[1]
  if (ID_BY_NAME[key?.toUpperCase()]) return [ID_BY_NAME[key.toUpperCase()]]
  const flat = text.replace(/\s+/g, ' ')
  const found = TEXT_IDS.filter(([test]) => test(flat)).map(([, id]) => id)
  return [...new Set(found.length ? found : ids(expr))]
}

const bodies = new Map()
const bodyKey = text => text.replace(/\s+/g, ' ').trim().toLowerCase()
function addSource(source) {
  source.notices = new Set()
  for (const name of source.files) {
    const text = read(join(source.dir, name))
    const lines = text.split('\n')
    const kept = []
    const fileNotices = []
    for (let i = 0; i < lines.length; i++) {
      if (!isNotice(lines[i])) { kept.push(lines[i].replace(/\s+$/, '')); continue }
      let notice = lines[i].trim().replace(/\s+/g, ' ')
      if (/^all rights reserved\.?$/i.test((lines[i + 1] || '').trim())) { notice += ' All rights reserved.'; i++ }
      source.notices.add(notice)
      fileNotices.push(notice)
    }
    const body = kept.join('\n').replace(/^\n+/, '').replace(/\n+$/, '')
    if (!body.trim()) continue
    const key = bodyKey(body)
    if (!bodies.has(key)) bodies.set(key, { ids: new Set(), text: body, notices: new Set(), users: new Set() })
    const entry = bodies.get(key)
    for (const id of idsByFile(name, text, source.license)) entry.ids.add(id)
    for (const n of fileNotices) entry.notices.add(n)
    entry.users.add(source.name + ' ' + source.version)
  }
  return source
}
// 包内没有许可证文件或声明时，版权信息取自上游仓库
const UPSTREAM_NOTICE = {
  'alloc-stdlib': 'Copyright (c) 2016 Dropbox, Inc. All rights reserved.',
  'webview2-com': 'Copyright (c) 2021 Bill Avery',
  'webview2-com-macros': 'Copyright (c) 2021 Bill Avery',
  'webview2-com-sys': 'Copyright (c) 2021 Bill Avery',
}
const bodyFor = id => [...bodies.values()].filter(b => b.ids.has(id)).sort((a, b) => b.users.size - a.users.size)[0]
function credit(source, notice) {
  source.notices.add(notice)
  for (const id of ids(source.license)) {
    const body = bodyFor(id)
    if (body) { body.notices.add(notice); body.users.add(source.name + ' ' + source.version) }
  }
}

const warnings = []
const lock = read(join(root, 'src-tauri/Cargo.lock'))
const lockVersion = name => (lock.match(new RegExp('name = "' + name + '"\\nversion = "([^"]+)"')) || [])[1] || ''

// 一、独立程序 ripgrep
const vendor = readdirSync(join(root, 'vendor')).find(d => /^ripgrep-/.test(d))
const rg = join(root, 'vendor', vendor, 'rg.exe')
const rgInfo = execFileSync(rg, ['--version'], { encoding: 'utf8' })
const rgVersion = (rgInfo.match(/^ripgrep (\S+)/) || [])[1] || ''
const pcre2 = (rgInfo.match(/PCRE2 (\S+) is available/) || [])[1] || ''
const ripgrep = addSource({ name: 'ripgrep', version: rgVersion, license: 'MIT OR Unlicense', repository: 'https://github.com/BurntSushi/ripgrep', dir: join(root, 'vendor', vendor), files: ['LICENSE-MIT', 'UNLICENSE'], authors: [] })

// 二、打包进界面的前端依赖
const pkg = json(join(root, 'package.json'))
const npmSources = Object.keys(pkg.dependencies).map(name => {
  const dir = join(root, 'node_modules', name)
  const meta = npmMeta(dir)
  return addSource({ name, version: json(join(dir, 'package.json')).version, license: meta.license, repository: meta.repository, dir, files: licenseNames(dir), authors: meta.authors })
})

// 三、编译进主程序的 Rust 组件
const crates = bundled.map(crate => {
  const dir = crateDir(crate.name + '-' + crate.version)
  if (!dir) throw Error('本地没有 ' + crate.name + ' ' + crate.version + ' 的源码，请先执行 cargo fetch')
  const meta = crateMeta(dir)
  const files = licenseNames(dir)
  if (meta.licenseFile && !files.includes(meta.licenseFile)) files.push(meta.licenseFile)
  const source = addSource({ ...crate, license: meta.license || (meta.licenseFile ? '见 ' + meta.licenseFile : ''), repository: 'https://crates.io/crates/' + crate.name + '/' + crate.version, dir, files, authors: meta.authors })
  source.missing = !files.length
  if (!source.notices.size && UPSTREAM_NOTICE[crate.name]) credit(source, UPSTREAM_NOTICE[crate.name])
  if (!source.notices.size) warnings.push(crate.name + ' ' + crate.version + ' 的许可证文件里没有版权声明，许可证为 ' + source.license + '，作者 ' + (meta.authors.join('、') || '未注明') + '，仓库 ' + meta.repository)
  return source
})
for (const s of npmSources) if (!s.notices.size && s.authors.length) credit(s, s.authors.join(' / '))

// 四、仅构建时使用的工具
const buildDeps = (read(join(root, 'src-tauri/Cargo.toml')).match(/\[build-dependencies\]([\s\S]*?)(?:\n\[|$)/) || ['', ''])[1]
const tools = [
  ...Object.keys(pkg.devDependencies).map(name => { const p = json(join(root, 'node_modules', name, 'package.json')); return { name, version: p.version, license: p.license } }),
  ...[...buildDeps.matchAll(/^([A-Za-z0-9_-]+)\s*=/gm)].map(m => m[1]).map(name => ({ name, version: lockVersion(name), license: crateMeta(crateDir(name + '-' + lockVersion(name))).license })),
]

// 五、许可证全文
const ordered = [...bodies.values()].sort((a, b) => b.users.size - a.users.size || [...a.ids].join().localeCompare([...b.ids].join()))
const section = title => '\n' + title + '\n' + '─'.repeat(title.length * 2) + '\n'
const line = (label, value) => '  ' + label + '　' + value + '\n'
const cn = expr => expr.replace(/ OR /g, ' 或 ')
const names = authors => authors.map(a => a.replace(/\s*<[^>]*>\s*$/, '').trim() || a).join('、')
const mpl = crates.filter(s => /MPL-2\.0/.test(s.license)).map(s => s.name)

let out = '轻搜 · LightSearch 第三方组件声明\n\n'
out += '本程序使用了下列开源组件，版权归各自作者所有。本文件由 scripts/third-party.mjs 根据实际依赖生成，请随程序一起分发。\n'
out += '本程序不包含 Microsoft WebView2 运行时和 .NET Framework，兼容窗口使用系统已安装的版本。\n'
out += '许可证全文见文末，各组件的版权声明列在对应许可证的开头。\n'

out += section('一、独立程序')
out += '\n' + ripgrep.name + ' ' + ripgrep.version + '\n'
out += line('用途', '文本搜索引擎，以未修改的官方发布版随程序分发')
out += line('版权', [...ripgrep.notices].join(' / '))
out += line('许可证', 'MIT 或 Unlicense 双许可，可任选其一')
out += line('主页', ripgrep.repository)
out += line('随附声明', read(join(root, 'vendor', vendor, 'COPYING')).trim().split('\n').join(' '))
if (pcre2) out += line('说明', '官方 Windows 构建内含 PCRE2 ' + pcre2 + '，版权归 University of Cambridge、Philip Hazel、Zoltan Herczeg 等。PCRE2 的 BSD 许可对仅通过 ripgrep 间接包含它的软件有豁免，轻搜不直接使用 PCRE2。')

out += section('二、前端组件（打包进界面脚本）')
for (const s of npmSources) {
  out += '\n' + s.name + ' ' + s.version + '\n'
  out += line('许可证', cn(s.license))
  out += line('版权', [...s.notices].join(' / ') || '未注明')
  if (s.repository) out += line('主页', s.repository)
}

out += section('三、Rust 组件（编译进主程序）')
out += '\n共 ' + crates.length + ' 个。格式为 名称 版本　许可证　主页，许可证文件里没有版权声明的另标作者。\n'
if (mpl.length) out += '其中 ' + mpl.join('、') + ' 采用 MPL-2.0，均未修改，源代码可从各自的 crates.io 页面下载。\n'
out += '\n'
for (const s of crates) out += s.name + ' ' + s.version + '　' + cn(s.license) + '　' + s.repository + (s.missing ? '　包内无许可证文件' : '') + (s.notices.size ? '' : '　作者 ' + (names(s.authors) || '未注明')) + '\n'

out += section('四、仅构建时使用的工具（不随程序分发）')
out += '\n'
for (const t of tools) out += t.name + ' ' + t.version + '　' + cn(t.license || '') + '\n'

out += section('五、许可证全文')
out += '\n每段正文取自组件自带的许可证文件，只把版权声明行移到了前面。\n'
ordered.forEach((b, i) => {
  out += '\n' + '═'.repeat(60) + '\n[' + (i + 1) + '] ' + ([...b.ids].join(' / ') || '许可证') + '　' + b.users.size + ' 个组件\n\n'
  out += '版权声明\n' + ([...b.notices].sort((x, y) => x.localeCompare(y, 'en')).map(n => '  ' + n + '\n').join('') || '  无\n')
  out += '\n正文\n' + b.text + '\n'
})

writeFileSync(join(root, 'public/ThirdParty.txt'), out)
console.log('ThirdParty.txt 已生成')
console.log('Rust 组件 ' + crates.length + ' 个，前端组件 ' + npmSources.length + ' 个，许可证正文 ' + ordered.length + ' 段')
console.log('许可证文件里没有版权声明的 Rust 组件 ' + warnings.length + ' 个，已在清单里标注作者')
for (const w of warnings) console.warn('注意　' + w)




