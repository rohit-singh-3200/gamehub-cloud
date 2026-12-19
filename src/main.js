const { invoke } = window.__TAURI__.core;
const byId = id => document.getElementById(id);
let artworkVersion = 0;
let games = [], selectedGame = null;
let libraryFilter = "all", sortOrder = "default";
let loading = 0, bannerRequest = 0, busy = false;
const playButton = byId("play-game");
const favouriteButton = byId("favourite-game");
const search = byId("search");
const banner = byId("game-banner");
const tabs = document.querySelector(".tabs");
const panel = document.createElement("section");
tabs.after(panel);
tabs.innerHTML = '<button id="overview">Overview</button><button id="properties">Properties</button>';
panel.innerHTML = `
  <div id="summary"></div>
  <div id="editor" hidden>
    <form id="rename-form">
      <label>Display name <input id="display-name" maxlength="120" required></label>
      <button type="submit">Save name</button>
    </form>
    <input type="file" hidden id="art" accept="image/jpeg,image/png,image/webp">
    <form id="lookup">
      <label>SteamGridDB <input id="title-query" maxlength="120" required placeholder="Game title"></label>
      <button>Find banners</button>
    </form>
    <div id="choices"></div>
    <button id="choose-art">Upload my own</button>
    <button id="clear-art">Clear banner</button>
    <button id="remove">Remove from library</button>
  </div>
`;
panel.className = "hub-panel";
const scanButton = byId("scan-all");
let scanning = false;

function node(parent, tag, text, cls) {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    if (cls) el.className = cls;
    parent.append(el);
    return el;
}

function plainSteam(value) {
    // Keep remote markup inert. Decode entities only after stripping raw tags.
    const decoder = document.createElement("textarea");
    decoder.innerHTML = String(value || "").replace(/<\s*(?:br|li|\/li|\/p)\b[^>]*>/gi,"\n")
        .replace(/<[^>]*>/g,"").replace(/</g,"&lt;");
    return decoder.value.replace(/\u00a0/g," ").trim();
}

function renderInfo(box,d) {
    node(box,"h3","About " + d.name);
    node(box,"p",plainSteam(d.description) || "No description provided.");
    const facts = node(box,"div",null,"facts");
    for (const [label,value] of [
        ["Developer",d.developers?.join(", ")],["Publisher",d.publishers?.join(", ")],
        ["Released",d.release],["Genres",d.genres?.map(g=>g.description).join(" · ")]
    ]) {
        if (!value) continue;
        const item=node(facts,"div");
        node(item,"small",label);
        node(item,"span",value);
    }
    node(box,"h3","PC requirements");
    const specs=node(box,"div",null,"specs");
    for(const key of ["minimum","recommended"]) {
        const col=node(specs,"article");
        node(col,"h4",key==="minimum"?"Minimum":"Recommended");
        const lines=plainSteam(d.requirements?.[key]).replace(/^(minimum|recommended)\s*:/i,"")
            .split(/\n+/).map(s=>s.trim()).filter(Boolean);
        if (!lines.length) node(col,"small","Not listed by the publisher.");
        for(const line of lines) {
            const row=node(col,"div");
            const i=line.indexOf(":");
            if(i>0 && i<32) node(row,"b",line.slice(0,i+1)+" ");
            row.append(i>0 && i<32 ? line.slice(i+1).trim() : line);
        }
    }
}

function renderReviews(box,data) {
    node(box,"h3","Steam reviews");
    const s=data.summary, count=Number(s.total_reviews);
    if(count>0) {
        const percent = s.total_positive != null ? Math.round(100*Number(s.total_positive)/count)+"% positive · " : "";
        node(box,"strong",[s.review_score_desc,percent+count.toLocaleString()+" reviews"].filter(Boolean).join(" · "));
    } else node(box,"p",count===0?"No reviews yet.":"Overall rating unavailable.");
    node(box,"div","English · Steam purchases");
    for (const review of data.reviews) {
        const card=node(box,"details");
        const text=review.text.replace(/\[\/?(?:b|i|u|h[1-3]|quote|list|code|url)(?:=[^\]]*)?\]/gi,"").trim();
        const title=node(card,"summary");
        node(title,"b",review.positive?"Recommended":"Not recommended",review.positive?"positive":"negative");
        title.append(" · "+text.slice(0,90)+(text.length>90?"…":""));
        node(card,"p",text+(review.text.length>=1500?"…":""));
    }
}

