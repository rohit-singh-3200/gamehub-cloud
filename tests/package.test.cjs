const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const config = JSON.parse(read('src-tauri/tauri.conf.json'));
test('installer, crate and npm project agree on version', () => {
  const version = JSON.parse(read('package.json')).version;
  assert.equal(config.version, version);
  assert.equal(read('src-tauri/Cargo.toml').match(/^version\s*=\s*"([^"]+)"/m)?.[1],version);
});
test('installer has all configured icons and bundles only the frontend directory', () => {
  assert.equal(config.build.frontendDist,'../src');
  assert.ok(config.bundle.active && config.bundle.targets.includes('nsis'));
  assert.ok(config.bundle.icon.length);
  for (const icon of config.bundle.icon) assert.ok(read('src-tauri/'+icon).length,icon);
});
