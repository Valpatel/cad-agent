// A dedicated classic worker allows the LGPL OCCT build to be replaced.
// Terminating this worker cancels parsing and releases its WASM memory.
// It can report what one import consumed and produced (#889): always when the import fails, and with the model when
// the page asks (`data.evidence`). An ordinary successful open keeps a few numbers and hashes nothing.

// Emscripten's growMemory swallows a refused WebAssembly.Memory.grow, and the reader then goes on after a failed
// allocation: it can trap, or return different geometry as a success. This only watches; the result is passed on.
const memory={startBytes:null,endBytes:null,growthAttempts:0,growthRefused:0,growth:[]};
const nativeGrow=WebAssembly.Memory.prototype.grow;
WebAssembly.Memory.prototype.grow=function(pages){
  const entry={pages};memory.growthAttempts++;if(memory.growth.length<32)memory.growth.push(entry);
  try{const before=nativeGrow.call(this,pages);entry.bytes=this.buffer.byteLength;return before;}
  catch(error){memory.growthRefused++;entry.refused=String(error?.message||error);throw error;}
};
const digest=async view=>{
  if(!view)return null;
  const bytes=view.byteLength;
  if(!self.crypto?.subtle)return{bytes,sha256:null,unavailable:'SHA-256 needs a secure context'};
  try{return{bytes,sha256:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',view)),n=>n.toString(16).padStart(2,'0')).join('')};}
  catch(error){return{bytes,sha256:null,unavailable:String(error?.message||error)};}
};
/** Hashed after the import, from the same buffer the importer was given and the arrays it returned. */
async function collectEvidence({input,occt,importer,result,messages,failure}){
  memory.endBytes=occt?.HEAPU8?.buffer.byteLength??null;
  const meshes=[];
  for(const mesh of Array.isArray(result?.meshes)?result.meshes:[]){
    const positions=mesh.attributes?.position?.array,indices=mesh.index?.array;
    meshes.push({vertices:(positions?.length??0)/3,triangles:(indices?.length??0)/3,positions:await digest(positions),indices:await digest(indices),
      faceRanges:(mesh.brep_faces||[]).map(face=>[face.first,face.last])});
  }
  return{schema:'cad-agent.step-evidence/1',input:await digest(input),importer:{...importer,success:result?.success??null},memory,meshes,messages,failure};
}
/** The record must never replace or hold up the answer it describes. */
async function evidenceFor(details){
  let timer;
  try{return await Promise.race([collectEvidence(details),new Promise(done=>{timer=setTimeout(()=>done({schema:'cad-agent.step-evidence/1',unavailable:'the record took more than 2 s'}),2000);})]);}
  catch(error){return{schema:'cad-agent.step-evidence/1',unavailable:String(error?.message||error)};}
  finally{clearTimeout(timer);}
}
onmessage=async({data})=>{
  const importer={state:'not called'},messages=[];let input=null,occt=null,result=null;
  try{
    const asset=path=>{const url=new URL(path,self.location.href);url.search=new URL(self.location.href).search;return url.href;};
    const {validateModel,transferBuffers,MAX_TRIANGLES}=await import(asset('./file-geometry.js'));
    postMessage({phase:'Loading the STEP reader…'});
    const {default: createStepReader} = await import(asset('../vendor/occt-import-js/occt-import-js.js'));
    occt=await createStepReader({locateFile:name=>asset('../vendor/occt-import-js/'+name),print:()=>{},printErr:text=>{if(messages.length<20)messages.push(String(text).slice(0,300));}});
    memory.startBytes=occt.HEAPU8.buffer.byteLength;
    postMessage({phase:'Triangulating the original STEP surfaces…'});
    input=new Uint8Array(data.buffer);
    importer.state='threw';   // unless the next call returns
    result=occt.ReadStepFile(input,{linearUnit:'millimeter',linearDeflectionType:'bounding_box_ratio',linearDeflection:.001,angularDeflection:.2});
    importer.state='returned';
    if(!result?.success||!result.meshes?.length)throw new Error('The STEP reader could not find displayable surfaces in this file.');
    const meshes=result.meshes.map(mesh=>{
      const materials=[{color:mesh.color||[.68,.73,.77],opacity:1}],groups=[];
      const indices=mesh.index?.array;
      if(!indices?.length||indices.length%3||indices.length>MAX_TRIANGLES*3)throw new Error('The STEP surface exceeds the preview triangle limit or has invalid indices.');
      const triangleMaterials=new Uint32Array(indices.length/3);
      for(const face of mesh.brep_faces||[]){
        if(!face.color)continue;
        let index=materials.findIndex(m=>m.color.every((n,i)=>n===face.color[i]));
        if(index<0){index=materials.length;materials.push({color:face.color,opacity:1});}
        if(!Number.isInteger(face.first)||!Number.isInteger(face.last)||face.first<0||face.last<face.first||face.last>=triangleMaterials.length)throw new Error('The STEP reader returned invalid face ranges.');
        triangleMaterials.fill(index,face.first,face.last+1);
      }
      if(materials.length>1){let start=0;for(let i=1;i<=triangleMaterials.length;i++)if(i===triangleMaterials.length||triangleMaterials[i]!==triangleMaterials[start]){groups.push({start:start*3,count:(i-start)*3,materialIndex:triangleMaterials[start]});start=i;}}
      return{name:mesh.name,positions:mesh.attributes?.position?.array,normals:mesh.attributes?.normal?.array,indices,materials,groups};
    });
    const model=validateModel({meshes,format:'STEP',unit:'millimeter',unitNote:'STEP units converted to millimeters',warnings:[]});
    // Before the transfer: it detaches these arrays.
    const evidence=data.evidence?await evidenceFor({input,occt,importer,result,messages,failure:null}):undefined;
    postMessage({model,evidence},transferBuffers(model));
  }catch(error){
    const failure={name:error?.name??null,message:String(error?.message||error).slice(0,1000),stack:String(error?.stack||'').slice(0,4000)};
    postMessage({error:error?.message||'The STEP file could not be decoded.',evidence:await evidenceFor({input:input??(data.buffer&&new Uint8Array(data.buffer)),occt,importer,result,messages,failure})});
  }
};
