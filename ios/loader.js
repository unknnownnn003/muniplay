const files=/*FILES*/;
const base='/game-assets/';
window.muniplayAssets=true;
window.libraryOnly=location.hash==='#library';
const originalFetch=window.fetch.bind(window);
window.fetch=async (input,init)=>{
  if(typeof input!=='string'||!input.startsWith(base))return originalFetch(input,init);
  const path=input.slice(base.length);
  if(!Object.hasOwn(files,path))return new Response(null,{status:404});
  init?.signal?.throwIfAborted();
  const payload=await new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src=files[path];
    script.onerror=()=>{script.remove();reject(new Error(path))};
    script.onload=()=>{resolve(script.payload);script.payload=null;script.remove()};
    document.head.append(script);
  });
  const data=atob(payload);
  const bytes=new Uint8Array(data.length);
  for(let i=0;i<data.length;i++)bytes[i]=data.charCodeAt(i);
  const type=path.endsWith('.png')?'image/png':path.endsWith('.audio.json')?'audio/mpeg':path.endsWith('.json')?'application/json':'application/octet-stream';
  return new Response(bytes,{headers:{'Content-Type':type}});
};
const src=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src');
const urls=new Map();
Object.defineProperty(HTMLImageElement.prototype,'src',{...src,set(value){
  if(!String(value).startsWith(base))return src.set.call(this,value);
  if(!urls.has(value))urls.set(value,fetch(value).then(r=>r.blob()).then(b=>URL.createObjectURL(b)));
  urls.get(value).then(url=>src.set.call(this,url));
}});
