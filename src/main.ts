import './style.css'
import { invoke, Channel, isTauri } from '@tauri-apps/api/core'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { open } from '@tauri-apps/plugin-dialog'
import { createIcons, createElement, History, CircleHelp, Search, X, WholeWord, Regex, Folder, FolderOpen, SlidersHorizontal, ChevronDown, Files, ArrowDownAZ, Copy, FileText, Square, FileCode2, Table2 } from 'lucide'

createIcons({icons:{History,CircleHelp,Search,X,WholeWord,Regex,Folder,FolderOpen,SlidersHorizontal,ChevronDown,Files,ArrowDownAZ,Copy,FileText,Table2}})
const $ = (id:string) => document.getElementById(id)!
const input = (id:string) => $(id) as HTMLInputElement
const button = (id:string) => $(id) as HTMLButtonElement
const term = input('term'), root = input('root'), modal = $('modal') as HTMLDialogElement
const modes = ['sensitive','word','regex'] as const
const flags = ['hidden','ignored','gbk'] as const
const fields = ['include','exclude'] as const
const node = <T extends keyof HTMLElementTagNameMap>(tag:T, text = '') => {
  const el = document.createElement(tag)
  el.textContent = text
  return el
}
type Query = {root:string,term:string,include:string,exclude:string,table:boolean,column:string,sheet:string,header:number,exact:boolean} & Record<typeof modes[number] | typeof flags[number],boolean>
type Cell = {field:string,sheet:string,address:string,detail:[string,string][]}
type Row = {path:string,number:number,hit:boolean,parts:string[],cell?:Cell}
type Schema = {columns:string[],sheets:string[],files:number,partial:boolean,warning:string}
type Report = {limited:boolean,warning:string,skipped:boolean}
type Group = {path:string,rows:Row[],hits:number,el:HTMLButtonElement}
const native = isTauri()
let table=false
let recent: Query[] = []
let running = false, stopped = false, started = 0, total = 0, page = 0, sorted = false
let active: Group | undefined, last:Query | undefined
const groups = new Map<string, Group>()
const pressed = (id:string) => $(id).getAttribute('aria-pressed') === 'true'
const query = ():Query => ({
  table,column:input('column').value.trim(),sheet:input('sheet').value.trim(),header:input('headerRow').valueAsNumber||1,exact:input('exact').checked,
  term:term.value,root:root.value.trim().replace(/^"|"$/g,''),
  sensitive:pressed('sensitive'), word:pressed('word'), regex:pressed('regex'),
  include:input('include').value.trim(),exclude:input('exclude').value.trim(),
  hidden:input('hidden').checked,ignored:input('ignored').checked,gbk:input('gbk').checked
})
let timer:number
function toast(message:string) {
  $('toast').textContent = message
  $('toast').hidden = false
  clearTimeout(timer)
  timer = window.setTimeout(()=>$('toast').hidden = true,2400)
}
function update() {
  $('clear').hidden = !term.value
  const q = query()
  const n = [...fields,...flags].filter(id=>q[id]).length
  $('badge').hidden = !n
  $('badge').textContent = String(n)
  if (!last) {
    $('headline').textContent = q.root ? '输入关键词，按回车搜索' : table ? '选择一张表格或一个文件夹' : '从一个文件夹开始'
    $('hint').textContent = table ? '按列名查找 CSV 和 Excel 中的内容，留空则搜索所有字段' : '在本地文件中查找文字、代码或日志'
    $('choose').hidden = !!q.root
  } else if (!running) {
    $('status').textContent = JSON.stringify(last) !== JSON.stringify(q) ? '条件已修改，按回车重新搜索' : stopped ? '搜索已停止' : '搜索结束'
  }
}
function setFilters(show:boolean) {
  $('advanced').hidden = !show
  $('filters').setAttribute('aria-expanded',String(show))
}
function setRoot(path:string) {
  root.value = path
  root.scrollLeft = root.scrollWidth
  term.focus()
  update()
}
async function browse(file=false) {
  if(running) return
  try {
    const path = await open({directory:!file, multiple:false,title:file?'选择表格':'选择要搜索的文件夹',
      filters:file?[{name:'CSV 和 Excel',extensions:['xlsx','xls','xlsm','xlsb','csv','tsv']}]:undefined})
    if(path) setRoot(path)
  } catch(e) { toast(String(e)) }
}
$('browse').onclick = ()=>browse()
$('file').onclick = ()=>browse(true)
$('choose').onclick = ()=>browse(table)
function changeMode(value:boolean) {
  if(running) return
  if(!value && table && /\.(csv|xlsx?|xlsm|xlsb|tsv)$/i.test(root.value)) root.value=root.value.replace(/[^\\/]*$/,'')
  table=value
  for(const id of ['file','tableFields']) $(id).hidden=!table
  $('tableMode').setAttribute('aria-pressed',String(table))
  $('textMode').setAttribute('aria-pressed',String(!table))
  $('engine').textContent=table?'CSV · Excel':'ripgrep 16.0'
  root.placeholder=table?'选择 CSV、Excel 文件或文件夹':native?'选择文件夹，或将文件夹拖到这里':'选择文件夹，或粘贴文件夹路径'
  root.setAttribute('aria-label',table?'表格或文件夹':'搜索文件夹')
  term.placeholder=table?'输入要查找的单元格内容…':'输入要搜索的文字…'
  $('choose').replaceChildren(createElement(table?Table2:FolderOpen),table?'选择表格':'选择文件夹',node('kbd','Ctrl O'))
  $('results').hidden=$('notice').hidden=true
  $('empty').hidden=false
  $('status').textContent='就绪'
  last=undefined
  update()
}
$('textMode').onclick=()=>{if(table)changeMode(false)}
$('tableMode').onclick=()=>{if(!table)changeMode(true)}
$('form').oninput = update
$('clear').onclick = ()=>{term.value='';term.focus();update()}
$('filters').onclick = ()=>setFilters($('advanced').hidden)
$('reset').onclick = ()=>{
  flags.forEach(id=>input(id).checked=false)
  fields.forEach(id=>input(id).value='')
  update()
}
modes.forEach(id=>$(id).onclick=()=>{
  $(id).setAttribute('aria-pressed',String(!pressed(id)))
  term.focus()
  update()
})
if(isTauri()) {
  getCurrentWebview().onDragDropEvent(({payload})=>{
    $('drop').hidden = running || payload.type !== 'over' && payload.type !== 'enter'
    if(!running && payload.type === 'drop' && payload.paths[0]){
      if(/\.(xlsx?|xlsm|xlsb|csv|tsv)$/i.test(payload.paths[0])&&!table)changeMode(true)
      setRoot(payload.paths[0])
    }
  })
}
function restore(q:Query){
  changeMode(!!q.table)
  input('column').value=q.column || ''
  input('sheet').value=q.sheet || ''
  input('headerRow').value=String(q.header||1)
  input('exact').checked=!!q.exact
  setRoot(q.root)
}
if(recent.length) restore(recent[0])
else changeMode(false)

