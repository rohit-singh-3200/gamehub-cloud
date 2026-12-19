const assert=require("node:assert/strict"),vm=require("node:vm");
const src=require("node:fs").readFileSync(__dirname+"/src/main.js","utf8");
const cache=new Map(),calls=[];
const ctx={localStorage:{getItem:k=>cache.get(k),setItem:(k,v)=>cache.set(k,v)},
 invoke:async(cmd,args)=>{
 calls.push(cmd);
 if(cmd==="installed_steam_id")return args.id===2?111:null;
 if(cmd==="search_store") {
 assert.equal(args.title,"Assassin's Creed Odyssey");
 return [{id:222,name:"Assassin’s Creed® Odyssey"},{id:444,name:"Assassin's Creed Odyssey DLC"}];
 }
 throw Error(cmd);
 }};
vm.runInNewContext(src.slice(src.indexOf("function uniqueStoreId"),src.indexOf("let overviewSelection"))+
src.slice(src.indexOf("function normalizeTitle"),src.indexOf("const choices = byId")),ctx);
(async()=>{
assert.equal(await ctx.resolveOverviewId({steam_id:123}),123);
assert.equal(calls.length,0);
assert.equal(await ctx.resolveOverviewId({id:2,name:"Game"}),111);
assert.equal(await ctx.resolveOverviewId({id:3,name:"ACValhalla.exe"}),2208920);
assert.equal(await ctx.resolveOverviewId({id:5,name:"ACOdyssey.exe"}),222);
assert.equal(await ctx.resolveOverviewId({id:5,name:"ACOdyssey.exe"}),222);
assert.equal(await ctx.resolveOverviewId({id:4,name:"Launcher"}),null);
assert.equal(calls.filter(c=>c==="search_store").length,1);
assert.equal(ctx.uniqueStoreId([{id:123,name:"One"},{id:456,name:"One"}],"One"),null);
assert.equal(ctx.uniqueStoreId([{id:123,name:"One II"}],"One"),null);
console.log("Auto-match tests passed");
})().catch(e=>{console.error(e);process.exitCode=1});
