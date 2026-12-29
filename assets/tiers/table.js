(()=>{
 const $=s=>document.querySelector(s),lab=$('#lab'),rows=[...document.querySelectorAll('.trow')],links=[...document.querySelectorAll('.pr .pn')];
 const ranges=rows.map(e=>e.querySelector('.rg').textContent.trim()),starts=ranges.map(parseFloat);
 const male=rows.map(e=>e.querySelector('.nm').firstChild.textContent.trim()),aliases=rows.map(e=>e.querySelector('.ab').textContent);
 const female=['Тру Ева','Eve-lite','Stacy','Stacylite','HTB','MTB','LTB','Саб 3','Ниже 2,4'];
 const labels=['True Eve','Ева-лайт','Стейси','Стейси-лайт','High-Tier Becky','Mid-Tier Becky','Low-Tier Becky','Sub-3',''];
 const picks=[5,4],switches=[...lab.querySelectorAll('.switch button')];
 let names=male,model;
 function face(ctx,x,y,r,i,side){
  ctx.save();ctx.translate(x,y);ctx.scale(r/110,r/110);
  const gold='#e8cc92';
  ctx.lineWidth=.65;ctx.strokeStyle='#70583a';
  for(let n of [84,96]){ctx.beginPath();ctx.arc(0,0,n,0,Math.PI*2);ctx.stroke()}
  ctx.strokeStyle=gold;ctx.lineWidth=2;ctx.beginPath();ctx.arc(0,0,96,-Math.PI/2,Math.PI*(starts[i]/4-.5));ctx.stroke();
  if(model){
   const a=(side?1:-1)*(.18+.041*i);
   const v=model.v.map(([X,Y,Z])=>[(X*Math.cos(a)+(Z-2)*Math.sin(a))*8.6,-Y*8.6-2,Z]);
   ctx.lineWidth=.48;ctx.strokeStyle='#f4cd827a';ctx.beginPath();
   for(const [u,w] of model.e){ctx.moveTo(...v[u].slice(0,2));ctx.lineTo(...v[w].slice(0,2))}ctx.stroke();
   for(const [X,Y,Z] of v){ctx.fillStyle=Z>4?'#fff1c7':'#ce995b';ctx.beginPath();ctx.arc(X,Y,Z>4?.86:.55,0,7);ctx.fill()}
  }else{ctx.font='34px Georgia';ctx.fillStyle=gold;ctx.textAlign='center';ctx.fillText('PSL',0,10)}
  ctx.restore()
 }
 const cards=picks.map((_,k)=>{
  const box=document.createElement('article'),canvas=document.createElement('canvas'),s=document.createElement('select'),line=document.createElement('div');
  canvas.width=canvas.height=520;canvas.setAttribute('aria-hidden','true');line.className='num';
  s.setAttribute('aria-label',k?'Второй тир':'Первый тир');
  s.onchange=()=>{picks[k]=+s.value;render()};
  box.append(canvas,s,line);$('.pair').append(box);return {canvas,s,line}
 });
 function render(){
  cards.forEach(({canvas,s,line},k)=>{
   const i=picks[k];s.replaceChildren(...names.map((n,j)=>new Option(n,j,false,i===j)));line.textContent=ranges[i];
   const ctx=canvas.getContext('2d');ctx.clearRect(0,0,520,520);face(ctx,260,260,260,i,k)
  });
  const d=Math.abs(starts[picks[0]]-starts[picks[1]]);
  $('#gap').textContent=d?'Разница между нижними границами — '+d.toFixed(1).replace('.',',')+' PSL':'Выбран один и тот же тир';
  $('#saved').textContent=''
 }
 // Keep both columns readable. Without scripts both PNG links stay available.
 const grid=$('#scores'),downloads=[...document.querySelectorAll('.tier-download')];
 downloads.forEach((a,i)=>{
  a.textContent='Скачать PNG ↓';
  a.setAttribute('aria-label','Скачать PNG '+(i?'для девушек':'для парней'));
 });
 const headers=[...grid.querySelectorAll('thead th')].slice(1).map((th,i)=>{
  const button=document.createElement('button');
  button.type='button';
  button.textContent=th.textContent;
  button.setAttribute('aria-controls','scores lab');
  button.onclick=()=>setMode(i);
  th.replaceChildren(button);
  return button;
 });
 function setMode(f){
  grid.dataset.active=f?'female':'male';
  headers.forEach((b,k)=>b.setAttribute('aria-pressed',String(k===f)));
  downloads.forEach((a,k)=>a.hidden=k!==f);
  names=f?female:male;switches.forEach((b,k)=>b.setAttribute('aria-pressed',String(k===f)));
  rows.forEach((row,i)=>{
   row.querySelector('.nm').firstChild.data=links[i].firstChild.data=names[i]+' ';
   row.querySelector('.ab').textContent=(f?labels:aliases)[i];
  });
  $('#psl').dispatchEvent(new Event('input'));render()
 }
 switches.forEach((b,k)=>b.onclick=()=>setMode(k));
 function make(kind){
  const c=document.createElement('canvas'),ctx=c.getContext('2d'),wide=kind==='preview',whole=kind==='whole';
  const w=c.width=wide?1200:1080,h=c.height=wide?630:whole?1500:1920;
  let bg=ctx.createRadialGradient(w/2,h*.33,3,w/2,h*.33,h*.78);bg.addColorStop(0,'#2b2218');bg.addColorStop(1,'#090909');ctx.fillStyle=whole?'#120f0c':bg;ctx.fillRect(0,0,w,h);
  ctx.strokeStyle='#927344';ctx.lineWidth=2;ctx.strokeRect(28,28,w-56,h-56);
  function txt(t,x,y,size,color='#f5ecd9',align='center'){ctx.fillStyle=color;ctx.font=size+'px Georgia';ctx.textAlign=align;ctx.fillText(t,x,y)}
  const gold='#e4c386';
  txt('F A C E R A T E    /    P S L    0 – 8',w/2,wide?85:123,28,gold);
  txt('Таблица луксмаксинга',w/2,wide?163:whole?212:390,wide?64:72);
  if(whole){
   const men=names===male;
   txt(men?'Мужская шкала':'Женская шкала',540,272,37,gold);
   const ru=men?['True Adam','Адам-лайт','Чад','Чадлайт','ХТН','МТН','ЛТН','Sub-3','']:['True Eve','Ева-лайт','Стейси','Стейси-лайт','ХТБ','МТБ','ЛТБ','Sub-3',''];
   names.forEach((name,i)=>{
    const y=380+i*110;
    ctx.fillStyle='#59492f';ctx.fillRect(90,y-68,900,1);
    txt(name,96,y,48,'#fff5de','left');
    txt(ru[i],380,y-4,30,'#d4b989','left');
    const x=570,len=156;
    ctx.fillStyle='#57442b';ctx.fillRect(x,y-18,len,5);
    ctx.fillStyle=gold;ctx.fillRect(x+starts[i]/8*len,y-22,len*((i?starts[i-1]:8)-starts[i])/8,13);
    txt(ranges[i].replaceAll('.',',').replace(' – ','–'),986,y,46,gold,'right');
   });
   ctx.fillStyle='#59492f';ctx.fillRect(90,1302,900,1);
  }else{
   picks.forEach((i,k)=>{let x=w*(k?.72:.28);face(ctx,x,wide?334:816,wide?156:249,i,k);txt(names[i],x,wide?520:1180,wide?43:62);txt(ranges[i],x,wide?568:1260,wide?30:42,gold)});
   if(!wide)txt($('#gap').textContent,540,1410,35)
  }
  if(!wide){txt('Условная шкала для оценки снимка',540,h-150,30);txt('facerate.ru',540,h-78,38,gold)}
  return c
 }
 for(const kind of ['whole','story'])$('#'+kind).onclick=()=>{
  const a=document.createElement('a');a.download='FaceRate-'+(names===male?'M':'F')+'-'+kind+'.png';
  a.href=make(kind).toDataURL();a.click();$('#saved').textContent='Если загрузка не началась, открой изображение и сохрани его вручную. ';
  a.removeAttribute('download');a.target='_blank';a.textContent='Открыть PNG';$('#saved').append(a)
 };
 setMode(0);lab.hidden=false;
 fetch('assets/demo-face.json').then(r=>r.json()).then(data=>{model=data;render()}).catch(()=>{});
})();