function modalView(title:string) {
  document.querySelector('.modalhead h2')!.textContent = title
  $('content').replaceChildren()
  modal.showModal()
  return $('content')
}
$('close').onclick = ()=>modal.close()
$('readFields').onclick=async()=>{
  if(!root.value.trim()){await browse(true);if(!root.value.trim())return}
  const box = modalView('选择字段')
  box.append(node('p','正在读取表头…'))
  const q=query()
  stopped=false
  busy(true)
  modal.onclose=()=>{if(running) void stop()}
  try{
    const schema=await invoke<Schema>('schema',{query:{...q,sheet:''}})
    if(!modal.open)return
    box.replaceChildren()
    if(schema.warning) box.append(node('p',schema.warning))
    box.append(node('p',(schema.partial?'已抽样读取 ':'已读取 ')+schema.files+' 个文件，字段来自各表的第 '+q.header+' 行。'))
    const list=node('div')
    list.className='choices'
    const wanted=new Set(q.column.split(/[,，]/).map(v=>v.trim()).filter(Boolean))
    const all=node('button','全部字段')
    const chips=[all]
    const sync=()=>chips.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===0?!wanted.size:wanted.has(b.textContent!))))
    all.onclick=()=>{wanted.clear();sync()}
    list.append(all)
    for(const name of schema.columns){
      const b=node('button',name)
      b.onclick=()=>{if(wanted.has(name))wanted.delete(name);else wanted.add(name);sync()}
      chips.push(b);list.append(b)
    }
    sync()
    box.append(node('h3','字段名 · 可多选'),list)
    if(!schema.columns.length)box.append(node('p','未读取到字段，请检查表头行。'))
    const sheet=node('select')
    sheet.append(new Option('全部工作表与 CSV',''))
    for(const name of schema.sheets)sheet.append(new Option(name,name))
    sheet.value=q.sheet
    if(schema.sheets.length)box.append(node('h3','工作表'),sheet)
    const ok=node('button','应用选择')
    ok.className='primary apply'
    ok.onclick=()=>{
      input('column').value=[...wanted].join(', ')
      input('sheet').value=sheet.value
      modal.close();update();term.focus()
    }
    box.append(ok)
  } catch(e){box.replaceChildren(node('p',String(e)))}
  finally {modal.onclose=null;busy(false);update();if(!last)$('status').textContent='就绪'}
}
$('help').onclick = ()=>{
  const box = modalView('使用帮助')
  for (const [title,body] of [
    ['从文件内容搜索','选择或拖入文件夹，输入关键词后按 Enter。搜索会递归查找子目录中的文本，适合源码、笔记和日志。无法直接读取图片、PDF 或 Office 文档。'],
    ['表格搜索','选择 CSV、TSV、XLS、XLSX、XLSM 或 XLSB，或选择文件夹批量搜索。设置表头所在行，点击「选择字段」多选列名，或用逗号分隔手动输入。工作表留空时搜索全部。勾选整格匹配可精确查找编号。点结果可查看同行信息。'],
    ['匹配方式','默认按普通文字搜索，忽略大小写。Aa 区分大小写，全词按钮要求匹配完整单词，.* 开启正则表达式，例如 ERROR|WARN。'],
    ['缩小搜索范围','用逗号分隔多个条件。例如包含 *.txt, *.md 或排除 node_modules, *.log。默认跳过隐藏文件和被忽略的文件。指定包含规则可能覆盖文件的忽略规则。始终跳过 .git。'],
    ['阅读结果','左侧选择文件，右侧显示命中行及前后各两行。双击一行可复制显示的文字。过长行以省略号标出。遇到旧版中文文件可尝试 GB18030。'],
    ['快捷键与记录','Ctrl+O 选择文件夹，Ctrl+F 聚焦关键词，Esc 停止搜索。最近 12 次搜索条件只保存在本机，可在历史记录中清空。']
  ]) box.append(node('h3',title), node('p',body))
}
$('history').onclick = ()=>{
  const box = modalView('历史记录')
  if(!recent.length) { box.append(node('p','还没有搜索记录。'));return }
  for (const q of recent) {
    const item = node('button')
    item.className = 'recent'
    item.append(node('strong',q.term),node('small',(q.table?'表格 · '+(q.column||'全部字段')+' · ':'')+q.root))
    item.onclick = ()=>{
      modal.close()
      term.value = q.term
      modes.forEach(id=>$(id).setAttribute('aria-pressed',String(q[id])))
      flags.forEach(id=>input(id).checked=q[id])
      fields.forEach(id=>input(id).value=q[id])
      setFilters([...fields,...flags].some(id=>q[id]))
      restore(q)
      term.select()
    }
    box.append(item)
  }
  const clear = node('button','清空记录')
  clear.className = 'clearHistory'
  clear.onclick = async()=>{try{await invoke('history',{recent:[]});recent=[];modal.close();toast('历史记录已清空')}catch(e){toast(String(e))}}
  box.append(clear)
}
function remember(q:Query) {
  recent = [q,...recent.filter(row=>JSON.stringify(row)!==JSON.stringify(q))].slice(0,12)
  void invoke('history',{recent}).catch(e=>toast(String(e)))
}