let overviewTimer;
const requests = new Map();
async function populate(box,cmd,id,render,force) {
    const key="gh-v1-"+cmd+"-"+id;
    let cache;
    try {cache=JSON.parse(localStorage.getItem(key));} catch {}
    function draw(data,note) {
        box.replaceChildren();
        render(box,data);
        if(note) node(box,"small",note);
        return true;
    }
    if(cache && !force && Date.now()-cache.time<21600000) return draw(cache.data,"");
    try {
        if(!requests.has(key)) requests.set(key,invoke(cmd,{id}).finally(()=>requests.delete(key)));
        const data=await requests.get(key);
        try {localStorage.setItem(key,JSON.stringify({time:Date.now(),data}));} catch {}
        return draw(data,"");
    } catch(e) {
        if(cache) return draw(cache.data,"Saved copy · "+new Date(cache.time).toLocaleDateString());
        box.textContent=(cmd==="steam_info"?"Game details":"Reviews")+" unavailable. "+String(e);
    }
}

function uniqueStoreId(rows,title) {
    const ids=new Set(rows.filter(row=>typeof row.name==="string" &&
        normalizeTitle(row.name)===normalizeTitle(title))
        .map(row=>Number(row.id)).filter(n=>Number.isInteger(n)&&n>0&&n<=4294967295));
    return ids.size===1 ? [...ids][0] : null;
}

const resolving=new Map();
function resolveOverviewId(game,force=false) {
    if(game.steam_id || game.metadata_id) return Promise.resolve(game.steam_id || game.metadata_id);
    const key=JSON.stringify([game.id,game.name]);
    if(!resolving.has(key)) resolving.set(key,lookupTitle(game,force).finally(()=>resolving.delete(key)));
    return resolving.get(key);
}

async function lookupTitle(game,force) {
    const key="gh-auto-v2-"+game.id+"-"+game.name;
    let cached;
    try {cached=JSON.parse(localStorage.getItem(key));} catch {}
    if(!force && cached && Date.now()-cached.time<86400000) return cached.id;
    let id,issue;
    if (!game.epic && (!game.provider || game.provider === "Local")) {
        try {id=await invoke("installed_steam_id",{id:game.id});} catch(e){issue=e;}
    }
    if (!id) id = knownSteamId(game.name);
    if(!id) {
        const raw=guessName(game.name).trim();
        const title=raw.replace(/([a-z])([A-Z])/g,"$1 $2").replace(/([a-zA-Z])(\d+)/g,"$1 $2");
        if(!normalizeTitle(title) || /[/\\]/.test(title) ||
           /^(game|launcher|start|shipping|setup|client|play|win64|x64|demo|uninstall|main)$/i.test(title)) return null;
        const rows=[];
        for(const cmd of ["search_store","search_community"]) {
            try {
                rows.push(...await invoke(cmd,{title}));
                id=uniqueStoreId(rows,title);
                if(id) break;
            } catch(e){issue=e;}
        }
        if(!id) {
            const suffix=/\s+(?:definitive edition|game of the year edition|goty edition|director['’]?s cut|standard edition|legacy|enhanced)$/i;
            const bases=rows.filter(r=>typeof r.name==="string" && normalizeTitle(r.name.replace(suffix,""))===normalizeTitle(title));
            const ids=new Set(bases.map(r=>Number(r.id)).filter(n=>Number.isInteger(n)&&n>0&&n<=4294967295));
            if(ids.size===1) id=[...ids][0];
        }
    }
    if(id) {
        try {localStorage.setItem(key,JSON.stringify({id,time:Date.now()}));} catch {}
        return id;
    }
    if(cached?.id) return cached.id;
    if(issue) throw issue;
    return null;
}

async function prepareNew(game) {
    const id=await resolveOverviewId(game);
    if(!id) return false;
    if(!game.steam_id && !game.metadata_id) {
        if(!await invoke("save_match",{id:game.id,name:game.name,appId:id})) return false;
        game.metadata_id=id;
    }
    const results=await Promise.all(["steam_info","steam_reviews"].map(cmd=>
        populate(document.createElement("div"),cmd,id,()=>{},false)));
    return results.every(Boolean);
}

async function prepareImports(pending, progress = scanButton) {
    let complete=0;
    for(const [i,[rowId]] of pending.entries()) {
        progress.textContent="Details "+(i+1)+"/"+pending.length;
        const game=games.find(g=>g.id===rowId);
        if(!game) continue;
        try {if(await prepareNew(game)) complete++;} catch {}
    }
    return complete;
}

let overviewSelection=0;
async function showEpicInfo(header, game) {
    header.textContent = "Epic Games Launcher";
    try {
        const info = await invoke("epic_info", {id:game.id});
        const fields = ["Epic Games Launcher"];
        if (info?.version) fields.push("Version " + info.version);
        if (info?.bytes) fields.push((info.bytes / 1024 ** 3).toLocaleString(undefined, {
            maximumFractionDigits: 2
        }) + " GiB installed");
        header.textContent = fields.join(" · ");
    } catch {
        // Steam details and Play remain usable if the local manifest is unavailable.
    }
}

function overviewFor(game,force=false) {
    clearTimeout(overviewTimer);
    const selection=++overviewSelection;
    const summary=byId("summary");
    summary.replaceChildren();
    panel.scrollTop=0;
    if(!game) {summary.textContent="Select a game to see its details.";return;}
    const epicHeader = game.epic ? node(summary, "p") : null;
    const box = epicHeader ? node(summary, "div") : summary;
    box.textContent="Finding game details…";
    overviewTimer=setTimeout(async()=>{
        if (epicHeader) showEpicInfo(epicHeader, game);
        let id,failed=false;
        try {id=await resolveOverviewId(game,force);} catch {failed=true;}
        if(selection!==overviewSelection) return;
        box.replaceChildren();
        if(id) {
            const info=node(box,"div","Loading game details…");
            const reviews=node(box,"div","Loading Steam reviews…","review-block");
            populate(info,"steam_info",id,renderInfo,force);
            populate(reviews,"steam_reviews",id,renderReviews,force);
        } else {
            if (game.epic) {
                node(box,"p",failed ? "Online details are unavailable right now." : "No matching Steam page for details and reviews.");
            } else {
                node(box,"p",failed?"Steam is unavailable right now.":"No clear Steam match for this game.");
            }
        }
        node(box,"button",id?"Refresh details":"Retry").onclick=()=>overviewFor(game,true);
    },force?0:220);
}

function statusText(text) {
    const feedback = byId("feedback");
    feedback.textContent = text;
    feedback.title = text;
}
function showTab(edit) {
    const editing = Boolean(edit && selectedGame);
    byId("editor").hidden = !editing;
    byId("summary").hidden = editing;
    byId("overview").classList.toggle("current", !editing);
    byId("properties").classList.toggle("current", editing);
    if (editing) byId("display-name").value = selectedGame.name;
}
byId("overview").onclick = () => showTab(false);
byId("properties").onclick = () => showTab(true);

function provider(game) {
    return game.provider || (game.steam ? "Steam" : game.epic ? "Epic" : "Local");
}
function sourceName(game) {
    const name = provider(game);
    return {Epic:"Epic Games", Ubisoft:"Ubisoft Connect", Local:"Local game"}[name] || name;
}
function createGameItem(game) {
    const li = document.createElement("li");
    const icons = {
        Steam: '<circle cx="15.5" cy="8.5" r="5.5"/><circle cx="15.5" cy="8.5" r="2.5"/><path d="m10 9-4 5m5 4 6-4M2 14l6 3m-5 1a4 4 0 1 0 4-5"/>',
        Epic: '<path d="M4 3h16v14l-8 5-8-5zM15 7H9v8h6m-6-4h5"/>',
        Ubisoft: '<circle cx="12" cy="12" r="9"/><path d="M6 10c1-5 10-6 12 1 1 7-8 9-10 3-1-5 6-6 6-2 0 2-2 2-2 2"/>',
        GOG: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M15 9a4 4 0 1 0 1 3h-4"/>',
        Local: '<rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M8 20h8m-4-3v3"/>'
    };
    li.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24">' + (icons[provider(game)] || icons.Local) + '</svg>';
    node(li, "span", game.name);
    li.title = game.name + " · " + sourceName(game);
    li.classList.toggle("selected", selectedGame?.id === game.id);
    li.tabIndex = 0;
    li.setAttribute("role", "button");
    if (selectedGame?.id === game.id) li.setAttribute("aria-current", "true");
    li.onclick = () => selectGame(game);
    li.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectGame(game); } };
    return li;
}

