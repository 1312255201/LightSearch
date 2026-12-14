(async()=>{
  const $ = id=>document.getElementById(id)
  const done = message=>window.__TAURI_INTERNALS__.invoke('smoke_done',{message})
  const assert = (ok,text)=>{if(!ok) throw Error(text)}
  const wait = ms=>new Promise(resolve=>setTimeout(resolve,ms))
  const search = async term=>{
    $('term').value=term
    $('term').dispatchEvent(new Event('input',{bubbles:true}))
    $('form').requestSubmit()
    for(let i=0;i<500 && document.body.classList.contains('busy');i++) await wait(20)
    assert(!document.body.classList.contains('busy'),'Search timed out')
  }
  try {
    await wait(300)
    $('root').value=window.testDir+'\\示例'
    await search('error')
    assert($('files').children.length===3,'File count')
    const item=Array.from($('files').children).find(el=>el.textContent.includes('运行日志'))
    item.click()
    assert(document.querySelectorAll('mark').length===2,'Highlight')
    $('filters').click()
    $('include').value='*.txt'
    $('sensitive').click()
    await search('ERROR')
    assert($('files').children.length===1 && document.querySelectorAll('mark').length===1,'Filters')
    await search('missing')
    assert($('headline').textContent.includes('没有找到'),'Empty results')
    $('regex').click()
    await search('[')
    assert(!$('notice').hidden,'Regex diagnostic')
    $('history').click()
    Array.from(document.querySelectorAll('.recent')).find(b=>b.querySelector('strong').textContent==='error').click()
    assert($('term').value==='error','History')
    await search('aaaaaaaa')
    assert(/5,?000/.test($('counts').textContent),'Result cap')
    $('next').click()
    assert(document.querySelector('#preview .code span').textContent==='261','Pagination')
    $('tableMode').click()
    $('readFields').click()
    for(let i=0;i<500 && !$('content').querySelector('.apply');i++)await wait(20)
    const field=Array.from(document.querySelectorAll('.choices button')).find(b=>b.textContent==='城市')
    assert(field,'Read fields')
    field.click()
    $('content').querySelector('.apply').click()
    $('exact').checked=true
    await search('杭州')
    assert($('files').children.length===2,'CSV and Excel')
    assert($('counts').textContent.includes('2 个匹配单元格'),'Field restriction')
    $('sheet').value='订单'
    await search('杭州')
    assert($('files').children.length===1 && $('preview').innerText.includes('C2'),'Sheet selection')
    document.querySelector('.cellRow').click()
    assert($('content').innerText.includes('茶具'),'Row details')
    $('close').click()
    await done('ok')
  } catch(e) {await done(String(e)+'\n'+document.body.innerText.slice(0,600))}
})()
