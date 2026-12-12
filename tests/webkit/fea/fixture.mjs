/** Ordinary illustrative triangle in the native FEA case format. */
const pack=(dtype,data)=>({dtype,b64:Buffer.from(new ({float32:Float32Array,uint32:Uint32Array,uint8:Uint8Array}[dtype])(data).buffer).toString('base64')});
export const fixture={format:'cadagent-fea-viewer',name:'Theme fixture',size_mm:100,bounds_mm:[[0,0,0],[100,20,10]],
  material:{name:'Illustrative',strength_mpa:10},result:{safety_factor:2},failure:{design_stress_mpa:5,first_failure_factor:2,max_load_factor:3},
  surface:{vertices:3,triangles:1,positions:pack('float32',[0,0,0,100,0,0,0,20,10]),index:pack('uint32',[0,1,2]),
    displacement:pack('float32',[0,0,0,0,0,-.1,0,0,-.05]),von_mises:pack('float32',[5,5,5]),tri_von_mises:pack('float32',[5]),flags:pack('uint8',[1,0,0])},
  hot_spots:[{position:[20,5,2.5],normal:[0,0,1],stress_mpa:5,of_strength:.5,fails_at:2,hint:'Illustrative sample'}],
  assumptions:'Synthetic rendering fixture, not a physical result.'};