function renderGames() {
    const list = byId("game-list"), fav = byId("favourites-list");
    const only = libraryFilter === "favourites";
    byId("filter").value = libraryFilter;
    const query = search.value.trim().toLowerCase();
    const shown = games.filter(g => (only ? g.favourite : libraryFilter === "all" || provider(g) === libraryFilter)
        && g.name.toLowerCase().includes(query));
    if (sortOrder !== "default") {
        const direction = sortOrder === "desc" ? -1 : 1;
        shown.sort((a,b) => direction * a.name.localeCompare(b.name, undefined, {numeric:true}));
    }
    const pinned = only ? [] : shown.filter(g => g.favourite);
    const rest = only ? shown : shown.filter(g => !g.favourite);
    fav.previousElementSibling.hidden = !pinned.length;
    list.previousElementSibling.hidden = !rest.length && !!pinned.length;
    list.previousElementSibling.textContent = only ? "Favourites" : "Installed";
    fav.replaceChildren(...pinned.map(createGameItem));
    list.replaceChildren(...rest.map(createGameItem));
    if (!shown.length) {
        node(list,"li",query ? "No matching games" : only ? "No favourites yet" :
            games.length ? "No games from this source" : "No games added","empty-message");
    }
    byId("game-count").textContent = games.length + (games.length === 1 ? " game" : " games");
}
byId("filter").onchange = e => { libraryFilter = e.target.value; renderGames(); };
byId("sort").onchange = e => { sortOrder = e.target.value; renderGames(); };
document.addEventListener("keydown", e => {
    if (e.ctrlKey && e.key.toLowerCase() === "f" && !document.querySelector("dialog[open]")) {
        e.preventDefault();
        search.focus();
        search.select();
    }
});

