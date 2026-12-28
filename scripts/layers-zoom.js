/* Drawing layers, measure/canvas selection, and 0.1x zoom helpers.
   Inserted into the GlafenPaint single-file app. */

function gpClampZoom(e){
  e=Number(e);
  if(!Number.isFinite(e)) e=8;
  e=Math.round(e*10)/10;
  return Q(e, 0.1, 16);
}
function gpZoomLabel(z){
  z=gpClampZoom(z);
  return (Math.abs(z-Math.round(z))<1e-9 ? String(Math.round(z)) : z.toFixed(1))+"\xD7";
}
function gpZoomNudge(dir){
  let z=a.zoom;
  if(dir>0){
    if(z<1-1e-9) return gpClampZoom(Math.min(1, z+0.1));
    return gpClampZoom(Math.min(16, Math.floor(z+1e-9)+1));
  }
  if(z<=1+1e-9) return gpClampZoom(Math.max(0.1, z-0.1));
  return gpClampZoom(Math.max(1, Math.ceil(z-1e-9)-1));
}
function gpZoomSyncUi(){
  let c=d("zoom-range"), s=d("zoom-label"), st=d("st-zoom");
  if(c){
    c.min="0.1"; c.max="16"; c.step="0.1";
    c.value=String(a.zoom);
  }
  if(s) s.textContent=gpZoomLabel(a.zoom);
  if(st) st.textContent=gpZoomLabel(a.zoom);
}

var gpLy = {
  layers: [],
  activeId: "canvas",
  nextId: 2,
  lastDrawTool: "pencil",
  pendingGeom: null,
  geomUndo: [],
  geomRedo: [],
  pixUndo: [],
  pixRedo: [],
  boundDoc: null,
  rendering: false
};

