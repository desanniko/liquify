'use strict';
(()=>{
  const $=id=>document.getElementById(id), E=LiquifyEngine,P=LiquifyPalette;
  const stage=$('stage'),art=$('artboard'),cursor=$('cursor'),file=$('file');
  let renderer,canvas,asset=null,field=null,palette=[],selected=new Set(),all=true,mask=null,hoverMask=null,hoverIndex=-1;
  let before=false,zoom=1,panX=0,panY=0,panMode=false,space=false,gesture=null,lastPointer=null;
  let generation=0,busy=false,raf=0,previewW=1,previewH=1,worker=null,workerURL=null,analysisPending=false;
  const keys=['size','strength','softness','tolerance'];
  const settings=()=>Object.fromEntries(keys.map(k=>[k,Number($(k).value)]));
  const say=(message='',error=false)=>{$('status').textContent=message;$('status').classList.toggle('error',error)};
  try{renderer=LiquifyRenderer.create($('canvas'));canvas=renderer.canvas}
  catch(err){say('This browser does not support image rendering.',true);return}
  canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();busy=true;update();say('Graphics context lost. Reload the page to continue.',true)});
  function update(){
    const ready=!!asset&&!busy;
    for(const id of ['before','after','export','pan','zoom-in','zoom-out','fit'])$(id).disabled=!ready;
    $('reset').disabled=!ready||!field||(!field.dirty&&!field.redo.length);
    $('undo').disabled=!ready||!field||!field.undo.length;$('redo').disabled=!ready||!field||!field.redo.length;
    $('all-colors').disabled=!ready||analysisPending;
    $('show-mask').disabled=!ready||analysisPending||all;
    $('tolerance').disabled=!ready||analysisPending||all;
    $('all-colors').setAttribute('aria-pressed',String(all));
    $('before').setAttribute('aria-pressed',String(before));$('after').setAttribute('aria-pressed',String(!before));
    $('pan').setAttribute('aria-pressed',String(panMode));
    art.classList.toggle('panning',panMode||space);art.classList.toggle('comparing',before);
    for(const btn of $('palette').querySelectorAll('button')){btn.disabled=!ready||analysisPending;btn.setAttribute('aria-pressed',String(!all&&selected.has(Number(btn.dataset.index))))}
    $('work-state').textContent=busy?'Processing…':asset?analysisPending?'Analyzing colors…':before?'Original':!all&&!selected.size?'No color selected':gesture?.type==='brush'?'Deforming…':'Ready':'No image';
  }
  function displayMask(){return before||gesture?.type==='brush'?null:hoverMask||($('show-mask').checked&&!all?mask:null)}
  function render(){
    if(!asset||busy)return;
    try{renderer.draw(previewW,previewH,before,displayMask())}
    catch(err){say(err.message,true)}
  }
  function schedule(){if(!raf)raf=requestAnimationFrame(()=>{raf=0;render()})}
  function layout(){
    if(!asset)return;
    const rect=art.getBoundingClientRect(),fitScale=Math.min(rect.width/asset.w,rect.height/asset.h);
    if(!(fitScale>0))return;
    const cw=asset.w*fitScale*zoom,ch=asset.h*fitScale*zoom;
    const limitX=Math.max(0,(cw-rect.width)/2),limitY=Math.max(0,(ch-rect.height)/2);
    panX=E.clamp(panX,-limitX,limitX);panY=E.clamp(panY,-limitY,limitY);
    canvas.style.width=cw+'px';canvas.style.height=ch+'px';
    canvas.style.left='calc(50% + '+panX+'px)';canvas.style.top='calc(50% + '+panY+'px)';
    $('zoom-value').textContent=zoom===1?'Fit':Math.round(zoom*100)+'%';
    // Cap live render dimensions, but adapt to larger screens and zoom.
    const max=renderer.kind==='WebGL2'?1800:880;
    const dpr=Math.min(devicePixelRatio||1,2);
    [previewW,previewH]=E.dimensions(asset.w,asset.h,Math.min(max,Math.max(cw,ch)*dpr),renderer.kind==='WebGL2'?2.8e6:600000);
    schedule();showCursor(lastPointer);
  }
  new ResizeObserver(layout).observe(art);
  function sourceCanvas(bitmap,w,h,smooth=true){
    const c=document.createElement('canvas');c.width=w;c.height=h;
    const ctx=c.getContext('2d',{willReadFrequently:true});ctx.imageSmoothingEnabled=smooth;ctx.imageSmoothingQuality='high';ctx.drawImage(bitmap,0,0,w,h);return c;
  }
  async function decode(f){
    if(typeof createImageBitmap==='function'){try{return await createImageBitmap(f,{imageOrientation:'from-image'})}catch{}}
    const url=URL.createObjectURL(f);
    try{const img=new Image();img.src=url;await img.decode();return img}finally{URL.revokeObjectURL(url)}
  }
  function startAnalysis(data,id){
    analysisPending=true;update();
    if(worker){worker.terminate();worker=null}
    if(workerURL){URL.revokeObjectURL(workerURL);workerURL=null}
    const complete=colors=>{if(id!==generation)return;analysisPending=false;palette=colors;buildPalette();updateMask();update()};
    const fail=()=>{
      if(id!==generation)return;
      if(worker){worker.terminate();worker=null}
      if(workerURL){URL.revokeObjectURL(workerURL);workerURL=null}
      try{complete(P.extract(data));say('Color analysis used the local compatibility mode.')}
      catch(e){complete([]);say('Color analysis failed. All colors is still available.',true)}
    };
    try{
      workerURL=URL.createObjectURL(new Blob([P.workerSource],{type:'text/javascript'}));worker=new Worker(workerURL);
      worker.onmessage=e=>{
        if(e.data.id!==id)return;
        worker.terminate();worker=null;URL.revokeObjectURL(workerURL);workerURL=null;
        if(e.data.error)fail();else complete(e.data.colors);
      };
      worker.onerror=fail;
      // Preserve a small copy for browsers that reject Blob workers.
      const copy=data.slice();worker.postMessage({id,pixels:copy.buffer},[copy.buffer]);
    }catch{fail()}
  }
  function selectiveMask(colors){return P.feather(P.makeMask(asset.labs,asset.gridPixels,colors,settings().tolerance),field.w,field.h)}
  function buildPalette(){
    const el=$('palette');el.replaceChildren();$('color-count').textContent=palette.length?palette.length+' COLORS':'';
    if(!palette.length){const p=document.createElement('span');p.className='palette-empty mono';p.textContent='No visible colors.';el.append(p);return}
    palette.forEach((c,i)=>{
      const b=document.createElement('button');b.type='button';b.className='swatch';b.style.setProperty('--swatch',c.hex);b.dataset.index=i;b.title=c.hex;b.setAttribute('aria-label','Select '+c.hex);b.setAttribute('aria-pressed','false');
      b.addEventListener('click',()=>{if(busy)return;if(all){all=false;selected.clear()}if(selected.has(i))selected.delete(i);else selected.add(i);hoverMask=null;hoverIndex=-1;updateMask();update()});
      b.addEventListener('pointerenter',e=>{if(e.pointerType==='touch'||!asset||busy)return;hoverIndex=i;hoverMask=selectiveMask([c.lab]);schedule()});
      b.addEventListener('pointerleave',()=>{hoverIndex=-1;hoverMask=null;schedule()});
      b.addEventListener('focus',()=>{if(!b.matches(':focus-visible')||busy)return;hoverIndex=i;hoverMask=selectiveMask([c.lab]);schedule()});
      b.addEventListener('blur',()=>{hoverIndex=-1;hoverMask=null;schedule()});el.append(b);
    });
  }
  function updateMask(){
    if(!asset)return;
    mask=all?asset.allMask:selectiveMask([...selected].map(i=>palette[i].lab));
    if(hoverIndex>=0&&palette[hoverIndex])hoverMask=selectiveMask([palette[hoverIndex].lab]);
    schedule();
  }
  async function load(f){
    if(!f||busy)return;
    if(!/\.(jpe?g|png|webp)$/i.test(f.name)&&!/^image\/(jpeg|png|webp)$/.test(f.type)){say('Choose a JPG, PNG or WEBP image.',true);return}
    if(field?.dirty&&!confirm('Replace the current image and discard its deformation?'))return;
    busy=true;update();say('Opening image…');
    let bitmap=null;
    try{
      bitmap=await decode(f);const ow=bitmap.width||bitmap.naturalWidth,oh=bitmap.height||bitmap.naturalHeight;
      if(!ow||!oh)throw Error('Image is empty');
      const [w,h]=E.dimensions(ow,oh,renderer.maxSide,renderer.maxPixels);
      const source=sourceCanvas(bitmap,w,h);
      const [gw,gh]=E.dimensions(w,h,renderer.kind==='WebGL2'?960:640,700000);
      const grid=sourceCanvas(bitmap,gw,gh,false);
      const gridPixels=grid.getContext('2d').getImageData(0,0,gw,gh).data;
      const labs=P.makeLab(gridPixels);
      let hasAlpha=false;for(let i=3;i<gridPixels.length;i+=4){if(gridPixels[i]!==255){hasAlpha=true;break}}
      const allMask=hasAlpha?P.makeMask(labs,gridPixels,[],0,true):null;
      // Nearest-neighbor sampling avoids inventing colors at downsampled boundaries.
      const [aw,ah]=E.dimensions(ow,oh,Infinity,90000);
      const sample=sourceCanvas(bitmap,aw,ah,false).getContext('2d').getImageData(0,0,aw,ah).data;
      const nextField=new E.Field(gw,gh);
      renderer.load(source,nextField);
      const id=++generation;
      field=nextField;asset={name:f.name,ow,oh,w,h,source,gridPixels,labs,allMask};
      all=true;selected.clear();palette=[];hoverMask=null;hoverIndex=-1;mask=allMask;before=false;zoom=1;panX=panY=0;panMode=false;space=false;gesture=null;lastPointer=null;
      $('show-mask').checked=false;$('palette').innerHTML='<span class="palette-empty mono">Analyzing image…</span>';$('color-count').textContent='';
      $('file-name').textContent=f.name;$('file-size').textContent=ow+' × '+oh+' px';
      $('thumbnail').src=sourceCanvas(bitmap,Math.max(1,Math.round(36*ow/Math.max(ow,oh))),Math.max(1,Math.round(36*oh/Math.max(ow,oh)))).toDataURL('image/png');
      $('file-info').hidden=false;$('upload-label').textContent='Replace image';$('meta-name').textContent=f.name;$('meta-dim').textContent=ow+' × '+oh+' PX';
      $('empty').hidden=true;art.hidden=false;busy=false;
      say(w!==ow||h!==oh?'Device export limit: '+w+' × '+h+' px.':renderer.kind==='Canvas2D'?'Canvas compatibility mode.':'');
      startAnalysis(sample,id);layout();update();
    }catch(err){
      say('Could not open image. '+(err.message||'Try another file.'),true);busy=false;update();
    }finally{bitmap?.close?.();file.value=''}
  }
  file.addEventListener('change',()=>load(file.files[0]));
  for(const zone of [$('drop'),stage]){
    zone.addEventListener('dragover',e=>{e.preventDefault();e.dataTransfer.dropEffect='copy';zone.classList.add('over')});
    zone.addEventListener('dragleave',()=>zone.classList.remove('over'));
    zone.addEventListener('drop',e=>{e.preventDefault();zone.classList.remove('over');load(e.dataTransfer.files[0])});
  }
  window.addEventListener('dragover',e=>e.preventDefault());window.addEventListener('drop',e=>e.preventDefault());
  for(const k of keys){
    const input=$(k),refresh=()=>{const v=Number(input.value);$(k+'-out').value=v+'%';input.style.setProperty('--value',(100*(v-Number(input.min))/(Number(input.max)-Number(input.min)))+'%')};
    refresh();input.addEventListener('input',()=>{refresh();if(k==='tolerance')updateMask();if(k==='size')showCursor(lastPointer)})
  }
  $('all-colors').addEventListener('click',()=>{all=true;selected.clear();hoverMask=null;hoverIndex=-1;$('show-mask').checked=false;updateMask();update()});
  $('show-mask').addEventListener('change',schedule);
  function gridPoint(e,clamp=true){
    const r=canvas.getBoundingClientRect(),u=(e.clientX-r.left)/r.width,v=(e.clientY-r.top)/r.height;
    if(!clamp&&(u<0||u>1||v<0||v>1))return null;
    return [E.clamp(u,0,1)*field.w-.5,E.clamp(v,0,1)*field.h-.5];
  }
  function showCursor(e){
    if(!e||!asset||busy||before||panMode||space||e.pointerType==='touch'&&!gesture){cursor.hidden=true;return}
    const p=gridPoint(e,false);if(!p){cursor.hidden=true;return}
    const bounds=art.getBoundingClientRect(),r=canvas.getBoundingClientRect();
    const d=E.diameter(gesture?.type==='brush'?field.stroke?.params.size??settings().size:settings().size,field.w,field.h)*r.width/field.w;
    cursor.style.width=cursor.style.height=d+'px';cursor.style.left=e.clientX-bounds.left+'px';cursor.style.top=e.clientY-bounds.top+'px';cursor.hidden=false;
  }
  art.addEventListener('pointerdown',e=>{
    if(!asset||busy||gesture||e.button!==0)return;
    const panning=panMode||space;
    if(!panning&&(before||!gridPoint(e,false)||(!all&&!selected.size)||analysisPending&&!all||settings().strength===0))return;
    e.preventDefault();art.setPointerCapture(e.pointerId);
    gesture={id:e.pointerId,type:panning?'pan':'brush',x:e.clientX,y:e.clientY,panX,panY};
    if(panning)art.classList.add('dragging');
    else{field.start(settings(),...gridPoint(e),mask);hoverMask=null;hoverIndex=-1;schedule()}
    lastPointer=e;showCursor(e);update();
  });
  art.addEventListener('pointermove',e=>{
    lastPointer=e;
    if(!gesture){showCursor(e);return}
    if(gesture.id!==e.pointerId)return;
    if(gesture.type==='pan'){panX=gesture.panX+e.clientX-gesture.x;panY=gesture.panY+e.clientY-gesture.y;layout();return}
    const events=e.getCoalescedEvents?.()||[];
    for(const ev of events.length?events:[e])field.move(...gridPoint(ev));
    showCursor(e);schedule();
  });
  function finish(e,includePoint=false){
    if(!gesture||e&&e.pointerId!==gesture.id)return;
    const g=gesture;gesture=null;
    if(g.type==='brush'){if(includePoint&&e)field.move(...gridPoint(e));field.end();schedule()}
    art.classList.remove('dragging');
    if(art.hasPointerCapture(g.id))art.releasePointerCapture(g.id);
    lastPointer=e?.pointerType==='touch'?null:lastPointer;showCursor(lastPointer);update();
  }
  art.addEventListener('pointerup',e=>finish(e,true));art.addEventListener('pointercancel',e=>finish(e));art.addEventListener('lostpointercapture',e=>finish(e));
  art.addEventListener('pointerleave',()=>{lastPointer=null;cursor.hidden=true});
  function compare(value){if(busy||!asset)return;finish();before=value;update();schedule();showCursor(lastPointer)}
  $('before').addEventListener('click',()=>compare(true));$('after').addEventListener('click',()=>compare(false));
  const history=redo=>{if(!asset||busy)return;finish();if(redo?field.forward():field.back()){before=false;update();schedule()}};
  $('undo').addEventListener('click',()=>history(false));$('redo').addEventListener('click',()=>history(true));
  $('reset').addEventListener('click',()=>{if(!asset||busy)return;finish();if((field.dirty||field.redo.length)&&confirm('Reset the image? All deformation history will be cleared.')){field.reset();before=false;update();schedule()}});
  $('pan').addEventListener('click',()=>{if(!asset||busy)return;finish();panMode=!panMode;update();showCursor(lastPointer)});
  function setZoom(z){if(!asset||busy)return;finish();zoom=E.clamp(z,1,8);if(zoom===1)panX=panY=0;layout()}
  $('zoom-in').addEventListener('click',()=>setZoom(zoom*1.35));$('zoom-out').addEventListener('click',()=>setZoom(zoom/1.35));$('fit').addEventListener('click',()=>setZoom(1));
  stage.addEventListener('wheel',e=>{if(!asset||busy||gesture)return;e.preventDefault();setZoom(zoom*Math.exp(-e.deltaY*.0018))},{passive:false});
  window.addEventListener('keydown',e=>{
    if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'&&asset){e.preventDefault();history(e.shiftKey);return}
    if(e.code==='Space'&&!['INPUT','BUTTON','TEXTAREA'].includes(document.activeElement?.tagName)&&asset){e.preventDefault();space=true;update();showCursor(lastPointer)}
  });
  window.addEventListener('keyup',e=>{if(e.code==='Space'){space=false;update();showCursor(lastPointer)}});
  window.addEventListener('blur',()=>{space=false;finish();update()});
  $('export').addEventListener('click',async()=>{
    if(!asset||busy)return;finish();
    const {w,h,ow,oh,name}=asset;
    if((w!==ow||h!==oh)&&!confirm('Original: '+ow+' × '+oh+' px. Available PNG export: '+w+' × '+h+' px. Continue?'))return;
    busy=true;update();cursor.hidden=true;$('export-label').textContent='Exporting…';say('Rendering '+w+' × '+h+' px…');
    try{
      // Allow the busy state to paint before allocating the full export.
      await new Promise(r=>setTimeout(r,40));const blob=await renderer.export(w,h);
      const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='liquify_'+name.replace(/\.[^.]+$/,'')+'.png';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),15000);
      say('PNG exported · '+w+' × '+h+' px');
    }catch(e){say('Export failed: '+e.message,true)}
    finally{busy=false;$('export-label').textContent='Export PNG';update();layout()}
  });
  update();
})();