function controls() {
    playButton.disabled = favouriteButton.disabled = byId("properties").disabled = busy || !selectedGame;
    byId("add-game").disabled = busy;
    scanButton.disabled = busy || scanning;
    byId("refresh-library").disabled = busy || scanning;
    byId("editor").inert = busy;
}

async function loadBanner(game) {
    const request = ++bannerRequest;
    banner.replaceChildren();
    if (!game) return;
    try {
        const data = await invoke("get_banner", {id:game.id});
        if (request !== bannerRequest || !data?.startsWith("data:image/jpeg;base64,")) return;
        const img = new Image();
        img.alt = "";
        img.src = data;
        banner.replaceChildren(img);
    } catch (e) { if (request === bannerRequest) statusText(String(e)); }
}

function selectGame(game, edit = false) {
    ++artworkVersion;
    byId("choices").replaceChildren();
    byId("title-query").value = game ? guessName(game.name) : "";
    selectedGame = game;
    playButton.textContent = game?.epic ? "▶ Play via Epic" : "▶ Play";
    byId("library").classList.toggle("welcome", !game);
    byId("provider").textContent = game ? sourceName(game) + "  /  Installed" : "GameHub Cloud";
    byId("game-title").textContent = game?.name ?? "Your game library";
    byId("game-title").title = game?.name || "";
    const starred = Boolean(game?.favourite);
    favouriteButton.textContent = starred ? "★" : "☆";
    favouriteButton.title = starred ? "Remove from favourites" : "Add to favourites";
    favouriteButton.setAttribute("aria-label", favouriteButton.title);
    favouriteButton.classList.toggle("active", starred);
    favouriteButton.setAttribute("aria-pressed", String(starred));
    overviewFor(game);
    statusText("");
    showTab(edit);
    controls();
    renderGames();
    loadBanner(game);
}

async function reload(id = selectedGame?.id, edit = false) {
    const request = ++loading;
    const rows = await invoke("get_games");
    if (request !== loading) return;
    games = rows;
    selectGame(games.find(g => g.id === id) ?? games[0] ?? null, edit);
}

async function runAction(action) {
    if (busy) return;
    busy = true;
    controls();
    statusText("");
    try { await action(); }
    catch (e) { statusText(String(e)); }
    finally { busy = false; controls(); }
}

function addGame() {
    return runAction(async () => {
        const id = await invoke("add_game");
        if (id == null) return;
        libraryFilter = "all";
        search.value = "";
        await reload(id);
        const added=games.find(g=>g.id===id);
        if(added) prepareNew(added).catch(e=>{if(selectedGame?.id===id) statusText(String(e));});
        if (selectedGame?.id === id) findArtwork(true);
    });
}

byId("add-game").onclick = addGame;
search.oninput = renderGames;
playButton.onclick = () => runAction(async () => {
    playButton.textContent = "Launching…";
    try { await invoke("launch_game", {id:selectedGame.id}); }
    finally { playButton.textContent = selectedGame?.epic ? "▶ Play via Epic" : "▶ Play"; }
});
favouriteButton.onclick = () => runAction(async () => {
    const {id, favourite} = selectedGame;
    await invoke("set_favourite", {id, favourite:!favourite});
    await reload(id);
});
byId("rename-form").onsubmit = event => {
    event.preventDefault();
    runAction(async () => {
        const id = selectedGame.id;
        await invoke("rename_game", {id, name:byId("display-name").value.trim()});
        await reload(id, true);
        statusText("Name saved.");
    });
};
byId("remove").onclick = () => runAction(async () => {
    const {id,name} = selectedGame;
    const prompt = byId("confirm-remove");
    byId("remove-text").textContent = "Remove “" + name + "” and its banner from GameHub? Your game files will stay on disk.";
    prompt.returnValue = "";
    const approved = new Promise(resolve => { prompt.onclose = () => resolve(prompt.returnValue === "yes"); });
    prompt.showModal();
    if (!await approved) return;
    await invoke("remove_game", {id});
    await reload(null);
});

byId("choose-art").onclick = () => byId("art").click();
byId("art").onchange = event => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    ++artworkVersion;
    runAction(async () => {
        const game = selectedGame;
        if (!["image/jpeg","image/png","image/webp"].includes(file.type) || file.size > 12*1024*1024)
            throw Error("Choose a JPEG, PNG or WebP up to 12 MB.");
        const bitmap = await createImageBitmap(file);
        const canvas = document.createElement("canvas");
        try {
            const scale = Math.min(1, 1600/bitmap.width, 900/bitmap.height);
            canvas.width = Math.max(1, Math.round(bitmap.width*scale));
            canvas.height = Math.max(1, Math.round(bitmap.height*scale));
            canvas.getContext("2d").drawImage(bitmap,0,0,canvas.width,canvas.height);
        } finally { bitmap.close(); }
        await invoke("set_banner", {id:game.id,banner:canvas.toDataURL("image/jpeg",0.84)});
        if (selectedGame?.id === game.id) await loadBanner(game);
    });
};
byId("clear-art").onclick = () => runAction(async () => {
    ++artworkVersion;
    const game = selectedGame;
    await invoke("set_banner", {id:game.id,banner:null});
    if (selectedGame?.id === game.id) await loadBanner(game);
});