function gpLyActive(){
  return gpLy.layers.find(l=>l.id===gpLy.activeId) || gpLy.layers[0] || null;
}
function gpLyById(id){
  return gpLy.layers.find(l=>l.id===id) || null;
}
function gpLyBlank(w,h){
  return new Uint8ClampedArray(w*h*4);
}
function gpLyClonePixels(src){
  return src ? src.slice() : gpLyBlank(p.width, p.height);
}
function gpLyMake(id, name, pixels){
  return {id, name, pixels: pixels || gpLyBlank(p.width, p.height), opacity: 1, visible: true};
}
function gpLySyncActiveFromDoc(){
  let layer=gpLyActive();
  if(layer && p) layer.pixels=p.pixels;
}
function gpLyPointDocAtActive(){
  let layer=gpLyActive();
  if(layer && p) p.pixels=layer.pixels;
}
function gpLyNeedSplit(){
  return p && pe && p.pixels===pe.data;
}
function gpLySplitAlias(){
  if(!p || !pe) return;
  if(p.pixels===pe.data){
    let own=p.pixels.slice();
    let layer=gpLyActive();
    if(layer) layer.pixels=own;
    p.pixels=own;
  } else {
    gpLySyncActiveFromDoc();
  }
}
function gpLyBlend(dst, src, opacity){
  if(!src || opacity<=0) return;
  let n=Math.min(dst.length, src.length);
  if(opacity>=0.999){
    for(let i=0;i<n;i+=4){
      let sa=src[i+3];
      if(!sa) continue;
      if(sa===255){
        dst[i]=src[i]; dst[i+1]=src[i+1]; dst[i+2]=src[i+2]; dst[i+3]=255;
        continue;
      }
      let a=sa/255, ia=1-a, da=dst[i+3]/255, oa=a+da*ia;
      if(oa<=0){ dst[i]=dst[i+1]=dst[i+2]=dst[i+3]=0; continue; }
      dst[i]=Math.round((src[i]*a + dst[i]*da*ia)/oa);
      dst[i+1]=Math.round((src[i+1]*a + dst[i+1]*da*ia)/oa);
      dst[i+2]=Math.round((src[i+2]*a + dst[i+2]*da*ia)/oa);
      dst[i+3]=Math.round(oa*255);
    }
    return;
  }
  for(let i=0;i<n;i+=4){
    let sa=(src[i+3]/255)*opacity;
    if(sa<=0) continue;
    let da=dst[i+3]/255, oa=sa+da*(1-sa);
    if(oa<=0){ dst[i]=dst[i+1]=dst[i+2]=dst[i+3]=0; continue; }
    dst[i]=Math.round((src[i]*sa + dst[i]*da*(1-sa))/oa);
    dst[i+1]=Math.round((src[i+1]*sa + dst[i+1]*da*(1-sa))/oa);
    dst[i+2]=Math.round((src[i+2]*sa + dst[i+2]*da*(1-sa))/oa);
    dst[i+3]=Math.round(oa*255);
  }
}
function gpLyFlat(){
  if(!p) return new Uint8ClampedArray(0);
  gpLySplitAlias();
  gpLySyncActiveFromDoc();
  let out=gpLyBlank(p.width, p.height);
  for(let layer of gpLy.layers){
    if(!layer.visible) continue;
    gpLyBlend(out, layer.pixels, layer.opacity);
  }
  return out;
}
function gpLyCompositeToDisplay(){
  if(!p || !pe || !me) return;
  gpLySplitAlias();
  let flat=gpLyFlat();
  pe.data.set(flat);
  if(me) me.putImageData(pe, 0, 0);
  Y=null;
}
function gpLyAnyDrawingVisible(){
  return gpLy.layers.some(l=>l.visible && l.opacity>0);
}
function gpLyResetFromDoc(saved){
  if(!p) return;
  gpLy.geomUndo=[]; gpLy.geomRedo=[]; gpLy.pixUndo=[]; gpLy.pixRedo=[];
  gpLy.pendingGeom=null;
  if(saved && saved.layers && saved.layers.length){
    gpLy.layers=saved.layers.map((l,i)=>({
      id: l.id || (i===0?"canvas":"layer-"+i),
      name: l.name || (i===0?"Canvas":"Layer "+i),
      pixels: l.pixels,
      opacity: Math.max(0, Math.min(1, l.opacity==null?1:l.opacity)),
      visible: l.visible!==false
    }));
    gpLy.activeId=saved.activeId && gpLyById(saved.activeId) ? saved.activeId : gpLy.layers[0].id;
    gpLy.nextId=saved.nextId || (gpLy.layers.length+1);
  } else {
    let pix=p.pixels.slice();
    gpLy.layers=[gpLyMake("canvas", "Canvas", pix)];
    gpLy.activeId="canvas";
    gpLy.nextId=2;
  }
  gpLyPointDocAtActive();
  gpLyBindDoc();
  gpLyCompositeToDisplay();
  gpLyRender();
}
function gpLySnapshotLayers(){
  gpLySyncActiveFromDoc();
  return {
    width: p.width,
    height: p.height,
    activeId: gpLy.activeId,
    nextId: gpLy.nextId,
    layers: gpLy.layers.map(l=>({id:l.id, name:l.name, opacity:l.opacity, visible:l.visible, pixels:l.pixels.slice()}))
  };
}
function gpLyRestoreSnapshot(snap){
  if(!snap || !p) return;
  p.width=snap.width;
  p.height=snap.height;
  gpLy.layers=snap.layers.map(l=>({id:l.id, name:l.name, opacity:l.opacity, visible:l.visible, pixels:l.pixels.slice()}));
  gpLy.activeId=snap.activeId;
  gpLy.nextId=snap.nextId;
  gpLyPointDocAtActive();
}
function gpLyApplyGeomToOthers(kind, extra){
  let active=gpLyActive();
  for(let layer of gpLy.layers){
    if(layer===active) continue;
    if(kind==="resize") layer.pixels=bn(layer.pixels, extra.ow, extra.oh, extra.nw, extra.nh, extra.anchor|0);
    else if(kind==="scale") layer.pixels=$e(layer.pixels, extra.ow, extra.oh, extra.nw, extra.nh);
    else if(kind==="crop") layer.pixels=wn(layer.pixels, extra.ow, extra.x, extra.y, extra.nw, extra.nh);
    else if(kind==="rotate") layer.pixels=gpRotPix(layer.pixels, extra.ow, extra.oh, extra.cw).pixels;
    else if(kind==="pad") layer.pixels=bn(layer.pixels, extra.ow, extra.oh, extra.nw, extra.nh, 0);
  }
}
function gpLySelect(id, opt={}){
  if(!p) return;
  let layer=gpLyById(id);
  if(!layer) return;
  if(p.hasOpenChange) p.commitChange();
  gpLySyncActiveFromDoc();
  gpLy.activeId=layer.id;
  gpLyPointDocAtActive();
  if(!opt.keepMeasure){
    if(a.tool==="measure") Ri(gpLy.lastDrawTool && gpLy.lastDrawTool!=="measure" ? gpLy.lastDrawTool : "pencil");
  }
  gpLyCompositeToDisplay();
  gpLyRender();
  y();
  if(!opt.silent) C((layer.name||"Layer")+" selected.");
}
function gpLySelectMeasure(){
  if(a.tool!=="measure"){
    if(a.tool && a.tool!=="eyedrop") gpLy.lastDrawTool=a.tool;
    Ri("measure");
  }
  gpLyRender();
}
function gpLyAdd(){
  if(!p) return;
  if(gpLy.layers.length>=16){ C("You can add up to 16 drawing layers."); return; }
  gpLySyncActiveFromDoc();
  let n=gpLy.nextId++;
  let layer=gpLyMake("layer-"+n, "Layer "+n, gpLyBlank(p.width, p.height));
  let idx=gpLy.layers.findIndex(l=>l.id===gpLy.activeId);
  gpLy.layers.splice(idx+1, 0, layer);
  gpLySelect(layer.id, {silent:true});
  C(layer.name+" added.");
}
function gpLyDelete(){
  if(gpLy.layers.length<=1){ C("Keep at least one drawing layer."); return; }
  let layer=gpLyActive();
  if(!layer) return;
  if(layer.id==="canvas" && gpLy.layers.length>1){
    /* Canvas can be deleted if another drawing layer remains. */
  }
  let idx=gpLy.layers.findIndex(l=>l.id===layer.id);
  gpLy.layers.splice(idx, 1);
  let next=gpLy.layers[Math.max(0, idx-1)];
  gpLy.activeId=next.id;
  gpLyPointDocAtActive();
  gpLyCompositeToDisplay();
  gpLyRender();
  y();
  C(layer.name+" deleted.");
}
function gpLyMove(dir){
  let idx=gpLy.layers.findIndex(l=>l.id===gpLy.activeId);
  let j=idx+dir;
  if(idx<0 || j<0 || j>=gpLy.layers.length) return;
  gpLySyncActiveFromDoc();
  let [layer]=gpLy.layers.splice(idx, 1);
  gpLy.layers.splice(j, 0, layer);
  gpLyCompositeToDisplay();
  gpLyRender();
  y();
}
function gpLySetVisible(id, visible){
  let layer=gpLyById(id);
  if(!layer) return;
  layer.visible=!!visible;
  if(id==="canvas") gpMs.canvasVisible=layer.visible;
  gpLyCompositeToDisplay();
  gpLyRender();
  y({view:true});
  C(layer.visible ? layer.name+" shown." : layer.name+" hidden.");
}
function gpLySetOpacity(id, opacity){
  let layer=gpLyById(id);
  if(!layer) return;
  layer.opacity=Math.max(0, Math.min(1, opacity));
  gpLyCompositeToDisplay();
  y({view:true});
}
function gpLyRename(id, name){
  let layer=gpLyById(id);
  if(!layer) return;
  name=String(name||"").trim();
  if(!name) return;
  layer.name=name.slice(0, 40);
  gpLyRender();
}
function gpLyRender(){
  let panel=d("layer-panel");
  if(!panel || gpLy.rendering) return;
  let active=document.activeElement;
  if(active && panel.contains(active) && (active.matches("input[type=range]") || active.matches("input[type=text]"))){
    for(let row of panel.querySelectorAll(".layer-row")){
      let id=row.dataset.layer;
      row.classList.toggle("is-active", id==="measurements" ? gpMsOn() : (!gpMsOn() && id===gpLy.activeId));
    }
    return;
  }
  gpLy.rendering=true;
  gpLySyncActiveFromDoc();
  panel.replaceChildren();
  let measure=document.createElement("div");
  measure.className="layer-row is-overlay"+(gpMsOn()?" is-active":"");
  measure.dataset.layer="measurements";
  measure.innerHTML=`<button type="button" class="layer-eye" id="layer-measure-eye" title="Show or hide the Measurements overlay" aria-label="Measurements overlay visibility">${gpMs.layerVisible?"On":"Off"}</button>
    <div class="layer-name">Measurements<span class="layer-note">Non-destructive overlay</span></div>`;
  panel.append(measure);
  for(let i=gpLy.layers.length-1;i>=0;i--){
    let layer=gpLy.layers[i];
    let row=document.createElement("div");
    row.className="layer-row"+(!gpMsOn() && layer.id===gpLy.activeId?" is-active":"");
    row.dataset.layer=layer.id;
    let eye=document.createElement("button");
    eye.type="button"; eye.className="layer-eye"+(layer.visible?"":" is-off");
    eye.id=layer.id==="canvas"?"layer-canvas-eye":("layer-eye-"+layer.id);
    eye.title="Show or hide "+layer.name;
    eye.setAttribute("aria-label", layer.name+" visibility");
    eye.setAttribute("aria-pressed", layer.visible?"true":"false");
    eye.textContent=layer.visible?"On":"Off";
    let name=document.createElement("div");
    name.className="layer-name";
    name.innerHTML="";
    let title=document.createElement("span");
    title.className="layer-title";
    title.textContent=layer.name;
    let note=document.createElement("span");
    note.className="layer-note";
    note.textContent=layer.id==="canvas"?"Drawing pixels":"Drawing layer";
    name.append(title, note);
    let op=document.createElement("label");
    op.className="layer-opacity";
    op.title=layer.name+" transparency";
    let slider=document.createElement("input");
    slider.type="range"; slider.min="0"; slider.max="100"; slider.step="1";
    slider.value=String(Math.round(layer.opacity*100));
    slider.dataset.layerOpacity=layer.id;
    slider.setAttribute("aria-label", layer.name+" opacity");
    let pct=document.createElement("b");
    pct.textContent=Math.round(layer.opacity*100)+"%";
    op.append(slider, pct);
    row.append(eye, name, op);
    panel.append(row);
  }
  let canvasLayer=gpLyById("canvas");
  if(canvasLayer) gpMs.canvasVisible=!!canvasLayer.visible;
  gpMsSyncLayers();
  gpLy.rendering=false;
}
function gpLyBindPanel(){
  let pane=document.querySelector(".pane-layers");
  if(!pane || pane.dataset.gpLyBound) return;
  pane.dataset.gpLyBound="1";
  let panel=d("layer-panel");
  if(!panel) return;
  let actions=d("layer-actions");
  if(!actions){
    actions=document.createElement("div");
    actions.id="layer-actions";
    actions.className="layer-actions";
    actions.innerHTML=`<button type="button" id="layer-add" title="Add a drawing layer">Add</button>
      <button type="button" id="layer-del" title="Delete the selected drawing layer">Delete</button>
      <button type="button" id="layer-up" title="Move the selected layer up">Up</button>
      <button type="button" id="layer-down" title="Move the selected layer down">Down</button>`;
    panel.before(actions);
  }
  let note=pane.querySelector(".note");
  if(note) note.textContent="Click a drawing layer to paint on it. Opacity and the On/Off button affect that layer only. Measurements stay on top and do not change pixels.";
  pane.addEventListener("click", e=>{
    if(e.target.closest("#layer-add")){ gpLyAdd(); return; }
    if(e.target.closest("#layer-del")){ gpLyDelete(); return; }
    if(e.target.closest("#layer-up")){ gpLyMove(1); return; }
    if(e.target.closest("#layer-down")){ gpLyMove(-1); return; }
    let eye=e.target.closest(".layer-eye");
    if(eye){
      e.preventDefault();
      e.stopPropagation();
      let row=eye.closest(".layer-row");
      if(!row) return;
      if(row.dataset.layer==="measurements"){ gpMsSetLayerVisible(!gpMs.layerVisible); gpLyRender(); return; }
      let layer=gpLyById(row.dataset.layer);
      if(layer) gpLySetVisible(layer.id, !layer.visible);
      return;
    }
    if(e.target.closest(".layer-opacity")) return;
    let row=e.target.closest(".layer-row");
    if(!row) return;
    if(row.dataset.layer==="measurements"){ gpLySelectMeasure(); return; }
    gpLySelect(row.dataset.layer);
  });
  pane.addEventListener("input", e=>{
    let slider=e.target.closest("[data-layer-opacity]");
    if(!slider) return;
    gpLySetOpacity(slider.dataset.layerOpacity, Number(slider.value)/100);
    let b=slider.parentElement && slider.parentElement.querySelector("b");
    if(b) b.textContent=slider.value+"%";
  });
  pane.addEventListener("dblclick", e=>{
    let row=e.target.closest(".layer-row");
    if(!row || row.dataset.layer==="measurements") return;
    let layer=gpLyById(row.dataset.layer);
    if(!layer) return;
    let next=prompt("Layer name", layer.name);
    if(next!=null) gpLyRename(layer.id, next);
  });
}
function gpLyBindDoc(){
  if(!p || gpLy.boundDoc===p) return;
  gpLy.boundDoc=p;
  let origBegin=p.beginChange.bind(p);
  let origCommit=p.commitChange.bind(p);
  let origCancel=p.cancelChange.bind(p);
  let origUndo=p.undo.bind(p);
  let origRedo=p.redo.bind(p);
  let origReplace=p.replaceFrame.bind(p);
  let origExport=p.exportPng.bind(p);
  let origPristine=p.isPristine.bind(p);
  p.beginChange=function(){ gpLySplitAlias(); gpLyPointDocAtActive(); return origBegin(); };
  p.commitChange=function(){
    let ok=origCommit();
    if(ok){
      gpLy.pixUndo.push(gpLy.activeId);
      gpLy.pixRedo.length=0;
      gpLy.geomRedo.length=0;
    }
    gpLySyncActiveFromDoc();
    gpLyCompositeToDisplay();
    return ok;
  };
  p.cancelChange=function(){
    let ok=origCancel();
    gpLySyncActiveFromDoc();
    gpLyCompositeToDisplay();
    return ok;
  };
  p.undo=function(){
    if(p.hasOpenChange) return origUndo();
    let last=p.history.last();
    if(last && last.kind==="geom"){
      let redoSnap=gpLySnapshotLayers();
      let snap=gpLy.geomUndo.pop();
      let ok=origUndo();
      if(ok && snap){
        gpLy.geomRedo.push(redoSnap);
        gpLyRestoreSnapshot(snap);
      }
      return ok;
    }
    let layerId=gpLy.pixUndo[gpLy.pixUndo.length-1];
    if(layerId && gpLyById(layerId) && layerId!==gpLy.activeId) gpLySelect(layerId, {silent:true, keepMeasure:true});
    let ok=origUndo();
    if(ok){
      gpLy.pixRedo.push(gpLy.pixUndo.pop()||gpLy.activeId);
      gpLySyncActiveFromDoc();
    }
    return ok;
  };
  p.redo=function(){
    if(gpLy.geomRedo.length){
      let undoSnap=gpLySnapshotLayers();
      let ok=origRedo();
      if(!ok) return ok;
      let snap=gpLy.geomRedo.pop();
      gpLy.geomUndo.push(undoSnap);
      if(snap) gpLyRestoreSnapshot(snap);
      gpLySyncActiveFromDoc();
      return ok;
    }
    if(gpLy.pixRedo.length){
      let layerId=gpLy.pixRedo[gpLy.pixRedo.length-1];
      if(layerId && gpLyById(layerId) && layerId!==gpLy.activeId) gpLySelect(layerId, {silent:true, keepMeasure:true});
    }
    let ok=origRedo();
    if(!ok) return ok;
    if(gpLy.pixRedo.length) gpLy.pixUndo.push(gpLy.pixRedo.pop());
    gpLySyncActiveFromDoc();
    return ok;
  };
  p.replaceFrame=function(w,h,pixels){
    gpLySyncActiveFromDoc();
    let before=gpLySnapshotLayers();
    let ok=origReplace(w,h,pixels);
    if(!ok){ gpLy.pendingGeom=null; return ok; }
    gpLy.geomUndo.push(before);
    gpLy.geomRedo.length=0;
    gpLy.pixUndo.length=0;
    gpLy.pixRedo.length=0;
    let active=gpLyActive();
    if(active) active.pixels=p.pixels;
    let geom=gpLy.pendingGeom;
    gpLy.pendingGeom=null;
    if(geom) gpLyApplyGeomToOthers(geom.kind, geom);
    else if(before.width!==w || before.height!==h){
      gpLyApplyGeomToOthers("pad", {ow:before.width, oh:before.height, nw:w, nh:h});
    }
    for(let layer of gpLy.layers){
      if(layer.pixels.length!==w*h*4) layer.pixels=gpLyBlank(w,h);
    }
    gpLyPointDocAtActive();
    return ok;
  };
  p.exportPng=async function(compress){
    gpLySyncActiveFromDoc();
    let flat=gpLyFlat();
    let bytes=await kt(flat, p.width, p.height, compress||Bt);
    return gpLyWriteChunk(bytes);
  };
  p.isPristine=function(){
    if(gpLy.layers.length!==1) return false;
    let layer=gpLy.layers[0];
    if(!layer || layer.opacity!==1 || !layer.visible) return false;
    gpLySyncActiveFromDoc();
    return origPristine();
  };
}
async function gpLyInflate(bytes){
  if(typeof DecompressionStream!=="function") return bytes;
  let stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
async function gpLyDeflate(bytes){
  return Bt(bytes);
}
function gpLyEncodeChunkPayload(snap){
  let header={
    v:1,
    width:snap.width,
    height:snap.height,
    activeId:snap.activeId,
    nextId:snap.nextId,
    layers:snap.layers.map(l=>({id:l.id, name:l.name, opacity:l.opacity, visible:l.visible}))
  };
  let json=new TextEncoder().encode(JSON.stringify(header));
  let pixLen=snap.layers.reduce((n,l)=>n+l.pixels.length, 0);
  let raw=new Uint8Array(4+json.length+pixLen);
  new DataView(raw.buffer).setUint32(0, json.length);
  raw.set(json, 4);
  let o=4+json.length;
  for(let layer of snap.layers){ raw.set(layer.pixels, o); o+=layer.pixels.length; }
  return raw;
}
async function gpLyDecodeChunkPayload(raw){
  if(raw.length<4) return null;
  let jsonLen=new DataView(raw.buffer, raw.byteOffset, raw.byteLength).getUint32(0);
  if(jsonLen<2 || 4+jsonLen>raw.length) return null;
  let header=JSON.parse(new TextDecoder().decode(raw.subarray(4, 4+jsonLen)));
  if(!header || header.v!==1 || !Array.isArray(header.layers) || !header.layers.length) return null;
  let w=header.width, h=header.height, need=w*h*4;
  let o=4+jsonLen;
  let layers=[];
  for(let info of header.layers){
    if(o+need>raw.length) return null;
    layers.push({
      id: info.id,
      name: info.name,
      opacity: info.opacity,
      visible: info.visible,
      pixels: new Uint8ClampedArray(raw.subarray(o, o+need))
    });
    o+=need;
  }
  return {width:w, height:h, activeId:header.activeId, nextId:header.nextId, layers};
}
function gpLyFindChunk(bytes){
  if(!bytes || bytes.length<8) return null;
  let n=8;
  while(n+12<=bytes.length){
    let len=(bytes[n]<<24 | bytes[n+1]<<16 | bytes[n+2]<<8 | bytes[n+3])>>>0;
    let type=String.fromCharCode(bytes[n+4], bytes[n+5], bytes[n+6], bytes[n+7]);
    if(n+12+len>bytes.length) return null;
    if(type==="gpLy") return bytes.subarray(n+8, n+8+len);
    if(type==="IEND") break;
    n+=12+len;
  }
  return null;
}
function gpLyWriteChunk(png){
  let snap=gpLySnapshotLayers();
  if(snap.layers.length===1 && snap.layers[0].id==="canvas" && snap.layers[0].opacity===1 && snap.layers[0].visible){
    return png;
  }
  let raw=gpLyEncodeChunkPayload(snap);
  /* Store uncompressed; PNG readers skip unknown ancillary chunks. */
  let chunk=mn("gpLy", raw);
  let out=new Uint8Array(png.length+chunk.length);
  /* Insert before IEND (last 12 bytes). */
  out.set(png.subarray(0, png.length-12), 0);
  out.set(chunk, png.length-12);
  out.set(png.subarray(png.length-12), png.length-12+chunk.length);
  return out;
}
async function gpLyReadSaved(bytes, width, height){
  let chunk=gpLyFindChunk(bytes);
  if(!chunk) return null;
  try{
    let saved=await gpLyDecodeChunkPayload(chunk);
    if(!saved || saved.width!==width || saved.height!==height) return null;
    return saved;
  }catch{
    return null;
  }
}
function gpLyInstall(){
  let origAe=Ae;
  Ae=function(e,t,n){
    origAe(gpClampZoom(e), t, n);
    gpZoomSyncUi();
  };
  let origBr=Br;
  Br=function(){ origBr(); gpZoomSyncUi(); };
  let origDn=Dn;
  Dn=function(){
    origDn();
    if(!p) return;
    gpLyBindDoc();
    if(gpLy.layers.length){
      let active=gpLyActive();
      if(active && (active.pixels.length!==p.width*p.height*4 || p.pixels.length!==p.width*p.height*4)){
        /* Geometry restore already swapped buffers; keep layer pixels. */
      }
      if(p.pixels===pe.data){
        if(active) active.pixels=p.pixels.slice();
        gpLyPointDocAtActive();
      } else gpLySyncActiveFromDoc();
    }
    gpLyCompositeToDisplay();
  };
  let origOe=oe;
  oe=function(){ gpLyCompositeToDisplay(); };
  let origKa=ka;
  ka=function(){ gpLyCompositeToDisplay(); };
  let origTn=Tn;
  Tn=function(){
    origTn.apply(null, arguments);
    gpLyResetFromDoc(null);
  };
  let origKn=Kn;
  Kn=async function(bytes, name){
    let raw=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
    let r=await origKn(raw, name);
    let saved=await gpLyReadSaved(raw, p.width, p.height);
    gpLyResetFromDoc(saved);
    return r;
  };
  let origFt=ft;
  ft=function(w,h,pixels,msg,scale){
    let ow=p.width, oh=p.height;
    if(!gpLy.pendingGeom){
      if(scale) gpLy.pendingGeom={kind:"scale", ow, oh, nw:w, nh:h};
      else gpLy.pendingGeom={kind:"resize", ow, oh, nw:w, nh:h, anchor: typeof xi==="number"?xi:0};
    }
    origFt(w,h,pixels,msg,scale);
    gpLy.pendingGeom=null;
    gpLyCompositeToDisplay();
    gpLyRender();
  };
  let origFi=Fi;
  Fi=function(){
    if(h){
      let x=Math.max(0,h.x), y0=Math.max(0,h.y);
      let r=Math.min(p.width, h.x+h.w)-x, b=Math.min(p.height, h.y+h.h)-y0;
      if(r>0 && b>0) gpLy.pendingGeom={kind:"crop", ow:p.width, oh:p.height, x, y:y0, nw:r, nh:b};
    }
    origFi();
  };
  nr=function(){
    h?.floating&&ne();
    let flat=gpLyFlat();
    let box=Qo(flat, p.width, p.height);
    if(!box){ C("The image is fully transparent."); return; }
    if(box.x===0 && box.y===0 && box.w===p.width && box.h===p.height){ C("Nothing to trim."); return; }
    gpLy.pendingGeom={kind:"crop", ow:p.width, oh:p.height, x:box.x, y:box.y, nw:box.w, nh:box.h};
    ft(box.w, box.h, wn(p.pixels, p.width, box.x, box.y, box.w, box.h), `Trimmed to ${box.w}\xD7${box.h}.`);
  };
  let origPi=Pi;
  Pi=function(){
    gpLy.pendingGeom=null;
    origPi();
  };
  let origVa=Va;
  Va=function(e,t,n){
    let dx=e.sx!=null?(t.x-e.sx)/a.zoom:0, dy=e.sy!=null?(t.y-e.sy)/a.zoom:0, hd=e.handle;
    let qx=e.sx!=null?(hd.includes("w")?dx:hd.includes("e")?e.baseW+dx:t.x):t.x;
    let qy=e.sy!=null?(hd.includes("n")?dy:hd.includes("s")?e.baseH+dy:t.y):t.y;
    let o=Ro(e.baseW, e.baseH, hd, qx, qy, n);
    gpLy.pendingGeom={kind:"resize", ow:e.baseW, oh:e.baseH, nw:o.w, nh:o.h, anchor:o.anchor};
    origVa(e,t,n);
  };
  let origRotate=gpRotate;
  gpRotate=function(cw){
    if(!h) gpLy.pendingGeom={kind:"rotate", ow:p.width, oh:p.height, cw:!!cw};
    origRotate(cw);
    gpLyCompositeToDisplay();
  };
  let origCi=Ci;
  Ci=function(x,y){
    if(h?.floating && h.pixels && Ut(x,y)) return origCi(x,y);
    if(!p || x<0||y<0||x>=p.width||y>=p.height) return origCi(x,y);
    let flat=gpLyFlat();
    let i=(y*p.width+x)*4;
    return [flat[i], flat[i+1], flat[i+2], flat[i+3]];
  };
  let origWo=wo;
  wo=function(pixels, w, h){
    if(p && pixels===p.pixels) pixels=gpLyFlat();
    return origWo(pixels, w, h);
  };
  let origVt=vt;
  vt=function(pixels){
    if(p && pixels===p.pixels) pixels=gpLyFlat();
    return origVt(pixels);
  };
  let origAi=ai;
  ai=function(e,t){
    if(!p) return origAi(e,t);
    let saved=p.pixels;
    p.pixels=gpLyFlat();
    try{ return origAi(e,t); }
    finally{ p.pixels=saved; }
  };
  let origLoupe=gpMsDrawLoupe;
  gpMsDrawLoupe=function(){
    if(!p) return origLoupe();
    let saved=p.pixels;
    p.pixels=gpLyFlat();
    try{ return origLoupe(); }
    finally{ p.pixels=saved; }
  };
  let origMsPng=gpMsExportPng;
  gpMsExportPng=async function(){
    if(!p) return origMsPng();
    let saved=p.pixels;
    p.pixels=gpLyFlat();
    try{ return await origMsPng(); }
    finally{ p.pixels=saved; }
  };
  gpMsHideCanvasIfNeeded=function(){
    if(gpLyAnyDrawingVisible() || !Re || !p) return;
    let e=Re, t=we();
    let n=Ot(), o=Wt();
    let [i,r]=Me(-a.panX, -a.panX+n*a.zoom, t), [l,c]=Me(-a.panY, -a.panY+o*a.zoom, t);
    e.save();
    e.beginPath(); e.rect(i, l, r, c); e.clip();
    if(a.bgMode==="magenta"){ e.fillStyle="#FF00FF"; e.fillRect(i,l,r,c); }
    else if(a.bgMode==="custom"){ e.fillStyle=a.bgCustom||"#808080"; e.fillRect(i,l,r,c); }
    else Ea(e, i, l, r, c);
    e.restore();
  };
  let origSyncLayers=gpMsSyncLayers;
  gpMsSyncLayers=function(){
    origSyncLayers();
    gpLyBindPanel();
  };
  let origInject=gpMsInject;
  gpMsInject=function(){
    origInject();
    gpLyBindPanel();
    gpLyRender();
  };
  let origRi=Ri;
  Ri=function(tool){
    if(tool && tool!=="measure" && tool!=="eyedrop") gpLy.lastDrawTool=tool;
    origRi(tool);
    gpLyRender();
  };
  let origMsUp=gpMsPointerUp;
  gpMsPointerUp=function(e){
    let handled=origMsUp(e);
    try{ d("view")?.releasePointerCapture?.(e.pointerId); }catch{}
    return handled;
  };
  if(p) gpLyResetFromDoc(null);
  gpZoomSyncUi();
}
function gpLyAttachApi(){
  if(!window.__sprite) return;
  window.__sprite.layers={
    state:()=>({
      activeId: gpLy.activeId,
      measure: gpMsOn(),
      layers: gpLy.layers.map(l=>({id:l.id, name:l.name, opacity:l.opacity, visible:l.visible}))
    }),
    add: gpLyAdd,
    select: gpLySelect,
    selectMeasure: gpLySelectMeasure,
    remove: gpLyDelete,
    setOpacity: gpLySetOpacity,
    setVisible: gpLySetVisible,
    rename: gpLyRename,
    composite: gpLyFlat,
    zoomMin: 0.1
  };
  window.__sprite.flatPixels=gpLyFlat;
}
