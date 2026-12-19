const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(__dirname+'/src/main.js','utf8');
const context = {
    games:[{id:2,name:'Two'}], scanButton:{}, selectedGame:null,
    normalizeTitle:s=>s.toLowerCase(), canvasFor:async()=>({toDataURL:()=> 'jpeg'}),
    invoke:async (cmd,{id})=>{
        if(cmd==='steam_heroes') return id===20 ? [] : [{url:'hero'}];
        if(cmd==='search_titles') return [{id:22,name:'Two'}];
        if(cmd==='heroes') {assert.equal(id,22); return [{url:'fallback'}];}
        assert.equal(cmd,'cache_steam_banner');
        return id!==3;
    }
};
vm.runInNewContext(source.slice(source.indexOf('async function fillSteamBanners'),source.indexOf('scanButton.onclick')),context);
(async()=>{
    const result=await context.fillSteamBanners([[1,10],[2,20],[3,30]]);
    assert.equal(result.saved,2);
    assert.equal(result.issue,'');
    let calls=0;
    context.invoke=async()=>{calls++;throw Error('rate limit')};
    assert.match((await context.fillSteamBanners([[1,10],[2,20]])).issue,/limit/);
    assert.equal(calls,1);
    console.log('Banner queue tests passed');
})().catch(e=>{console.error(e);process.exitCode=1});