async function copy(value:string) {
  try {await navigator.clipboard.writeText(value); toast('已复制到剪贴板')}
  catch {toast('复制失败，请选中文字后按 Ctrl+C')}
}
$('copyPath').onclick = ()=>{
  if(active && last) copy(last.table && last.root.split(/[\\/]/).pop()===active.path ? last.root : last.root.replace(/[\\/]+$/,'')+'\\'+active.path)
}
$('reveal').onclick = ()=>{
  if(active && last) invoke('reveal',{root:last.root,path:active.path}).catch(e=>toast(String(e)))
}
function select(group:Group) {
  active?.el.classList.remove('selected')
  active = group
  group.el.classList.add('selected')
  $('filename').textContent = group.path
  $('filename').title = group.path
  page = 0
  preview(true)
}
const perPage = 260
function preview(reset=false) {
  if(!active) return
  const view = $('preview')
  const rows = active.rows
  const pages = Math.ceil(rows.length/perPage)
  $('pager').hidden = pages <= 1
  $('pager').querySelector('span')!.textContent = (page+1)+' / '+pages
  button('prev').disabled = page===0
  button('next').disabled = page+1>=pages
  if(reset) {
    view.replaceChildren()
    view.scrollTop = 0
    view.dataset.rendered = '0'
  }
  let i = page*perPage+Number(view.dataset.rendered || 0)
  const frag = document.createDocumentFragment()
  for(; i<Math.min(rows.length,(page+1)*perPage); i++){
    const row = rows[i]
    if(row.cell){
      const cell=row.cell
      const item=node('div')
      item.className='cellRow'
      const meta=node('div')
      meta.append(node('span',cell.sheet||'CSV / TSV'),node('b',cell.address),node('strong',cell.field))
      const value=node('p')
      row.parts.forEach((p,j)=>value.append(j%2 ? node('mark',p):p))
      const copyValue=node('button','复制')
      copyValue.onclick=e=>{e.stopPropagation();void copy(row.parts.join(''))}
      meta.append(copyValue)
      item.append(meta,value)
      item.title='点击查看同一行的其他字段'
      item.onclick=()=>{
        const box=modalView((cell.sheet||'表格')+' · '+cell.address+' · 第 '+row.number+' 行')
        const details=node('dl')
        for(const [key,v] of [[cell.field,row.parts.join('')],...cell.detail]){
          details.append(node('dt',key),node('dd',v))
        }
        box.append(details,node('p','最多预览 16 个其他非空字段，过长的内容会截断。'))
      }
      frag.append(item)
      continue
    }
    if (i>page*perPage && row.number>rows[i-1].number+1) frag.append(node('hr'))
    const line = node('div')
    line.className = 'code'+(row.hit ? ' hit' : '')
    const code = node('code')
    row.parts.forEach((p,j)=>code.append(j%2 ? node('mark',p) : p))
    line.append(node('span',String(row.number)),code)
    line.title='双击复制这一行'
    line.ondblclick = ()=>copy(row.parts.join(''))
    frag.append(line)
  }
  view.dataset.rendered = String(i-page*perPage)
  view.append(frag)
}
$('next').onclick=()=>{page++;preview(true)}
$('prev').onclick=()=>{page--;preview(true)}
function sortFiles(){
  const list = [...groups.values()]
  if(sorted) list.sort((a,b)=>a.el.title.localeCompare(b.el.title,'zh-CN',{numeric:true}))
  $('files').replaceChildren(...list.map(g=>g.el))
  active?.el.scrollIntoView({block:'nearest'})
}
$('sort').onclick=()=>{
  sorted=!sorted
  $('sort').setAttribute('aria-pressed',String(sorted))
  sortFiles()
}
function add(rows:Row[]) {
  const changed = new Set<Group>()
  for(const row of rows) {
    let g = groups.get(row.path)
    if(!g) {
      const el = node('button')
      const parts = row.path.split(/[\\/]/)
      const name = parts.pop()!
      el.title = name+' · '+row.path
      const label = node('div')
      label.append(node('strong',name),node('small',parts.join(' / ') || '根目录'))
      const isCode = /\.(ts|tsx|js|jsx|cs|rs|py|java|cpp|go|html|css|vue|json)$/i.test(name)
      el.append(createElement(row.cell?Table2:isCode ? FileCode2 : FileText),label,node('span'))
      g = {path:row.path,el,hits:0,rows:[]}
      groups.set(row.path,g)
      const file = g
      el.onclick = ()=>select(file)
    }
    g.rows.push(row)
    if(row.hit) { g.hits++; total++ }
    changed.add(g)
  }
  for(const g of changed) {
    if(!g.hits) continue
    if(!g.el.isConnected) $('files').append(g.el)
    g.el.lastElementChild!.textContent = String(g.hits)
    if(!active) select(g)
  }
  if(!active) return
  if(changed.has(active)) preview()
  $('empty').hidden = true
  $('results').hidden = false
  $('counts').textContent = $('files').childElementCount+' 个文件 · '+total.toLocaleString()+(last?.table?' 个匹配单元格':' 个匹配行')
  $('elapsed').textContent = ((performance.now()-started)/1000).toFixed(2)+' 秒'
}
function busy(value:boolean) {
  running = value
  document.querySelectorAll<HTMLInputElement|HTMLButtonElement>('#form input, #form button:not(#go), #history,nav button').forEach(el=>el.disabled=value)
  $('go').replaceChildren(createElement(value?Square:Search),value?'停止':'搜索')
  $('go').classList.toggle('stop',value)
  $('status').textContent = value?'正在搜索…':'搜索结束'
  document.body.classList.toggle('busy',value)
}
function finish(report?:Report,error='') {
  busy(false)
  const notes = []
  if(stopped) notes.push('已停止搜索，当前仅显示部分结果。')
  else if(error) notes.push(error)
  if(report?.limited) notes.push('结果已达显示上限，请缩小范围后再搜。')
  if(report?.skipped) notes.push('已跳过部分过长或编码异常的行。')
  if(report?.warning) notes.push(report.warning)
  $('notice').textContent = notes.join(' ')
  $('notice').hidden = !notes.length
  for(const g of groups.values()) if(!g.hits) groups.delete(g.path)
  if(sorted) sortFiles()
  $('elapsed').textContent = ((performance.now()-started)/1000).toFixed(2)+' 秒'
  if(!total) {
    $('headline').textContent = stopped?'已停止搜索':error?'无法完成搜索':'没有找到匹配内容'
    $('hint').textContent = error && last?.regex?'请检查正则表达式和搜索路径': '试试其他关键词，或调整文件夹和筛选条件'
    $('choose').hidden = false
  }
  if(last && report && !stopped) remember(last)
  update()
  if(error && !stopped) $('status').textContent = '搜索失败'
}
async function stop(){
  if(!running || stopped) return
  stopped = true
  $('status').textContent = '正在停止…'
  const current = last
  try {
    // The first cancellation can arrive while the bundled executable is being prepared.
    while(running && last===current) {
      await invoke('cancel')
      await new Promise(resolve=>setTimeout(resolve,150))
    }
  } catch(e){stopped=false;toast(String(e))}
}
async function start(){
  if(running) {await stop();return}
  if(!root.value.trim()) {await browse(table);if(!root.value.trim())return}
  if(!term.value){term.focus();toast('请输入要搜索的文字');return}
  const q = query()
  last = q
  stopped = false
  started = performance.now()
  busy(true)
  total=0
  active=undefined
  groups.clear()
  $('files').replaceChildren()
  $('preview').replaceChildren()
  $('notice').hidden = $('results').hidden = $('choose').hidden = true
  $('empty').hidden = false
  $('headline').textContent='正在搜索…'
  $('hint').textContent=q.root
  const channel = new Channel<Row[] | Report>()
  channel.onmessage = data=>{
    if(last!==q || !running) return
    if(Array.isArray(data)) add(data)
    else finish(data)
  }
  try {await invoke('search',{query:q,channel})}
  catch(e) {if(last===q && running) finish(undefined,String(e))}
}
$('form').onsubmit=e=>{e.preventDefault();void start()}
document.addEventListener('keydown',e=>{
  if(modal.open || e.isComposing) return
  if(e.key==='Escape') void stop()
  if(e.ctrlKey && ['o','f'].includes(e.key.toLowerCase())){
    e.preventDefault()
    if(e.key.toLowerCase()==='o') void browse(table)
    else {term.focus();term.select()}
  }
})
if(native)void invoke<Query[]>('recent').then(items=>{if(last)return;recent=items;if(items.length&&!root.value)restore(items[0])}).catch(e=>toast(String(e)))
if(native){
  void invoke('ready')
}