// Reload saved rows without starting discovery.
byId("refresh-library")?.addEventListener("click", () => runAction(() => reload()));


function normalizeTitle(text) {
    return text.toLowerCase().normalize("NFD").replace(/[^\p{L}\p{N}]/gu, "");
}

// Verified Steam catalogue IDs for troublesome local titles. Launching still uses the EXE.
function knownSteamId(name) {
    const ids = {
        assassinscreedvalhalla: 2208920,
        farcry4: 298110,
        grandtheftautovlegacy: 271590,
        grandtheftautovenhanced: 3240220
    };
    const key = normalizeTitle(guessName(name));
    return Object.hasOwn(ids, key) ? ids[key] : null;
}

function guessName(name) {
    const aliases = {
        acvalhalla: "Assassin's Creed Valhalla", acodyssey: "Assassin's Creed Odyssey",
        acorigins: "Assassin's Creed Origins", rdr2: "Red Dead Redemption 2",
        farcry4: "Far Cry 4", cyberpunk2077: "Cyberpunk 2077",
        ghostoftsushima: "Ghost of Tsushima Director's Cut",
        gta5: "Grand Theft Auto V Legacy", gta5legacy: "Grand Theft Auto V Legacy",
        gta5enhanced: "Grand Theft Auto V Enhanced", gtav: "Grand Theft Auto V",
        gtavenhanced: "Grand Theft Auto V Enhanced", gtavlegacy: "Grand Theft Auto V Legacy"
    };
    const cleaned = name.replace(/\.exe$/i, "")
        .replace(/(?:[-_. ](?:win(?:32|64)|x(?:86|64)|shipping|dx(?:11|12)|d3d(?:11|12)))+$/i, "");
    const key = normalizeTitle(cleaned);
    if (Object.hasOwn(aliases, key)) return aliases[key];
    return cleaned.replace(/[_-]+/g, " ").trim();
}

const choices = byId("choices");
choices.style.cssText = "display:flex;flex-wrap:wrap;gap:6px";
byId("feedback").setAttribute("aria-live", "polite");
function artButton(label, handler) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.onclick = handler;
    choices.append(button);
    return button;
}

async function canvasFor(url, width) {
    const bytes = await invoke("download_hero", {url});
    const image = await createImageBitmap(new Blob([bytes]));
    try {
        const canvas = document.createElement("canvas");
        const scale = Math.min(1, width / image.width, 900 / image.height);
        canvas.width = Math.max(1, Math.round(scale * image.width));
        canvas.height = Math.max(1, Math.round(scale * image.height));
        canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
        return canvas;
    } finally { image.close(); }
}

