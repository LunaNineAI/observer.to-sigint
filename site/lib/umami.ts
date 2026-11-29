export function marketingConfigSource(host: string, websiteId: string): string {
  const config = {
    websiteId,
    hostUrl: host,
    excludeSearch: true,
    excludeHash: true,
    performance: true,
    errors: true,
  }
  return `window.umamiConfig=${JSON.stringify(config)};window.umamiConfig.beforeSend=function(type,payload){return (${BEFORE_SEND})(type,payload,false)};`
}

const BEFORE_SEND = `function(type,payload,embed){
  var QUERY=/[?#][^\\s'")\\]]*/g;
  function pathOnly(value){
    try { var url=new URL(value,"https://observer.to"); return url.pathname||"/"; }
    catch(e){ var cut=String(value).split("?")[0].split("#")[0]; return cut||"/"; }
  }
  function scrub(value,depth){
    if(!value||typeof value!=="object"||depth>4) return;
    var entries=Object.entries(value);
    for(var i=0;i<entries.length;i++){
      var key=entries[i][0];
      var item=entries[i][1];
      if(typeof item==="string") value[key]=item.replace(QUERY,"");
      else if(item&&typeof item==="object") scrub(item,depth+1);
    }
  }
  if(embed||!payload||typeof payload!=="object") return false;
  var next=Object.assign({},payload);
  if(next.hostname==="127.0.0.1"||next.hostname==="localhost") next.hostname="observer.to";
  if(typeof next.url==="string") next.url=pathOnly(next.url);
  if(type==="error") scrub(next,0);
  return next;
}`
