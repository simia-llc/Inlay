// Bounded classic ZIP reader: STORE/DEFLATE, UTF-8/ASCII names, no ZIP64/encryption.
// No size caps by default (Inlay packages can be any size the transfer store admits); callers may still pass budgets.
// Path and digest checks (safePath, sha256) live in package-integrity.mjs.
import { safePath } from './package-integrity.mjs';
export const ZIP_LIMITS = Object.freeze({archive:Number.MAX_SAFE_INTEGER,expanded:Number.MAX_SAFE_INTEGER,entry:Number.MAX_SAFE_INTEGER,entries:65535});
export function crc32(bytes){let c=0xffffffff;for(const b of bytes){c^=b;for(let n=0;n<8;n++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;}
export async function readZip(input, limits=ZIP_LIMITS, signal){
  limits={...ZIP_LIMITS,...limits};
  for(const key of Object.keys(ZIP_LIMITS))if(!Number.isSafeInteger(limits[key])||limits[key]<1)throw Error('Invalid ZIP safety budget: '+key);
  const bytes=input instanceof Uint8Array?input:new Uint8Array(input);const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const fail=m=>{throw Error('PACKAGE_INVALID: '+m);};
  const check=()=>{if(signal?.aborted)throw signal.reason??Error('Package load canceled');};
  const need=(p,n)=>{if(p<0||n<0||p+n>bytes.length)fail('truncated archive');};
  const u16=p=>{need(p,2);return view.getUint16(p,true);},u32=p=>{need(p,4);return view.getUint32(p,true);};
  check();if(bytes.length>limits.archive||bytes.length<22)fail('archive size');
  let end=-1;for(let p=bytes.length-22;p>=Math.max(0,bytes.length-65557);p--)if(u32(p)===0x06054b50&&p+22+u16(p+20)===bytes.length){end=p;break;}
  if(end<0)fail('missing directory');
  const count=u16(end+10),size=u32(end+12),start=u32(end+16);
  if(u16(end+4)||u16(end+6)||u16(end+8)!==count||count<1||count>limits.entries||start+size!==end)fail('directory bounds or multi-disk');
  const files=new Map(),names=new Set(),ranges=[];let p=start,total=0;
  for(let i=0;i<count;i++){
    check();if(u32(p)!==0x02014b50)fail('directory signature');need(p,46);
    const flags=u16(p+8),method=u16(p+10),crc=u32(p+16),compressed=u32(p+20),expanded=u32(p+24),nl=u16(p+28),
      el=u16(p+30),cl=u16(p+32),local=u32(p+42),mode=u32(p+38)>>>16;
    if(flags&~0x0800||![0,8].includes(method)||u16(p+34)||el||expanded>limits.entry||compressed>limits.archive||(mode&0xf000)===0xa000)
      fail('unsupported flags/type/method/size');
    need(p+46,nl+el+cl);const name=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(p+46,p+46+nl));
    if(!safePath(name)||names.has(name.toLowerCase()))fail('unsafe/duplicate path');names.add(name.toLowerCase());
    if(u32(local)!==0x04034b50||u16(local+6)!==flags||u16(local+8)!==method||u32(local+14)!==crc||u32(local+18)!==compressed||u32(
      local+22
    )!==expanded)
      fail('local/central mismatch');
    const ln=u16(local+26),le=u16(local+28);if(le)fail('extra fields unsupported');need(local+30,ln+le);
    if(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(local+30,local+30+ln))!==name)fail('local filename mismatch');
    const offset=local+30+ln+le,finish=offset+compressed;
    if(finish>start||ranges.some(([a,b])=>local<b&&finish>a))fail('overlapping entry');
    ranges.push([local,finish]);
    if((total+=expanded)>limits.expanded)fail('expanded budget');
    const raw=bytes.subarray(offset,finish);let output;
    if(method===0){if(compressed!==expanded)fail('STORE size');output=raw.slice();}
    else {
      if(typeof DecompressionStream!=='function')throw Error('UNSUPPORTED: browser DEFLATE unavailable');
      const reader=new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();let length=0;const chunks=[];
      try{
        for(;;){
          check();
          const {value,done}
          =await reader.read();
          if(done)break;
          length+=value.length;
          if(length>expanded||length>limits.entry)fail('actual extraction budget');
          chunks.push(value);
        }
      }catch(e){
        await reader.cancel().catch(()=>{});
        throw e;
      }finally{
        reader.releaseLock();
      }
      output=new Uint8Array(length);let at=0;for(const chunk of chunks){output.set(chunk,at);at+=chunk.length;}
    }
    if(output.length!==expanded||crc32(output)!==crc)fail('length/CRC mismatch');
    files.set(name,output);p+=46+nl+el+cl;
  }
  if(p!==end)fail('directory length');check();return files;
}
