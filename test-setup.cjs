const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { reuse } = require("./use-library.cjs");

test("reuse keeps the previous project intact, backs up SQLite, and isolates only the requested key", t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(),"gh-settings-"));
    t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
    const old = path.join(root,"before"), next = path.join(root,"next");
    const data = path.join(root,"user");
    const id = "com.example.library";
    const profile = path.join(data,id);
    const cfg = dir => path.join(dir,"src-tauri","tauri.conf.json");
    for(const dir of [old,next]) fs.mkdirSync(path.dirname(cfg(dir)),{recursive:true});
    fs.mkdirSync(profile,{recursive:true});
    const db = path.join(profile,"gamehub.sqlite3");
    fs.writeFileSync(db,"existing");
    fs.writeFileSync(cfg(old),JSON.stringify({identifier:id,productName:"Earlier"}));
    fs.writeFileSync(cfg(next),JSON.stringify({identifier:"org.test",productName:"New"}));
    fs.writeFileSync(path.join(old,".env"),'OTHER=skip\r\nSTEAMGRIDDB_API_KEY="dummy-key"\r\n');
    reuse(old,next,data,true);
    assert.equal(fs.readFileSync(db,"utf8"),"existing");
    const backup=fs.readdirSync(profile).find(f=>f.endsWith(".bak"));
    assert.equal(fs.readFileSync(path.join(profile,backup),"utf8"),"existing");
    assert.equal(fs.readFileSync(path.join(profile,"artwork.env"),"utf8"),"STEAMGRIDDB_API_KEY=dummy-key\n");
    assert.deepEqual(JSON.parse(fs.readFileSync(cfg(next))),{identifier:id,productName:"New"});
    assert.equal(JSON.parse(fs.readFileSync(cfg(old))).productName,"Earlier");
    assert.ok(!fs.existsSync(path.join(next,".env")));
    fs.writeFileSync(cfg(old),JSON.stringify({identifier:"../outside"}));
    assert.throws(()=>reuse(old,next,data,false),/Invalid app identifier/);
});

test("release contains only the webview assets with all frontend commands registered",()=>{
    const files = fs.readdirSync(path.join(__dirname,"src")).sort();
    assert.deepEqual(files,["gamehub.png","horizon.webp","index.html","library.css","main.js"]);
    const js = fs.readFileSync(path.join(__dirname,"src/main.js"),"utf8");
    const lib = fs.readFileSync(path.join(__dirname,"src-tauri/src/lib.rs"),"utf8").split("tauri::generate_handler![")[1].split("])")[0];
    for(const [,command] of js.matchAll(/invoke\("([a-z_]+)"/g)) {
        assert.match(lib,new RegExp("\\b"+command+"\\b"));
    }
});
