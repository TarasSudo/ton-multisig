// The search from search.ts on the graphics card, for long endings. Every found number is checked again by @ton/core.
import {K, IV, block, compress, type Job} from './search';

const round = (kw: string, i: number, schedule: boolean) => `{
  ${schedule ? `if(n!=0u){let x=w[${(i + 1) % 16}];let y=w[${(i + 14) % 16}];
    w[${i}]+=(rot(x,7u)^rot(x,18u)^(x>>3u))+w[${(i + 9) % 16}]+(rot(y,17u)^rot(y,19u)^(y>>10u));}` : ''}
  let t=h+(rot(e,6u)^rot(e,11u)^rot(e,25u))+(g^(e&(f^g)))+${kw};
  let u=(rot(a,2u)^rot(a,13u)^rot(a,22u))+((a&b)|(c&(a|b)));
  h=g;g=f;f=e;e=d+t;d=c;c=b;b=a;a=t+u;}`;
const sha = (name: string, args: string, kw: (i: number) => string, schedule: boolean) => `
fn ${name}(s:array<u32,8>${args})->array<u32,8>{
  ${schedule ? 'var w=m;' : ''}
  var a=s[0];var b=s[1];var c=s[2];var d=s[3];var e=s[4];var f=s[5];var g=s[6];var h=s[7];
  for(var n=0u;n<64u;n+=16u){${Array.from({length: 16}, (_, i) => round(kw(i), i, schedule)).join('\n')}}
  return array<u32,8>(s[0]+a,s[1]+b,s[2]+c,s[3]+d,s[4]+e,s[5]+f,s[6]+g,s[7]+h);
}`;
const list = (x: Int32Array) => [...x].map(y => (y >>> 0) + 'u').join(',');

// p: 0 inner block, 16 rounds of the second inner block, 80 and 96 outer blocks, 112 wanted characters, 128 their count, 129 number.
const shader = `
@group(0) @binding(0) var<storage,read> p:array<u32>;
@group(0) @binding(1) var<storage,read_write> found:atomic<u32>;
const K=array<u32,64>(${list(K)});
const IV=array<u32,8>(${list(IV)});
fn rot(x:u32,n:u32)->u32{return (x>>n)|(x<<(32u-n));}
${sha('hash', ',m:array<u32,16>', i => `K[n+${i}u]+w[${i}]`, true)}
${sha('fixed', '', i => `p[16u+n+${i}u]`, false)}
fn fits(i:u32,v:u32)->bool{return v==p[112u+2u*i]||v==p[113u+2u*i];}
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id:vec3u){
  let lo=p[130]+id.x;
  let hi=p[129]+u32(lo<p[130]);
  var m:array<u32,16>;
  for(var i=0u;i<16u;i++){m[i]=p[i];}
  m[6]|=hi>>16u;m[7]=(hi<<16u)|(lo>>16u);m[8]|=lo<<16u;
  let d=fixed(hash(IV,m));
  for(var i=0u;i<16u;i++){m[i]=p[80u+i];}
  m[9]|=d[0]>>24u;
  for(var i=0u;i<6u;i++){m[10u+i]=(d[i]<<8u)|(d[i+1u]>>24u);}
  var z:array<u32,16>;
  for(var i=0u;i<16u;i++){z[i]=p[96u+i];}
  z[0]=(d[6]<<8u)|(d[7]>>24u);z[1]|=d[7]<<8u;
  let r=hash(hash(IV,m),z);
  let count=p[128];
  for(var i=3u;i<count;i++){if(!fits(i,(r[7]>>(6u*i-16u))&63u)){return;}}
  var crc=0u;
  for(var i=0u;i<34u;i++){
    var byte=0u;
    if(i==0u){byte=0x11u;}else if(i>1u){byte=(r[(i-2u)/4u]>>(24u-8u*((i-2u)%4u)))&255u;}
    var t=(crc>>8u)^byte;t^=t>>4u;
    crc=((crc<<8u)^(t<<12u)^(t<<5u)^t)&0xffffu;
  }
  let tail=(r[7]<<16u)|crc;
  for(var i=0u;i<min(count,3u);i++){if(!fits(i,(tail>>(6u*i))&63u)){return;}}
  atomicMin(&found,id.x);
}`;

export type Finder = {find: (from: number) => Promise<{count: number; found: number}>; stop: () => void};

/** Null when the browser has no graphics card to offer. */
export async function gpuFinder(job: Job): Promise<Finder | null> {
  const gpu = (navigator as any).gpu;
  const adapter = await gpu?.requestAdapter({powerPreference: 'high-performance'});
  if (!adapter || adapter.info?.isFallbackAdapter) return null;
  const device = await adapter.requestDevice();
  const pipeline = await device.createComputePipelineAsync({
    layout: 'auto', compute: {module: device.createShaderModule({code: shader}), entryPoint: 'main'},
  });
  const inner = block(job.inner), outer = block(job.outer), data = new Uint32Array(132);
  for (let i = 0; i < 16; i++) {
    data[i] = inner.getUint32(4 * i);
    data[80 + i] = outer.getUint32(4 * i);
    data[96 + i] = outer.getUint32(64 + 4 * i);
  }
  // Clear the places of the number and of the inner hash.
  data[6] &= 0xffff0000; data[7] = 0; data[8] &= 0xffff;
  data[89] &= 0xffffff00; data.fill(0, 90, 96); data[96] = 0; data[97] &= 0xff;
  // The second inner block never changes, so its rounds are prepared once.
  data.set(compress(new Int32Array(8), inner, 64).map((x, i) => x + K[i] | 0), 16);
  data.set(job.want.flat(), 112);
  data[128] = job.want.length;

  // Usage flags: 128 storage, 8 copy destination, 4 copy source, 1 map for reading.
  const params = device.createBuffer({size: data.byteLength, usage: 128 | 8});
  const result = device.createBuffer({size: 4, usage: 128 | 8 | 4});
  const output = device.createBuffer({size: 4, usage: 1 | 8});
  const group = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0), entries: [{binding: 0, resource: {buffer: params}}, {binding: 1, resource: {buffer: result}}],
  });
  let groups = 256;
  return {
    stop: () => device.destroy(),
    find: async from => {
      const began = performance.now(), count = groups * 256;
      data[129] = Math.floor(from / 4294967296);
      data[130] = from >>> 0;
      device.queue.writeBuffer(params, 0, data);
      device.queue.writeBuffer(result, 0, new Uint32Array([0xffffffff]));
      const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(groups);
      pass.end();
      encoder.copyBufferToBuffer(result, 0, output, 0, 4);
      device.queue.submit([encoder.finish()]);
      await output.mapAsync(1);
      const index = new Uint32Array(output.getMappedRange())[0];
      output.unmap();
      // Short portions keep the screen smooth on weak cards.
      const time = performance.now() - began;
      if (time < 25) groups = Math.min(65535, groups * 2);
      else if (time > 60) groups = Math.max(16, groups >> 1);
      return {count, found: index === 0xffffffff ? -1 : from + index};
    },
  };
}
