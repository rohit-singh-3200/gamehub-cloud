const fs=require("node:fs"), vm=require("node:vm"), assert=require("node:assert/strict");
const ids=new Map(), elements=[];
class Element {
    constructor(tag){
        this.tag=tag;this.value="";this.children=[];this.classList={toggle(){}};
        this.style={};this.previousElementSibling={};this.textContent="";this.isConnected=true;
        elements.push(this);
    }
    set innerHTML(value){for(const [,id] of value.matchAll(/id="(.+?)"/g))ids.set(id,new Element(id));this.value=value}
    append(...children){this.children.push(...children)}
    replaceChildren(...children){this.children=children;this.textContent=""}
    setAttribute(k,v){this[k]=v}
    click(){return this.onclick?.()}
    focus(){this.focused=true}
    remove(){this.isConnected=false}
    before(){} after(){} addEventListener(){}
    showModal(){this.open=true}
    close(){this.open=false;this.onclose?.()}
    toDataURL(){return "data:image/jpeg;base64,AA=="}
    getContext(){return {drawImage(){}}}
}
const html = fs.readFileSync(__dirname+"/src/index.html","utf8");
for (const [,tag,id] of html.matchAll(/<([a-z0-9]+)[^>]* id="([^"]+)"/g)) ids.set(id,new Element(tag));
const get=id=>{assert.ok(ids.has(id),"Missing element "+id);return ids.get(id)};
const tabs=new Element('div');
const body=new Element("body");
const ctx={window:{},setTimeout,clearTimeout,Image:Element,Blob,console,structuredClone,document:{
    head:new Element("head"),body,createElement:t=>new Element(t),
    getElementById:get,querySelector:q=>q===".tabs"?tabs:null,addEventListener(){}},localStorage:new Map(),
    createImageBitmap:async()=>({width:100,height:100,close(){}})};
ctx.localStorage.getItem=ctx.localStorage.get;
ctx.localStorage.setItem=ctx.localStorage.set;
ctx.window=ctx;
const {test}=require("node:test");
const rows=[{id:1,name:"My title",provider:"Steam",steam:true,steam_id:44,favourite:true}];
const calls=[];
const paths=["D:/Games/Far Cry 4/bin/FarCry4.exe","E:/Games/GTA V/GTA5_Enhanced.exe",
  "F:/Games/Other/bin/Game.exe","D:/Games/Unins000.exe","F:/Games/Star/Star.exe","F:/Games/Star/Star-Win64-Shipping.exe"];
let mode="first", deferred, listener;
ctx.__TAURI__={event:{listen:async(name,handler)=>{
    assert.equal(name,"scan-progress");listener=handler;return ()=>{listener=null};
}},core:{invoke:async(cmd,args={})=>{
    calls.push({cmd,args});
    switch(cmd) {
        case "get_games":return structuredClone(rows);
        case "get_banner":return null;
        case "scan_all":{
            listener({payload:"Checking E:"});
            if(mode==="error")throw Error("Drive unavailable");
            if(mode==="slow")return new Promise(r=>{deferred=r});
            const first=mode==="first";
            if(first)rows.push({id:2,name:"Far Cry 4",provider:"Ubisoft"});
            return {sources:["Steam","Epic","Ubisoft","GOG"].map(name=>({name,added:name==="Ubisoft"&&first?[2]:[],
                existing:name==="Steam"?1:0,skipped:0,issue:name==="Epic"?"Missing records":null})),
                local:{paths:first?paths:[],generation:73,existing:0,drives:["D:","E:","F:"]}};
        }
        case "cancel_scan":deferred({sources:[],local:null,cancelled:true});return;
        case "import_local":{
            assert.equal(args.generation,73);
            const added=args.picks.map(p=>{
                const game={name:p.name,id:rows.length+1,provider:"Local"};
                rows.push(game);return game.id;
            });
            return {added,skipped:0};
        }
        case "save_match":rows.find(r=>r.id===args.id).metadata_id=args.appId;return true;
        case "installed_steam_id":return null;
        case "steam_info":return {name:"My title",description:"Story",requirements:{}};
        case "steam_reviews":return {summary:{total_reviews:0},reviews:[]};
        case "search_titles": case "steam_heroes":return [];
        case "launch_game":return;
        default:throw Error("Unexpected command "+cmd);
    }
}}};
const src = fs.readFileSync(__dirname+"/src/main.js","utf8");
vm.runInNewContext(src,ctx);
const match=(tag,prop,value)=>elements.filter(el=>el.tag===tag&&el[prop]===value);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const press=async label=>{
    const button=match("button","textContent",label).at(-1);
    assert.ok(button,"Expected "+label);
    assert.ok(!button.disabled);
    await button.onclick();
};
test("one scan covers all providers, filters existing records and imports only reviewed games",async()=>{
    await tick();
    assert.equal((html.match(/id="scan-all"/g) || []).length,1);
    assert.doesNotMatch(src+html,/Scan (Epic|Steam|PC|local|Ubisoft|GOG)|scan_(epic|steam|local)/);
    assert.equal(get("game-title").textContent,"My title");
    assert.equal(get("favourites-list").children.length,1);
    assert.equal(get("game-list").children.length,0);
    calls.length=0;
    const click=get("scan-all").onclick();
    await tick();
    await get("scan-all").onclick();
    assert.equal(calls.filter(c=>c.cmd==="scan_all").length,1);
    assert.ok(get("scan-all").disabled);
    const checks=match("input","type","checkbox");
    assert.equal(checks.length,3);
    assert.equal(checks.filter(c=>c.checked).length,1);
    assert.ok(elements.some(el=>el.tag==="select" && el.children.length===2));
    assert.ok(elements.some(el=>el.textContent==="Epic · Missing records"));
    assert.ok(!calls.some(c=>c.cmd==="import_local"));
    await press("Import selected (1)");
    await click;
    await tick();
    const {picks}=calls.find(c=>c.cmd==="import_local").args;
    assert.deepEqual(Array.from(picks,p=>p.index),[1]);
    assert.equal(rows[1].metadata_id,298110);
    assert.equal(rows[2].metadata_id,3240220);
    assert.equal(get("game-title").textContent,"Grand Theft Auto V Enhanced");
    assert.equal(calls.filter(c=>c.cmd==="save_match").length,2);
    assert.ok(!calls.some(c=>c.cmd==="launch_game"));
    assert.equal(get("scan-all").disabled,false);
    assert.equal(listener,null);
    get("filter").onchange({target:{value:"Ubisoft"}});
    assert.equal(get("game-list").children.length,1);
    get("game-list").children[0].onclick();
    assert.equal(get("game-title").textContent,"Far Cry 4");
    await get("play-game").onclick();
    assert.equal(calls.at(-1).args.id,2);
});
test("rescan skips old games, stop and errors restore controls", async()=>{
    mode="again";calls.length=0;
    const click=get("scan-all").onclick();
    await tick();
    await press("Done");
    await click;
    assert.deepEqual(calls.map(c=>c.cmd),["scan_all"]);
    mode="slow";
    const running=get("scan-all").onclick();
    await tick();
    await press("Stop");
    await tick();
    await press("Done");
    await running;
    assert.match(get("feedback").textContent,/Stopped/);
    mode="error";
    await get("scan-all").onclick();
    assert.match(get("feedback").textContent,/Drive unavailable/);
    assert.equal(get("scan-all").disabled,false);
    assert.equal(get("scan-label").textContent,"Scan for games");
    assert.equal(listener,null);
    clearTimeout(vm.runInNewContext("overviewTimer",ctx));
});