async function findArtwork(auto) {
    const game = selectedGame;
    if (!game) return;
    const version = ++artworkVersion;
    const current = () => version === artworkVersion && game.id === selectedGame?.id;
    const title = byId("title-query").value.trim();
    choices.replaceChildren();
    const fail = e => { if (current()) statusText(String(e)); };
    async function apply(item, automatic) {
        if (!current()) return;
        statusText("Downloading banner…");
        const canvas = await canvasFor(item.url, 1600);
        if (!current()) return;
        if (automatic && await invoke("get_banner", {id:game.id})) return;
        if (!current()) return;
        await invoke("set_banner", {id:game.id, banner:canvas.toDataURL("image/jpeg",0.85)});
        if (!current()) return;
        await loadBanner(game);
        if (current()) statusText("Banner saved locally · SteamGridDB" + (item.author?.name ? " · " + item.author.name : ""));
    }
    async function pick(match, automatic) {
        if (!current()) return;
        choices.replaceChildren();
        statusText("Looking for banners…");
        const items = await invoke("heroes", {id:match.id});
        if (!current()) return;
        if (!items.length) {
            statusText("No matching banners. Try another title in Properties or upload an image.");
            return;
        }
        if (automatic) return apply(items[0], true);
        statusText("Choose a banner for " + match.name + ". It will replace the current one.");
        for (const [index, item] of items.entries()) {
            if (!current()) return;
            const button = artButton("Banner " + (index + 1), () => {
                if (!current()) return;
                choices.inert = true;
                apply(item, false).catch(fail).finally(() => { choices.inert = false; });
            });
            button.title = item.author?.name || match.name;
            try {
                const preview = await canvasFor(item.thumb || item.url, 240);
                preview.style.cssText = "display:block;width:180px;height:66px;object-fit:cover";
                button.prepend(preview);
            } catch { /* The full-size choice is still available. */ }
        }
    }
    try {
        if (auto && /^(game|launcher|start|shipping|setup|client|play|win64|x64)$/i.test(title)) {
            statusText("Generic filename. Enter the game title in Properties → Find banners.");
            return;
        }
        statusText("Searching SteamGridDB…");
        const matches = await invoke("search_titles", {title});
        if (!current()) return;
        const exact = matches.filter(m => normalizeTitle(m.name) === normalizeTitle(title));
        if (auto && exact.length === 1) return await pick(exact[0], true);
        if (!matches.length) {
            statusText("No matching title. Try a different name in Properties → Find banners.");
            return;
        }
        showTab(true);
        statusText("Choose the correct game to preview its banners.");
        for (const match of matches) {
            const year = match.release_date ? new Date(match.release_date * 1000).getUTCFullYear() : "";
            artButton(match.name + (year ? " (" + year + ")" : " · #" + match.id),
                () => pick(match, false).catch(fail));
        }
    } catch (e) { fail(e); }
}
byId("lookup").onsubmit = event => {
    event.preventDefault();
    findArtwork(false);
};
async function fillSteamBanners(pending, progress = scanButton) {
    let saved = 0, issue = "";
    for (const [index,[id,appId,localName]] of pending.entries()) {
        progress.textContent = "Banners " + (index+1) + "/" + pending.length;
        try {
            let items;
            try {
                if (appId) items = await invoke("steam_heroes", {id:appId});
            } catch (e) {
                if (!/HTTP 404|No artwork data/.test(String(e))) throw e;
            }
            if (!items?.length) {
                const title = localName || games.find(g => g.id === id)?.name;
                if (!title || /[/\\]/.test(title)) continue;
                const matches = (await invoke("search_titles",{title}))
                    .filter(m => normalizeTitle(m.name) === normalizeTitle(title));
                if (matches.length !== 1) continue;
                items = await invoke("heroes",{id:matches[0].id});
            }
            if (!items.length) continue;
            const canvas = await canvasFor(items[0].url,1600);
            const banner = canvas.toDataURL("image/jpeg",0.84);
            if (await invoke("cache_steam_banner",{id,banner,localName:localName ?? null})) {
                saved++;
                if (selectedGame?.id === id) await loadBanner(selectedGame);
            }
        } catch (e) {
            issue = String(e);
            if (/key|limit|connect|HTTP 5/i.test(issue)) break;
        }
    }
    return {saved,issue};
}

scanButton.onclick = scanForGames;

function localTitle(file) {
    const parts = file.split(/[/\\]/);
    const exe = parts.pop().replace(/\.exe$/i, "");
    const stem = normalizeTitle(exe);
    if (/^(unins|uninst|setup|install|vcredist|vc[0-9]*redist|dxsetup|directx|redist|crash|unitycrash|ueprereq|ue4prereq|easyanticheat|battleye|beservice|eaclauncher|dotnet|dotnetfx|updater|updatehelper|playgtav|rockstargameslauncher|ubisoftconnect|epicgameslauncher|steamwebhelper|steamservice|gamelaunchhelper)/.test(stem)
        || /(crashreporter|crashhandler|benchmark|configtool|configurator|dedicatedserver|updater|uninstaller|launcher|anticheat|errorreport|webhelper|supporttool|helper|installer|patcher)\d*$/.test(stem)
        || /^(steam|goggalaxy|settings|config|launch|start|play|editor|editor64|client|server|binkplay|gta5be|gta5enhancedbe)$/.test(stem)) return null;

    while (parts.length && /^(bin(?:32|64)?|binaries|win32|win64|windows(?:noeditor)?|x64|x86|retail|release|shipping|content|game)$/i.test(parts.at(-1))) {
        parts.pop();
    }
    const parent = parts.at(-1) || "";
    const folder = /^(?:[a-z]:|games|my games|epic games|xboxgames|gog games|ea games|riot games|rockstar games|program files(?: \(x86\))?)$/i.test(parent)
        ? "" : guessName(parent);
    const cleaned = guessName(exe);
    const generic = /^(game|main|app|run|shipping|win64|x64|startgame|\d+)$/i.test(cleaned);
    if (!cleaned || (generic && !folder)) return null;
    const same = folder && normalizeTitle(folder) === normalizeTitle(cleaned);
    const exeId = knownSteamId(cleaned);
    const folderId = knownSteamId(folder);
    const useFolder = generic || same || (!exeId && folderId);
    const name = useFolder ? folder : cleaned.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([a-z])(\d+)$/i, "$1 $2");
    if (!normalizeTitle(name) || name.length > 120) return null;
    const shipping = /[-_]win(32|64)[-_]shipping$/i.test(exe);
    const alias = normalizeTitle(cleaned) !== normalizeTitle(exe.replace(/[-_. ](?:win32|win64|x86|x64|dx11|dx12)$/i, ""));
    let score = 1;
    if (generic) score = 0;
    else if (exeId) score = 5;
    else if (same) score = 4;
    else if (shipping) score = 3;
    else if (alias) score = 2;
    return { name, score, known: exeId || folderId };
}

