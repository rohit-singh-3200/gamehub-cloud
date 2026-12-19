// Run with "node setup-env.cjs" in the GameHub project root.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { createInterface } = require("node:readline/promises");
const { Writable } = require("node:stream");

const setting = "STEAMGRIDDB_API_KEY";
const join = file => path.join(__dirname, file);

function readOptional(file) {
    try {
        if (!fs.lstatSync(join(file)).isFile()) throw new Error("Expected a regular file for " + file);
        return fs.readFileSync(join(file), "utf8");
    } catch (error) {
        if (error.code === "ENOENT") return "";
        throw error;
    }
}

function ignoreEnv() {
    const git = args => spawnSync("git", args, { cwd: __dirname, stdio: "ignore" }).status;
    const inRepo = git(["rev-parse", "--is-inside-work-tree"]) === 0;
    if (inRepo && git(["ls-files", "--error-unmatch", "--", ".env"]) !== 1) {
        throw new Error("Check git status first. The project .env must be untracked.");
    }
    const rules = readOptional(".gitignore");
    const ignored = inRepo ? git(["check-ignore", "-q", "--", ".env"]) === 0
        : /^\/?\.env\s*$/m.test(rules);
    if (!ignored) {
        const newline = rules && !rules.endsWith("\n") ? "\n" : "";
        fs.appendFileSync(join(".gitignore"), newline + "/.env\n");
    }
    if (inRepo && git(["check-ignore", "-q", "--", ".env"]) !== 0) {
        throw new Error("Git cannot verify the .env exclusion. Check .gitignore.");
    }
}

async function askForKey() {
    if (!process.stdin.isTTY) throw new Error("Run setup in an interactive terminal.");
    const silent = new Writable({ write(_chunk, _encoding, done) { done(); } });
    const input = createInterface({ input: process.stdin, output: silent, terminal: true });
    try {
        process.stdout.write("Paste your SteamGridDB key and press Enter (hidden): ");
        return (await input.question("")).trim();
    } finally {
        input.close();
        process.stdout.write("\n");
    }
}

async function setup() {
    if (!fs.existsSync(join("src-tauri/Cargo.toml"))) {
        throw new Error("Place setup-env.cjs beside your project's src-tauri folder and run it again.");
    }
    ignoreEnv();
    const contents = readOptional(".env");
    const assignment = /^[ \t]*STEAMGRIDDB_API_KEY[ \t]*=([^\r\n]*)/m;
    const current = contents.replace(/^\uFEFF/, "").match(assignment);
    if (current && current[1].trim().replace(/^["']|["']$/g, "").trim()) {
        console.log("SteamGridDB is already configured in .env.");
        return;
    }
    const key = process.env[setting]?.trim() || await askForKey();
    if (!key || /[\s"'#\x00-\x1f]/.test(key)) throw new Error("Expected one key without spaces or quotes.");
    const line = setting + "=" + key;
    if (current) {
        const updated = contents.replace(/^\uFEFF/, "").replace(assignment, () => line);
        fs.writeFileSync(join(".env"), updated, { mode: 0o600 });
    } else {
        const newline = contents && !contents.endsWith("\n") ? "\n" : "";
        fs.appendFileSync(join(".env"), newline + line + "\n", { mode: 0o600 });
    }
    console.log("Saved your SteamGridDB key in the project .env.");
}

setup().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
