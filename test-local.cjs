const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { test } = require("node:test");

const src = fs.readFileSync(__dirname + "/src/main.js", "utf8");
const context = {};
vm.runInNewContext(
    src.slice(src.indexOf("function normalizeTitle"), src.indexOf("const choices = byId")) +
    src.slice(src.indexOf("function localTitle"), src.indexOf("function reviewLocalScan")), context
);

test("recognises local games and separates GTA V editions", () => {
    for (const [path, title, id] of [
        ["D:\\Games\\ACValhalla.exe", "Assassin's Creed Valhalla", 2208920],
        ["E:\\Games\\Far Cry 4\\bin\\FarCry4.exe", "Far Cry 4", 298110],
        ["D:\\GTA V\\GTA5.exe", "Grand Theft Auto V Legacy", 271590],
        ["D:\\GTA V\\GTA5_Enhanced.EXE", "Grand Theft Auto V Enhanced", 3240220],
    ]) {
        const entry = context.localTitle(path);
        assert.equal(entry.name, title);
        assert.equal(entry.known, id);
        assert.ok(entry.score >= 2);
    }
    assert.equal(context.knownSteamId("Grand Theft Auto V"), null);
});

test("drops helpers and requires review for vague filenames", () => {
    for (const exe of ["setup.exe", "Unins000.exe", "CrashReportClient.exe", "Launcher.exe",
        "vc_redist.x64.exe", "UnityCrashHandler64.exe", "GTA5_BE.exe", "PlayGTAV.exe"]) {
        assert.equal(context.localTitle("F:\\Games\\Title\\" + exe), null, exe);
    }
    const generic = context.localTitle("F:\\Games\\Starlight\\bin\\Game.exe");
    assert.equal(generic.name, "Starlight");
    assert.equal(generic.score, 0);
    assert.equal(context.localTitle("F:\\Games\\Game.exe"), null);
});

test("combines launch alternatives and filters existing names and app IDs", () => {
    const paths = ["D:/Games/ACValhalla.exe", "D:/Games/FarCry4.exe",
        "D:/Games/BrightMoon/BrightMoon.exe",
        "D:/Games/BrightMoon/Binaries/Win64/BrightMoon-Win64-Shipping.exe",
        "D:/Games/GTA5.exe"];
    const library = [{name: "AC Valhalla"}, {name: "Custom name", steam_id: 298110},
        {name: "Grand Theft Auto V"}];
    const { groups, existing } = context.localSuggestions(paths, library);
    assert.equal(existing, 3);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].length, 2);
    assert.deepEqual(Array.from(groups[0], row => row.index), [2, 3]);
    assert.equal(context.localSuggestions([], library).groups.length, 0);
});

test("uncertain portable executables stay unselected even if their names match", () => {
    const paths = ["F:/Archive/Quiet Lake/QuietLake.exe"];
    assert.equal(context.localSuggestions(paths, [], [0]).groups[0][0].score, 0);
    assert.ok(context.localSuggestions(paths, []).groups[0][0].score >= 2);
});