function localSuggestions(paths, library, review = []) {
    const weak = new Set(review);
    const titleKey = name => normalizeTitle(guessName(name));
    const names = new Set(library.map(game => titleKey(game.name)));
    const appIds = new Set(library.map(game => game.steam_id || game.metadata_id).filter(Boolean));
    const groups = new Map();
    let existing = 0;
    paths.forEach((path, index) => {
        const suggestion = localTitle(path);
        if (!suggestion) return;
        const { name, score, known } = suggestion;
        const key = titleKey(name);
        const gtaEdition = /^grandtheftautov(legacy|enhanced)$/.test(key);
        if (names.has(key) || (known && appIds.has(known)) || (gtaEdition && names.has("grandtheftautov"))) {
            existing++;
            return;
        }
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push({ index, path, name, score: weak.has(index) ? 0 : score });
    });
    const groupsByTitle = [...groups.values()];
    for (const rows of groupsByTitle) {
        rows.sort((a, b) => b.score - a.score || a.path.length - b.path.length || a.path.localeCompare(b.path));
    }
    groupsByTitle.sort((a, b) => b[0].score - a[0].score || a[0].name.localeCompare(b[0].name));
    return { groups: groupsByTitle, existing };
}

function reviewLocalScan(dialog, groups, onImport) {
    node(dialog, "p", "Check local launch files before adding them. Only selected titles are looked up online.");
    const list = node(dialog, "div", null, "scan-list");
    const error = node(dialog, "p", "", "scan-error");
    error.setAttribute("role", "alert");
    const actions = node(dialog, "div", null, "scan-actions");
    const toggle = node(actions, "button", "Select all");
    const back = node(actions, "button", "Skip local games", "scan-end");
    back.onclick = () => dialog.close();
    const confirm = node(actions, "button", "Import", "primary");
    const rows = groups.map(options => {
        const best = options[0];
        const row = node(list, "div", null, "candidate");
        const check = node(row, "input");
        check.type = "checkbox";
        check.checked = best.score >= 2 && options.length === 1;
        check.setAttribute("aria-label", "Import " + best.name);
        const title = node(row, "input");
        title.type = "text";
        title.value = best.name;
        title.maxLength = 120;
        title.setAttribute("aria-label", "Game title for " + best.path);
        let selector;
        if (options.length > 1) {
            selector = node(row, "select");
            selector.setAttribute("aria-label", "Launch file for " + best.name);
            for (const item of options) node(selector, "option", item.path).value = String(item.index);
        } else node(row, "small", best.path);
        return { check, title, selector, index: best.index };
    });
    function update() {
        const count = rows.filter(row => row.check.checked).length;
        confirm.textContent = "Import selected (" + count + ")";
        confirm.disabled = !count;
        toggle.textContent = count === rows.length ? "Clear selection" : "Select all";
    }
    list.onchange = update;
    toggle.onclick = () => {
        const value = rows.some(row => !row.check.checked);
        for (const row of rows) row.check.checked = value;
        update();
    };
    confirm.onclick = () => {
        const picks = [];
        const titles = new Set(games.map(game => normalizeTitle(guessName(game.name))));
        for (const row of rows) {
            if (!row.check.checked) continue;
            const name = row.title.value.trim();
            const key = normalizeTitle(guessName(name));
            if (!key || /[/\\]/.test(name) || titles.has(key)) {
                error.textContent = "Give each selection a unique game title without a file path.";
                row.title.focus();
                return;
            }
            titles.add(key);
            picks.push({ index: row.selector ? Number(row.selector.value) : row.index, name });
        }
        onImport(picks);
    };
    update();
}

