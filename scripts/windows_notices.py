"""Collect upstream licence texts for review. Includes build tools conservatively."""
import shutil, zipfile
import hashlib, json, re, subprocess, tomllib
from pathlib import Path

def run(*args):
    return subprocess.check_output(args, encoding="utf8").strip()

out = Path("notices")
out.mkdir(exist_ok=True)
target = "x86_64-pc-windows-msvc"
meta = json.loads(run("cargo", "metadata", "--format-version", "1", "--locked",
                      "--manifest-path", "src-tauri/Cargo.toml", "--filter-platform", target,
                      "--features", "custom-protocol"))
records = []
files = {}
def record(kind, name, version, license, root, explicit=None, repo=None, authors=None):
    root = root.resolve()
    found = {}
    for f in sorted(root.rglob("*")):
        if f.is_symlink() or not f.is_file() or not f.resolve().is_relative_to(root):
            continue
        rel = f.relative_to(root).as_posix()
        if not (re.match(r"(?i)^(licen[cs]e|copying|copyright|notice|unlicense|authors|third.party.notices|patents|licence|credits)([._-]|$)",f.name)
                or re.search(r"(?i)(license|licence|copyright|notice)\.(txt|md)$",f.name)
                or f.parent.name.lower() in ("licenses","licences") or rel == explicit):
            continue
        raw = f.read_bytes()
        if b"\0" in raw or len(raw)>5000000:
            print("Check skipped file",name,rel)
            continue
        text = raw.decode("utf-8-sig",errors="replace").replace("\r\n","\n")
        sha = hashlib.sha256(text.encode()).hexdigest()
        found[rel] = sha
        files[sha] = text
    records.append(dict(kind=kind,name=name,version=version,license=license,files=found,repository=repo,authors=authors))

sources = zipfile.ZipFile(out/"MPL-SOURCES.zip","w",zipfile.ZIP_DEFLATED)
for p in sorted(meta["packages"], key=lambda x:(x["name"],x["version"])):
    if p["source"]:
        record("cargo",p["name"],p["version"],p["license"],Path(p["manifest_path"]).parent,
               p["license_file"],p["repository"],p["authors"])
        root = Path(p["manifest_path"]).parent
        vcs = root/".cargo_vcs_info.json"
        if vcs.exists():
            records[-1]["commit"] = json.loads(vcs.read_text(encoding="utf8"))["git"]["sha1"]
        if "MPL-2.0" in (p["license"] or ""):
            archive = root.parents[2]/"cache"/root.parent.name/(root.name+".crate")
            assert archive.is_file(), archive.name
            sources.write(archive,archive.name)
        if p["name"]=="webview2-com-sys":
            print([str(f.relative_to(root)) for f in root.rglob("*") if f.is_file()][:55])
sources.close()
for path,p in json.loads(Path("package-lock.json").read_text())["packages"].items():
    if path and Path(path).is_dir():
        record("npm-tool",path.removeprefix("node_modules/"),p["version"],p.get("license"),Path(path))
std = Path(run("rustc","--print","sysroot"))/"share/doc/rust"
for f in ["COPYRIGHT","LICENSE-APACHE","LICENSE-MIT","COPYRIGHT-library.html"]:
    if (std/f).is_file():
        (out/f).write_bytes((std/f).read_bytes())
locked = tomllib.loads(Path("src-tauri/Cargo.lock").read_text())["package"]
print(len(records),"components;",len(files),"distinct texts")
(out/"inventory.json").write_text(json.dumps(dict(target=target,compiler=run("rustc","-V"),records=records,
    locked=len(locked),texts=files),ensure_ascii=False,indent=1),encoding="utf8")
