const assert=require("node:assert/strict"), vm=require("node:vm");
const src=require("node:fs").readFileSync(__dirname+"/src/main.js","utf8");
class Element {
    constructor(){this.children=[]}
    append(el){this.children.push(el)}
    replaceChildren(){this.children=[];this.textContent=""}
    set innerHTML(text){this.value=text.replaceAll("&amp;","&")}
    toString(){return (this.textContent||"")+this.children.join("")}
}
const cache=new Map();
const ctx={document:{createElement:()=>new Element()},
    localStorage:{getItem:k=>cache.get(k),setItem:(k,v)=>cache.set(k,v)},
    invoke:async()=>({summary:{total_reviews:20,total_positive:17},reviews:[{positive:true,text:"Great"}]})};
vm.runInNewContext(src.slice(src.indexOf("function node("),src.indexOf("function overviewFor")),ctx);
(async()=>{
const box=new Element();
ctx.renderInfo(box,{name:"Test",description:"A &amp; B",requirements:{minimum:"<strong>Minimum:</strong><li>RAM: 8 GB</li>"}});
for(const s of ["A & B","RAM: 8 GB","Not listed"])assert.ok(String(box).includes(s));
await ctx.populate(box,"steam_reviews",123,ctx.renderReviews,true);
assert.match(String(box),/85% positive.*Recommended.*Great/);
ctx.invoke=async()=>{throw Error("offline")};
await ctx.populate(box,"steam_reviews",123,ctx.renderReviews,true);
assert.match(String(box),/Saved copy/);
await ctx.populate(new Element(),"steam_info",777,ctx.renderInfo,true);
console.log("Overview data tests passed");
})().catch(e=>{console.error(e);process.exitCode=1});