// A single background queue keeps the library usable while artwork downloads.
let enrichment = Promise.resolve();
async function enrichNew(ids, progress) {
    const imported = new Set(ids);
    const pending = games.filter(g => imported.has(g.id));
    if (!pending.length) return;
    await prepareImports(pending.map(g => [g.id]), progress);
    const jobs = pending.map(g => [g.id, g.steam_id || g.metadata_id, g.steam ? null : g.name]);
    return fillSteamBanners(jobs, progress);
}
function queueNew(ids) {
    if (!ids.length) return;
    const progress = byId("activity");
    enrichment = enrichment.then(() => enrichNew(ids, progress)).then(result => {
        if (result?.issue) statusText("Games saved. " + result.issue);
    }).catch(e => statusText(String(e))).finally(() => { progress.textContent = ""; });
}
function summarise(report, library) {
    const added = report.sources.flatMap(s => s.added);
    const local = report.local;
    const { groups, existing } = localSuggestions(local?.paths || [], library, local?.review);
    const previous = report.sources.reduce((n,s) => n + s.existing, existing + (local?.existing || 0));
    const details = [added.length + " added", previous + " already listed"];
    if (groups.length) details.push(groups.length + " to review");
    return { added, groups, text: details.join(" · ") };
}
function showResults(dialog, report, result) {
    dialog.replaceChildren();
    node(dialog, "h2", report.cancelled ? "Scan stopped" : result.groups.length ? "Review local games" : "Scan complete");
    node(dialog, "p", result.text);
    const sources = node(dialog, "div");
    sources.id = "sources";
    for (const item of report.sources) {
        const row = node(sources, "div");
        node(row,"b",item.name);
        node(row,"small",item.issue ? "Unavailable" : item.added.length + " new · " + item.existing + " saved");
    }
    const local = report.local;
    if (local?.drives?.length) node(dialog, "small", "Drives checked  ·  " + local.drives.join("   "));
    const notes = report.sources.filter(s => s.issue || s.skipped).map(s =>
        s.name + " · " + (s.issue || s.skipped + " records skipped"));
    if (report.issue) notes.push(report.issue);
    if (local && !local.drives?.length) notes.push("No accessible local drives.");
    if (local?.skipped) notes.push(local.skipped + " inaccessible files or folders skipped.");
    if (local?.limited) notes.push("Some results were limited to 1,500 candidates per drive. Add any missing titles with Add game.");
    if (report.cancelled) notes.push("Previously imported launcher games stay in the library.");
    if (notes.length) {
        const details = node(dialog,"details");
        details.open = Boolean(report.issue || local?.limited);
        node(details,"summary","Scan notes (" + notes.length + ")");
        for (const note of notes) node(details,"p",note);
    }
    return new Promise(resolve => {
        dialog.onclose = () => resolve([]);
        if (result.groups.length) {
            reviewLocalScan(dialog, result.groups, picks => {
                resolve(picks);
                dialog.close();
            });
        } else {
            const bar = node(dialog, "div", null, "scan-actions");
            node(bar, "button", "Done", "primary scan-end").onclick = () => dialog.close();
        }
    });
}

async function scanForGames() {
    if (scanning || busy) return;
    scanning = true;
    controls();
    byId("scan-label").textContent = "Scanning…";
    const dialog = node(document.body, "dialog", null, "game-scan");
    dialog.setAttribute("aria-label", "Game discovery");
    node(dialog,"h2","Finding games");
    node(dialog,"progress").setAttribute("aria-label","Checking drives and launchers");
    const progress = node(dialog,"p","Checking launchers…");
    progress.setAttribute("role","status");
    const cancel = node(dialog,"button","Stop");
    let stopRequested = false;
    let unlisten;
    const fresh = [];
    try {
        dialog.showModal();
        cancel.disabled = true;
        dialog.oncancel = e => { e.preventDefault(); if (!cancel.disabled) cancel.click(); };
        try {
            unlisten = await window.__TAURI__.event.listen("scan-progress", event => {
                if (!stopRequested) progress.textContent = event.payload;
            });
        } catch { /* Scanning also works without progress events. */ }
        cancel.onclick = async () => {
            cancel.disabled = stopRequested = true;
            progress.textContent = "Stopping after the current operation…";
            try { await invoke("cancel_scan"); }
            catch (e) { progress.textContent = String(e); cancel.disabled = stopRequested = false; }
        };
        cancel.disabled = false;
        const report = await invoke("scan_all");
        cancel.disabled = true;
        fresh.push(...report.sources.flatMap(s => s.added));
        if (fresh.length) {
            search.value = "";
            libraryFilter = "all";
            await reload(selectedGame?.id ?? fresh[0]);
        }
        const result = summarise(report, games);
        dialog.oncancel = null;
        const picks = await showResults(dialog, report, result);
        let skipped = 0;
        if (picks.length) {
            const imported = await invoke("import_local", {generation:report.local.generation, picks});
            fresh.push(...imported.added);
            skipped = imported.skipped;
            if (imported.added.length) {
                libraryFilter = "all";
                search.value = "";
                await reload(imported.added[0]);
            }
        }
        statusText((report.cancelled ? "Stopped · " : "") + fresh.length + " added" +
            (skipped ? " · " + skipped + " local files skipped" : ""));
    } catch (e) {
        statusText("Scan interrupted. " + String(e));
    } finally {
        if (unlisten) Promise.resolve(unlisten()).catch(() => {});
        if (dialog.open) dialog.close();
        dialog.remove();
        scanning = false;
        byId("scan-label").textContent = "Scan for games";
        controls();
        queueNew(fresh);
    }
}

selectGame(null);
runAction(() => reload());
