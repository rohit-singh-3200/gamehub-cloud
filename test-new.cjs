const assert=require('node:assert/strict'),vm=require('node:vm');
const src=require('fs').readFileSync(__dirname+'/src/main.js','utf8');
const calls=[],cache=new Map();
const ctx={games:[{id:1,name:'Old'},{id:2,name:'New',steam_id:420}],scanButton:{},
document:{createElement:()=>({replaceChildren(){}})},
localStorage:{getItem:k=>cache.get(k),setItem:(k,v)=>cache.set(k,v)},
invoke:async(cmd,args)=>{
 calls.push([cmd,args.id]);
 if(cmd==='installed_steam_id')return null;
 if(cmd==='search_store')return [];
 if(cmd==='search_community')return [{id:'777',name:'Example Game 4™'}];
 if(cmd==='save_match'){assert.equal(args.appId,777);return true;}
 return {};
}};
vm.runInNewContext(src.slice(src.indexOf('let overviewTimer'),src.indexOf('let overviewSelection'))+
src.slice(src.indexOf('function normalizeTitle'),src.indexOf('const choices = byId')),ctx);
(async()=>{
assert.equal(await ctx.prepareImports([[2,420]]),1);
assert.deepEqual(calls,[['steam_info',420],['steam_reviews',420]]);
calls.length=0;
assert.equal(await ctx.prepareImports([]),0);
assert.deepEqual(calls,[]);
const manual={id:3,name:'ExampleGame4.exe'};
assert.equal(await ctx.prepareNew(manual),true);
assert.equal(manual.metadata_id,777);
assert.equal(calls.filter(([cmd])=>cmd==='save_match').length,1);
calls.length=0;
assert.equal(await ctx.resolveOverviewId(manual),777);
assert.deepEqual(calls,[]);
console.log('New imports, empty rescan, manual lookup, saved ID reuse passed');
})().catch(e=>{console.error(e);process.exitCode=1});
