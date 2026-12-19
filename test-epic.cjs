const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const vm = require("node:vm");
const src = fs.readFileSync(__dirname + "/src/main.js", "utf8");

function section(begin, end) {
    const start = src.indexOf(begin);
    const stop = src.indexOf(end, start);
    assert.ok(start >= 0 && stop > start);
    return src.slice(start, stop);
}

function epicUI(invoke) {
    const context = {
        invoke,
        games: [{ id: 1, name: "Old" }, { id: 2, name: "New", epic: true }],
        document: { createElement: () => ({ replaceChildren() {} }) },
        selectedGame: null,
        progress: {}
    };
    vm.runInNewContext(
        section("let overviewTimer", "function overviewFor") +
        section("function normalizeTitle", "const choices = byId") +
        section("async function fillSteamBanners", "scanButton.onclick") +
        section("async function enrichNew", "function queueNew"), context
    );
    return context;
}

test("Epic scan only requests artwork and details for new games", async () => {
    const calls = [];
    const ui = epicUI(async (cmd, args) => {
        calls.push([cmd, args]);

        if (cmd === "search_store") return [{ name: "New", id: 55 }];
        if (cmd === "save_match") return true;
        if (cmd === "steam_heroes" || cmd === "search_titles") return [];
        return {};
    });
    await ui.enrichNew([2],ui.progress);
    assert.equal(ui.games[1].metadata_id, 55);
    assert.equal(ui.games[0].metadata_id, undefined);
    assert.equal(calls.some(([cmd]) => cmd === "installed_steam_id"), false);
    assert.equal(calls.find(([cmd]) => cmd === "steam_heroes")[1].id, 55);
    assert.equal(calls.find(([cmd]) => cmd === "search_titles")[1].title, "New");
    calls.length = 0;
    await ui.enrichNew([],ui.progress);
    assert.deepEqual(calls, []);
});

test("Epic overview can display local data without an online lookup", async () => {
    const header = {};
    const ui = epicUI(async cmd => {
        assert.equal(cmd, "epic_info");
        return { version: "2.5", bytes: 3 * 1024 ** 3 };
    });
    await ui.showEpicInfo(header, ui.games[1]);
    assert.equal(header.textContent, "Epic Games Launcher · Version 2.5 · 3 GiB installed");
    ui.invoke = async () => { throw Error("Unavailable"); };
    await ui.showEpicInfo(header, ui.games[1]);
    assert.equal(header.textContent, "Epic Games Launcher");
});
