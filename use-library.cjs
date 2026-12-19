// Import the existing app identity into this NEW folder without modifying the old project.
const fs = require("node:fs");
const path = require("node:path");
const readConfig = file => JSON.parse(fs.readFileSync(file,"utf8").replace(/^\uFEFF/,""));
function reuse(old, current, localData, withKey) {
    const relative = path.join("src-tauri", "tauri.conf.json");
    if (path.resolve(current) === path.resolve(old)) throw Error("Choose the previous project folder.");
    const {identifier} = readConfig(path.join(old, relative));
    if (typeof identifier !== "string" || !/^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/.test(identifier)) {
        throw Error("Invalid app identifier. Check the old tauri.conf.json.");
    }
    const currentFile = path.join(current, relative);
    const config = readConfig(currentFile);
    const dir = path.join(localData, identifier);
    const db = path.join(dir, "gamehub.sqlite3");
    if (fs.existsSync(db)) {
        if (fs.existsSync(db+"-wal") || fs.existsSync(db+"-journal")) throw Error("Close GameHub first. The library has an active journal.");
        const backup = db + ".before-one-" + Date.now() + ".bak";
        fs.copyFileSync(db,backup,fs.constants.COPYFILE_EXCL);
        console.log("Saved a backup beside your existing library.");
    } else {
        console.warn("No existing database found at " + db + ". Check the app identifier before starting.");
    }
    config.identifier = identifier;
    fs.writeFileSync(currentFile,JSON.stringify(config,null,2)+"\n");
    console.log("Using app identifier " + identifier);
    if (!withKey) return;
    const source = path.join(old, ".env");
    if (!fs.existsSync(source)) return console.log("No previous .env found. Artwork setup skipped.");
    const line = fs.readFileSync(source,"utf8").replace(/^\uFEFF/,"").match(/^[ \t]*STEAMGRIDDB_API_KEY[ \t]*=[ \t]*["']?([^\s"'#]+)["']?[ \t]*\r?$/m);
    if (!line) return console.log("No SteamGridDB setting found. Artwork setup skipped.");
    fs.mkdirSync(dir,{recursive:true});
    const dest = path.join(dir, "artwork.env");
    if (fs.existsSync(dest)) return console.log("Keeping the existing artwork setting.");
    fs.writeFileSync(dest, "STEAMGRIDDB_API_KEY="+line[1]+"\n",{flag:"wx",mode:0o600});
    console.log("Saved just the artwork key in your Windows profile outside the app.");
}
module.exports = { reuse };
if (require.main === module) {
    try {
        if (process.platform !== "win32" || !process.env.LOCALAPPDATA || !process.argv[2]) {
            throw new Error("On Windows, run node use-library.cjs ..\\gamehub-cloud [--artwork]");
        }
        reuse(process.argv[2], __dirname, process.env.LOCALAPPDATA, process.argv.includes("--artwork"));
    } catch(e) {
        console.error(e.message);
        process.exitCode = 1;
    }
}
